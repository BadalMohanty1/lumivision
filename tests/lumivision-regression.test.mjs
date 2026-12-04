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


test("self-service account deletion requires re-authentication and preserves operational records", async () => {
  const api = await readFile(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  assert.ok(api.includes('if(path==="/api/account/delete"&&method==="POST")'));
  assert.match(api, /confirmation!=="DELETE MY ACCOUNT"/);
  assert.match(api, /passwordHash\(x\.password,current\.password_salt\)/);
  assert.match(api, /deleted_at IS NULL/);
  assert.match(api, /DELETE FROM sessions WHERE user_id=\?/);
  assert.match(api, /UPDATE patient_consents SET status='revoked'/);
  assert.ok(api.includes("UPDATE patient_notifications SET recipient_phone='[redacted]'"));
  const routeStart = api.indexOf('if(path==="/api/account/delete"&&method==="POST"){');
  const routeEnd = api.indexOf('if(path==="/api/support/start"&&method==="POST"){', routeStart);
  const route = api.slice(routeStart, routeEnd);
  assert.doesNotMatch(route, /DELETE FROM appointments|DELETE FROM orders|DELETE FROM billing_invoices|DELETE FROM patient_records/);
  assert.match(api, /u\.deleted_at IS NULL/);
});

test("database schema keeps accounts and appointments linked", async () => {
  const schema = await readFile(new URL("../schema.sql", import.meta.url), "utf8");
  assert.match(schema, /CREATE TABLE IF NOT EXISTS users/);
  assert.match(schema, /role TEXT NOT NULL DEFAULT 'customer' CHECK\(role IN \('customer','admin'\)\)/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS appointments/);
  assert.match(schema, /user_id TEXT NOT NULL REFERENCES users\(id\) ON DELETE CASCADE/);
});
