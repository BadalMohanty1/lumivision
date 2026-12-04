import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import worker, { istDateTime, toWhatsAppPhone } from "../appointment-reminder-worker.js";

test("IST conversion is stable and handles midnight rollover", () => {
  assert.equal(istDateTime(new Date("2026-12-03T00:00:00.000Z")), "2026-12-03 05:30");
  assert.equal(istDateTime(new Date("2026-12-03T20:00:00.000Z")), "2026-12-04 01:30");
});

test("Indian mobile numbers normalize to WhatsApp international format", () => {
  assert.equal(toWhatsAppPhone("9876543210"), "919876543210");
  assert.equal(toWhatsAppPhone("+91 98765-43210"), "919876543210");
  assert.equal(toWhatsAppPhone("919876543210"), "919876543210");
  assert.equal(toWhatsAppPhone("12345678901"), null);
  assert.equal(toWhatsAppPhone("+1 415 555 2671"), null);
  assert.equal(toWhatsAppPhone(""), null);
});

test("Worker health endpoint reports missing and configured dependencies", async () => {
  const request = new Request("https://worker.test/health");
  const missing = await worker.fetch(request, {});
  assert.equal(missing.status, 200);
  assert.deepEqual(await missing.json(), {
    service: "LUMIVISION appointment reminder Worker",
    database: false,
    whatsapp_configured: false,
    template_configured: false
  });

  const ready = await worker.fetch(request, {
    DB: {},
    WHATSAPP_PHONE_NUMBER_ID: "test-phone-id",
    WHATSAPP_ACCESS_TOKEN: "test-token",
    WHATSAPP_APPOINTMENT_REMINDER_TEMPLATE: "lumivision_appointment_reminder"
  });
  assert.deepEqual(await ready.json(), {
    service: "LUMIVISION appointment reminder Worker",
    database: true,
    whatsapp_configured: true,
    template_configured: true
  });
});

test("manual reminder execution stays disabled and unknown paths return 404", async () => {
  const denied = await worker.fetch(new Request("https://worker.test/run", { method: "POST" }), {});
  assert.equal(denied.status, 405);
  assert.match((await denied.json()).error, /Manual execution is disabled/);

  const missing = await worker.fetch(new Request("https://worker.test/not-a-route"), {});
  assert.equal(missing.status, 404);
});

test("appointment API retains patient validation and slot-conflict protections", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  assert.match(api, /if\(path==="\/api\/appointments"&&method==="POST"\)/);
  assert.match(api, /x\.consent!==true/);
  assert.match(api, /appointment_slot_blocks WHERE slot_date=\? AND slot_time=\?/);
  assert.match(api, /status IN \('requested','confirmed'\)/);
  assert.match(api, /This time slot was just taken/);
  assert.match(api, /if\(path==="\/api\/appointment-slots"&&method==="GET"\)/);
});

test("administrator appointment operations keep server-side role checks", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  for (const route of [
    "/api/admin/appointment-health",
    "/api/admin/slot-blocks",
    "/api/admin/slot-block",
    "/api/admin/appointment-status",
    "/api/admin/appointment-reschedule"
  ]) {
    assert.ok(api.includes('path==="' + route + '"'), "missing route " + route);
  }
  assert.match(api, /user\.role!=="admin"\)return json\(\{error:"Administrator access required\."\},403\)/);
});

test("clinical records require administrator access and encryption configuration", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  assert.match(api, /Only the optometry administrator can create clinical records/);
  assert.match(api, /PATIENT_RECORDS_KEY/);
  assert.match(api, /encryptPatientRecord\(payload,env\.PATIENT_RECORDS_KEY\)/);
});

test("database schema keeps accounts and appointments linked", async () => {
  const schema = await readFile(new URL("../schema.sql", import.meta.url), "utf8");
  assert.match(schema, /CREATE TABLE IF NOT EXISTS users/);
  assert.match(schema, /role TEXT NOT NULL DEFAULT 'customer' CHECK\(role IN \('customer','admin'\)\)/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS appointments/);
  assert.match(schema, /user_id TEXT NOT NULL REFERENCES users\(id\) ON DELETE CASCADE/);
});

test("account deletion support reviews are patient-scoped and audited in one D1 batch", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  assert.match(api, /support-review/);
  assert.match(api, /customer_user_id IS NULL AND \?<>'' AND customer_phone=\?/);
  assert.match(api, /env\.DB\.batch\(\[/);
  assert.match(api, /account_deletion_support_chat_review/);
  assert.match(api, /support_chats_has_more/);
});

test("retained clinical, financial and order records require audited closed-account access", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  for (const route of [
    "/api/admin/retained-clinical-records",
    "/api/admin/retained-financial-records",
    "/api/admin/retained-orders"
  ]) {
    const start = api.indexOf('path==="' + route + '"');
    assert.notEqual(start, -1, "missing route " + route);
    const block = api.slice(start, start + 2600);
    assert.match(block, /user\.role!=="admin"/);
    assert.match(block, /reason\.length<20/);
    assert.match(block, /account_status!=="closed"/);
  }
  assert.match(api, /retained_clinical_records_access/);
  assert.match(api, /retained_financial_records_access/);
  assert.match(api, /retained_orders_access/);
});

test("routine order and billing views exclude closed customer accounts", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  assert.match(api, /COALESCE\(u\.account_status,'active'\)='active' ORDER BY o\.created_at DESC/);
  assert.match(api, /COALESCE\(u\.account_status,'active'\)='active' ORDER BY i\.created_at DESC/);
  assert.match(api, /FROM sessions s JOIN users u ON u\.id=s\.user_id WHERE s\.token_hash=\? AND s\.expires_at>datetime\('now'\) AND COALESCE\(u\.account_status,'active'\)='active'/);
  assert.match(api, /SELECT id,total_amount,notes,user_id FROM orders WHERE id=\? AND user_id=\?/);
});

test("account closure and request fulfilment are committed in one guarded D1 batch", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf("async function finalizePatientAccountDeletion");
  const end = api.indexOf("async function ensureLoyalty", start);
  assert.ok(start >= 0 && end > start, "finalizer must exist");
  const finalizer = api.slice(start, end);
  assert.match(finalizer, /UPDATE account_deletion_requests SET status='fulfilled'/);
  assert.match(finalizer, /status='processing'/);
  assert.match(finalizer, /await DB\.batch\(statements\)/);
  assert.match(finalizer, /results\?\.\[0\]\?\.meta\?\.changes/);
  assert.match(finalizer, /already closed/);
  assert.ok(finalizer.includes("COALESCE(account_status,'active')='active'"));
  assert.match(finalizer, /fulfillment_token=\\?/);
  assert.match(api, /await finalizePatientAccountDeletion\(env\.DB,requestId,current\.user_id,user\.id,note\)/);
});

test("privacy routes initialize their audit-log schema before recording access", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const routes = [
    "/api/admin/account-deletion-request/support-review",
    "/api/admin/retained-clinical-records",
    "/api/admin/retained-financial-records",
    "/api/admin/retained-orders"
  ];
  for (const route of routes) {
    const start = api.indexOf('path==="' + route + '"');
    assert.notEqual(start, -1, "missing route " + route);
    assert.ok(api.slice(start, start + 1100).includes("ensurePhase7(env.DB)"), "audit schema not initialized in " + route);
  }
});

test("deletion inventory counts account-linked and legacy phone-matched support data", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  assert.match(api, /FROM support_chats WHERE customer_user_id=\? OR \(customer_user_id IS NULL AND \?<>'' AND customer_phone=\?\)/);
  assert.match(api, /FROM support_messages m JOIN support_chats c ON c\.id=m\.chat_id WHERE c\.customer_user_id=\? OR \(c\.customer_user_id IS NULL AND \?<>'' AND c\.customer_phone=\?\)/);
  assert.match(api, /key\.startsWith\("support_"\)[\s\S]*bind\(uid,requestRow\.original_phone\|\|""/);
});

test("retained clinical access includes appointment and consent history", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf('path==="/api/admin/retained-clinical-records"');
  const end = api.indexOf('path==="/api/admin/retained-financial-records"', start);
  const block = api.slice(start, end);
  assert.match(block, /ensureAppointmentDetails\(env\.DB\)/);
  assert.match(block, /FROM appointments WHERE user_id=\?/);
  assert.match(block, /FROM patient_consents WHERE patient_user_id=\?/);
  assert.match(block, /appointments:appointments\.results/);
  assert.match(block, /consents:consents\.results/);
});

test("closed-account support chats are removed from routine support access", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf("async function finalizePatientAccountDeletion");
  const end = api.indexOf("async function ensureLoyalty", start);
  const finalizer = api.slice(start, end);
  assert.match(finalizer, /SET status='closed',customer_user_id=\?,customer_name='Former patient',customer_phone=''/);
  assert.match(api, /if\(!chat\|\|chat\.account_status!==\"active\"\)return json\(\{error:\"Support conversation not found\.\"\},404\)/);
  assert.match(api, /COALESCE\(u\.account_status,'active'\)='active' ORDER BY c\.updated_at DESC/);
});

test("retained support conversations have a separate audited closed-account route", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf('path==="/api/admin/retained-support-chats"');
  assert.notEqual(start, -1);
  const block = api.slice(start, start + 2600);
  assert.match(block, /user\.role!=="admin"/);
  assert.match(block, /reason\.length<20/);
  assert.match(block, /account_status!=="closed"/);
  assert.match(block, /retained_support_chats_access/);
  assert.match(block, /support_messages WHERE chat_id=\?/);
});

test("loyalty adjustments are blocked for closed customer accounts", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf('path==="/api/admin/loyalty/adjust"');
  const end = api.indexOf('path==="/api/admin/security-events"', start);
  const block = api.slice(start, end);
  assert.match(block, /ensureAccountStatus\(env\.DB\)/);
  assert.match(block, /SELECT id,account_status FROM users WHERE email=\?/);
  assert.match(block, /patient\.account_status==="closed"/);
});

test("database backup snapshots are encrypted and expired snapshots are cleaned up", async () => {
  const backup = await readFile(new URL("../backup-worker.js", import.meta.url), "utf8");
  assert.match(backup, /const RETENTION_DAYS = 30/);
  assert.match(backup, /name:"AES-GCM"/);
  assert.match(backup, /BACKUP_ENCRYPTION_KEY/);
  assert.match(backup, /env\.BACKUPS\.delete\(object\.key\)/);
  assert.match(backup, /object\.uploaded\.getTime\(\)<cutoff/);
});

test("retained record endpoints paginate, audit before reading, and minimise returned fields", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const specs = [
    ["/api/admin/retained-clinical-records", "retained_clinical_records_access"],
    ["/api/admin/retained-financial-records", "retained_financial_records_access"],
    ["/api/admin/retained-orders", "retained_orders_access"]
  ];
  for (const [route, auditAction] of specs) {
    const start = api.indexOf('path==="' + route + '"');
    const next = api.indexOf('if(path==="', start + 1);
    assert.ok(start >= 0 && next > start, "missing or unterminated route " + route);
    const block = api.slice(start, next);
    const audit = block.indexOf(auditAction);
    const read = block.indexOf("SELECT COUNT(*)");
    assert.ok(audit >= 0 && read > audit, "audit must precede record reads for " + route);
    assert.ok(block.includes("LIMIT ? OFFSET ?"), "expected bounded pagination for " + route);
    assert.match(block, /has_more/);
  }
  const financialStart = api.indexOf('path==="/api/admin/retained-financial-records"');
  const financialEnd = api.indexOf('if(path==="/api/admin/retained-orders"', financialStart);
  const financial = api.slice(financialStart, financialEnd);
  assert.doesNotMatch(financial, /SELECT[^"]*customer_email|SELECT[^"]*customer_phone|SELECT[^"]*notes/);
  assert.ok(financial.includes("substr(reference,-4) AS reference_last4"));
  const ordersStart = api.indexOf('path==="/api/admin/retained-orders"');
  const ordersEnd = api.indexOf('if(path==="/api/admin/retained-support-chats"', ordersStart);
  const orders = api.slice(ordersStart, ordersEnd);
  assert.doesNotMatch(orders, /SELECT[^"]*notes/);
  assert.ok(orders.includes("parsed.filter"));
});

test("deletion fulfilment uses a unique guarded token for concurrent request protection", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  assert.match(api, /async function ensureAccountDeletionFulfillmentToken/);
  assert.match(api, /ALTER TABLE account_deletion_requests ADD COLUMN fulfillment_token TEXT/);
  const start = api.indexOf("async function finalizePatientAccountDeletion");
  const end = api.indexOf("async function ensureLoyalty", start);
  const finalizer = api.slice(start, end);
  assert.match(finalizer, /const fulfillmentToken=id\(\)/);
  assert.match(finalizer, /fulfillment_token=\?/);
  assert.match(finalizer, /await DB\.batch\(statements\)/);
});

test("retained support chats are paginated and excluded from routine access after patient linking", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const finalizerStart = api.indexOf("async function finalizePatientAccountDeletion");
  const finalizerEnd = api.indexOf("async function ensureLoyalty", finalizerStart);
  const finalizer = api.slice(finalizerStart, finalizerEnd);
  assert.match(finalizer, /SET status='closed',customer_user_id=\?/);
  assert.match(finalizer, /customer_name='Former patient',customer_phone=''/);
  const retainedStart = api.indexOf('path==="/api/admin/retained-support-chats"');
  const retainedEnd = api.indexOf('if(path==="/api/admin/patient-timeline"', retainedStart);
  const retained = api.slice(retainedStart, retainedEnd);
  assert.ok(retained.indexOf("retained_support_chats_access") < retained.indexOf("SELECT COUNT(*)"));
  assert.ok(retained.includes("LIMIT ? OFFSET ?"));
  assert.ok(retained.includes("messages_pagination"));
  const routineMessageStart = api.indexOf('path==="/api/admin/support/messages"');
  const routineMessageEnd = api.indexOf('if(path==="/api/admin/support/chats"', routineMessageStart);
  assert.ok(api.slice(routineMessageStart, routineMessageEnd).includes("COALESCE(u.account_status,'active')='active'"));
  const routineChatsStart = api.indexOf('path==="/api/admin/support/chats"');
  const routineChatsEnd = api.indexOf('if(path==="/api/admin/backups"', routineChatsStart);
  assert.ok(api.slice(routineChatsStart, routineChatsEnd).includes("COALESCE(u.account_status,'active')='active'"));
});

test("deletion requests preserve the request-time phone snapshot for legacy support matching", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  assert.match(api, /async function ensureAccountDeletionOriginalPhone/);
  assert.match(api, /ALTER TABLE account_deletion_requests ADD COLUMN original_phone TEXT/);
  assert.match(api, /INSERT INTO account_deletion_requests\(id,user_id,patient_message,original_phone\)/);
  assert.match(api, /SELECT r\.id,r\.user_id,r\.status,r\.original_phone,u\.role FROM account_deletion_requests r JOIN users u/);
  assert.match(api, /req\.original_phone\|\|""/);
  assert.match(api, /SELECT original_phone FROM account_deletion_requests WHERE id=\? AND user_id=\?/);
  assert.ok(api.includes("SET status='fulfilled',fulfillment_token=?,original_phone=NULL"));
  assert.match(api, /SELECT r\.id,r\.user_id,r\.status,r\.original_phone,u\.email AS original_email FROM account_deletion_requests r LEFT JOIN users u ON u\.id=r\.user_id WHERE r\.id=\?/);
});

test("deletion removes wishlists and direct security-event subject hashes", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf("async function finalizePatientAccountDeletion");
  const end = api.indexOf("async function ensureLoyalty", start);
  const finalizer = api.slice(start, end);
  assert.match(finalizer, /DELETE FROM wishlist WHERE user_id=\?/);
  assert.match(finalizer, /DELETE FROM security_events WHERE subject_hash IN \(\?,\?\)/);
  assert.match(finalizer, /lv-subject:/);
  assert.match(finalizer, /UPDATE appointment_reminder_log SET last_error=NULL/);
  assert.match(api, /security_events_by_subject/);
});

test("retained clinical access includes minimised appointment reminder metadata", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf('path==="/api/admin/retained-clinical-records"');
  const end = api.indexOf('path==="/api/admin/retained-financial-records"', start);
  const block = api.slice(start, end);
  assert.match(block, /ensureAppointmentReminderLog\(env\.DB\)/);
  assert.match(block, /FROM appointment_reminder_log WHERE appointment_id IN/);
  assert.match(block, /appointment_reminders:reminders\.results/);
  assert.doesNotMatch(block, /SELECT[^"]*last_error/);
});

test("retained financial access includes the closed account loyalty ledger", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf('path==="/api/admin/retained-financial-records"');
  const end = api.indexOf('path==="/api/admin/retained-orders"', start);
  const block = api.slice(start, end);
  assert.match(block, /ensureLoyalty\(env\.DB\)/);
  assert.match(block, /FROM loyalty_transactions WHERE customer_user_id=\?/);
  assert.match(block, /loyalty:\{membership:membership\|\|null,transactions:loyaltyRows\.results/);
  assert.doesNotMatch(block, /SELECT[^"]*description|SELECT[^"]*created_by/);
});

test("missing email uses a non-shared sentinel for security-event cleanup", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  assert.ok(api.includes('"missing-email:"+userId'));
  assert.ok(api.includes('"missing-email:"+uid'));
});

test("scheduled appointment reminders exclude closed accounts and recheck before sending", async () => {
  const worker = await readFile(new URL("../appointment-reminder-worker.js", import.meta.url), "utf8");
  assert.ok(worker.includes("ALTER TABLE users ADD COLUMN account_status TEXT NOT NULL DEFAULT 'active'"));
  assert.ok(worker.includes("COALESCE(u.account_status,'active')='active'"));
  assert.ok(worker.includes("SELECT 1 AS active FROM users WHERE id=? AND COALESCE(account_status,'active')='active'"));
  assert.ok(worker.includes("status='cancelled'"));
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf("async function finalizePatientAccountDeletion");
  const end = api.indexOf("async function ensureLoyalty", start);
  const finalizer = api.slice(start, end);
  assert.ok(finalizer.includes("CREATE TABLE IF NOT EXISTS appointment_reminder_log"));
  assert.ok(finalizer.includes("UPDATE appointment_reminder_log SET status='cancelled'"));
});

test("privacy policy draft identifies conditional service providers and backup retention", async () => {
  const policy = await readFile(new URL("../privacy-policy.html", import.meta.url), "utf8");
  for (const provider of ["Cloudflare", "Resend", "Meta WhatsApp Business Platform", "Razorpay"]) {
    assert.ok(policy.includes(provider), "missing provider disclosure: " + provider);
  }
  assert.ok(policy.includes("The configured retention target is 30 days."));
  assert.match(policy, /Draft for review/);
});

test("retained clinical access exposes only minimised communication metadata", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf('path==="/api/admin/retained-clinical-records"');
  const end = api.indexOf('path==="/api/admin/retained-financial-records"', start);
  const block = api.slice(start, end);
  assert.match(block, /ensurePhase8\(env\.DB\)/);
  assert.match(block, /FROM patient_notifications WHERE patient_user_id=\?/);
  assert.match(block, /notifications:notifications\.results/);
  assert.doesNotMatch(block, /SELECT[^"]*recipient_phone|SELECT[^"]*error|SELECT[^"]*provider_message_id/);
});

test("scheduled appointment reminders filter closed accounts before sending", async () => {
  const worker = await readFile(new URL("../appointment-reminder-worker.js", import.meta.url), "utf8");
  assert.match(worker, /COALESCE\(u\.account_status,'active'\)='active'/);
  assert.match(worker, /const stillActive=await env\.DB\.prepare\("SELECT 1 AS active FROM users WHERE id=\? AND COALESCE\(account_status,'active'\)='active'"/);
  assert.match(worker, /if\(!stillActive\)/);
});

test("routine admin audit logs exclude closed patient records", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf('path==="/api/admin/audit-logs"');
  const end = api.indexOf('path==="/api/admin/retained-audit-logs"', start);
  const block = api.slice(start, end);
  assert.match(block, /COALESCE\(p\.account_status,'active'\)='active'/);
});

test("retained audit logs require reasoned access to a closed account and paginate", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf('path==="/api/admin/retained-audit-logs"');
  const end = api.indexOf('path==="/api/admin/notifications"', start);
  const block = api.slice(start, end);
  assert.match(block, /user\.role!=="admin"/);
  assert.match(block, /reason\.length<20/);
  assert.match(block, /account_status!=="closed"/);
  assert.ok(block.indexOf("retained_audit_logs_access") < block.indexOf("SELECT COUNT(*)"));
  assert.match(block, /LIMIT \? OFFSET \?/);
  assert.doesNotMatch(block, /patient_email|patient_phone/);
});

test("routine audit logs exclude closed accounts as both actor and target", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf('path==="/api/admin/audit-logs"');
  const end = api.indexOf('path==="/api/admin/retained-audit-logs"', start);
  const block = api.slice(start, end);
  assert.match(block, /COALESCE\(p\.account_status,'active'\)='active'/);
  assert.match(block, /COALESCE\(a\.account_status,'active'\)='active'/);
});

test("backup retention warning states the 30-day target is conditional", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const policy = await readFile(new URL("../privacy-policy.html", import.meta.url), "utf8");
  const deletion = await readFile(new URL("../delete-account.html", import.meta.url), "utf8");
  assert.match(api, /30-day retention target, not a guaranteed deadline/);
  assert.match(api, /cleanup occurs only after a successful scheduled backup run/);
  assert.match(policy, /if scheduled runs fail or are not occurring, actual retention may be longer/);
  assert.match(deletion, /if the schedule is missing or a run fails, retention may be longer/);
});

test("fresh D1 schema includes account status and legacy migration precedes authentication", async () => {
  const schema = await readFile(new URL("../schema.sql", import.meta.url), "utf8");
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  assert.ok(schema.includes("account_status TEXT NOT NULL DEFAULT 'active'"));
  assert.ok(api.includes("await ensureAccountStatus(env.DB);\n  const user=await requireAuth(request,env);"));
});

test("account status migration tolerates another request adding the column first", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const start = api.indexOf("async function ensureAccountStatus");
  const end = api.indexOf("async function ensurePatientRecords", start);
  const migration = api.slice(start, end);
  assert.match(migration, /ALTER TABLE users ADD COLUMN account_status/);
  assert.match(migration, /duplicate column/);
  assert.match(migration, /catch\(e\)/);
});
