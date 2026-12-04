import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/[[path]].js";

const ORIGIN = "https://lumivision.test";
const ADMIN_ID = "admin-test";
const PATIENT_ID = "patient-test";
const REQUEST_ID = "deletion-test";
const ADMIN_TOKEN = "admin-session-token";
const PATIENT_TOKEN = "patient-session-token";
const PATIENT_EMAIL = "patient@example.test";
const PATIENT_PHONE = "+919876543210";

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

class SQLiteD1Statement {
  constructor(database, sql, values = []) {
    this.database = database;
    this.sql = sql;
    this.values = values;
  }
  bind(...values) {
    return new SQLiteD1Statement(this.database, this.sql, values);
  }
  run() {
    const result = this.database.prepare(this.sql).run(...this.values);
    return { meta: { changes: Number(result.changes || 0) } };
  }
  first() {
    return this.database.prepare(this.sql).get(...this.values) || null;
  }
  all() {
    return { results: this.database.prepare(this.sql).all(...this.values) };
  }
}

class SQLiteD1 {
  constructor(database) {
    this.database = database;
  }
  prepare(sql) {
    return new SQLiteD1Statement(this.database, sql);
  }
  batch(statements) {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map(statement => statement.run());
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

async function fixture() {
  const schema = await readFile(new URL("../schema.sql", import.meta.url), "utf8");
  const legacySchema = schema.replace(
    / account_status TEXT NOT NULL DEFAULT 'active' CHECK\(account_status IN \('active','closed'\)\),\n/,
    ""
  );
  assert.notEqual(legacySchema, schema, "fixture must represent a pre-migration users table");
  const raw = new DatabaseSync(":memory:");
  raw.exec(legacySchema);
  const DB = new SQLiteD1(raw);

  raw.prepare("INSERT INTO users(id,email,name,phone,password_hash,password_salt,role) VALUES(?,?,?,?,?,?,?)")
    .run(ADMIN_ID, "admin@example.test", "Test Admin", "9000000000", "hash", "salt", "admin");
  raw.prepare("INSERT INTO users(id,email,name,phone,password_hash,password_salt,role) VALUES(?,?,?,?,?,?,?)")
    .run(PATIENT_ID, PATIENT_EMAIL, "Patient One", PATIENT_PHONE, "hash", "salt", "customer");
  raw.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,datetime('now','+1 day'))")
    .run(digest(ADMIN_TOKEN), ADMIN_ID);
  raw.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,datetime('now','+1 day'))")
    .run(digest(PATIENT_TOKEN), PATIENT_ID);

  raw.exec([
    "CREATE TABLE account_deletion_requests (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', patient_message TEXT NOT NULL DEFAULT '', admin_note TEXT NOT NULL DEFAULT '', reviewed_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), reviewed_at TEXT, fulfilled_at TEXT, original_phone TEXT);",
    "INSERT INTO account_deletion_requests(id,user_id,status,original_phone) VALUES('deletion-test','patient-test','processing','+919876543210');",
    "CREATE TABLE support_chats (id TEXT PRIMARY KEY, access_hash TEXT NOT NULL, customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL, customer_user_id TEXT, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));",
    "CREATE TABLE support_messages (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_type TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));",
    "CREATE TABLE account_deletion_support_reviews (request_id TEXT NOT NULL, chat_id TEXT NOT NULL, decision TEXT NOT NULL, reason TEXT NOT NULL, reviewed_by TEXT NOT NULL, reviewed_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY(request_id,chat_id));",
    "INSERT INTO support_chats(id,access_hash,customer_name,customer_phone,customer_user_id) VALUES('linked-chat','linked-hash','Patient One','+919876543210','patient-test');",
    "INSERT INTO support_chats(id,access_hash,customer_name,customer_phone,customer_user_id) VALUES('legacy-chat','legacy-hash','Patient One','+919876543210',NULL);",
    "INSERT INTO support_messages(id,chat_id,sender_type,message) VALUES('msg-linked','linked-chat','customer','My appointment details are here.');",
    "INSERT INTO support_messages(id,chat_id,sender_type,message) VALUES('msg-legacy','legacy-chat','customer','Please call me about my appointment.');",
    "INSERT INTO account_deletion_support_reviews(request_id,chat_id,decision,reason,reviewed_by) VALUES('deletion-test','linked-chat','belongs_to_patient','Verified account-linked conversation.','admin-test');",
    "INSERT INTO account_deletion_support_reviews(request_id,chat_id,decision,reason,reviewed_by) VALUES('deletion-test','legacy-chat','belongs_to_patient','Verified matching legacy phone conversation.','admin-test');",
    "CREATE TABLE password_resets (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);",
    "INSERT INTO password_resets(id,user_id,token_hash,expires_at) VALUES('reset-1','patient-test','reset-hash',datetime('now','+1 hour'));",
    "CREATE TABLE newsletter_subscribers (email TEXT PRIMARY KEY COLLATE NOCASE, consent_at TEXT NOT NULL DEFAULT (datetime('now')), source TEXT NOT NULL DEFAULT ('website'), status TEXT NOT NULL DEFAULT ('subscribed'));",
    "INSERT INTO newsletter_subscribers(email) VALUES('patient@example.test');",
    "CREATE TABLE security_events (id TEXT PRIMARY KEY, event_type TEXT NOT NULL, ip_hash TEXT NOT NULL, subject_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));",
    "CREATE TABLE patient_consents (patient_user_id TEXT NOT NULL, consent_type TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('granted','declined','revoked')), notes TEXT, recorded_by TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY(patient_user_id,consent_type));",
    "INSERT INTO patient_consents(patient_user_id,consent_type,status,notes,recorded_by) VALUES('patient-test','clinical_records','granted','Patient name and care notes','admin-test');",
    "CREATE TABLE patient_notifications (id TEXT PRIMARY KEY, patient_user_id TEXT NOT NULL, notification_type TEXT NOT NULL, recipient_phone TEXT NOT NULL, related_id TEXT, provider_message_id TEXT, status TEXT NOT NULL, error TEXT, sent_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));",
    "INSERT INTO patient_notifications(id,patient_user_id,notification_type,recipient_phone,related_id,provider_message_id,status,error,sent_by) VALUES('notice-1','patient-test','appointment_confirmation','+919876543210','appointment-1','provider-secret-id','sent','phone delivery detail','admin-test');",
    "CREATE TABLE billing_invoices (id TEXT PRIMARY KEY, patient_user_id TEXT, customer_name TEXT NOT NULL, customer_email TEXT, customer_phone TEXT, items_json TEXT NOT NULL, subtotal INTEGER NOT NULL, discount_amount INTEGER NOT NULL DEFAULT 0, tax_amount INTEGER NOT NULL DEFAULT 0, total_amount INTEGER NOT NULL, paid_amount INTEGER NOT NULL DEFAULT 0, payment_status TEXT NOT NULL DEFAULT 'unpaid', notes TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));",
    "CREATE TABLE billing_payments (id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, amount INTEGER NOT NULL, payment_method TEXT NOT NULL, reference TEXT, received_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));",
    "INSERT INTO billing_invoices(id,patient_user_id,customer_name,customer_email,customer_phone,items_json,subtotal,total_amount,paid_amount,payment_status,notes,created_by) VALUES('invoice-1','patient-test','Patient One','patient@example.test','+919876543210','[{\"name\":\"Spectacle frame\",\"quantity\":1,\"unit_price\":1200,\"line_total\":1200}]',1200,1200,1200,'paid','invoice note with patient details','admin-test');",
    "INSERT INTO billing_payments(id,invoice_id,amount,payment_method,reference,received_by) VALUES('payment-1','invoice-1',1200,'upi','UPI-TEST-1234','admin-test');",
    "CREATE TABLE loyalty_memberships (customer_user_id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'active', enrolled_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));",
    "CREATE TABLE loyalty_transactions (id TEXT PRIMARY KEY, customer_user_id TEXT NOT NULL, points INTEGER NOT NULL, transaction_type TEXT NOT NULL, reference_type TEXT, reference_id TEXT, description TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));",
    "INSERT INTO loyalty_memberships(customer_user_id,status) VALUES('patient-test','active');",
    "INSERT INTO loyalty_transactions(id,customer_user_id,points,transaction_type,reference_type,reference_id,description,created_by) VALUES('loyalty-1','patient-test',12,'earned','invoice','invoice-1','Private note in description','admin-test');",
    "INSERT INTO security_events(id,event_type,ip_hash,subject_hash) VALUES('security-email','login_failed','ip-hash','" + digest("lv-subject:" + PATIENT_EMAIL) + "');",
    "INSERT INTO security_events(id,event_type,ip_hash,subject_hash) VALUES('security-user','account_deletion_request','ip-hash','" + digest("lv-subject:" + PATIENT_ID) + "');",
    "INSERT INTO security_events(id,event_type,ip_hash,subject_hash) VALUES('security-unrelated','login_failed','ip-hash','" + digest("lv-subject:other@example.test") + "');"
  ].join("\n"));

  raw.prepare("INSERT INTO appointments(id,user_id,service,preferred_date,preferred_time,patient_name,patient_phone,patient_email,patient_age,patient_gender,notes,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
    .run("appointment-1", PATIENT_ID, "Complete Eye Check-up", "2026-12-10", "10:00", "Patient One", PATIENT_PHONE, PATIENT_EMAIL, 28, "Prefer not to say", "appointment note with identifiers", "confirmed");
  raw.prepare("INSERT INTO orders(id,user_id,items_json,total_amount,status,notes) VALUES(?,?,?,?,?,?)")
    .run("order-1", PATIENT_ID, '[{"id":1,"name":"Frame","price":1200}]', 1200, "enquiry", '{"payment_gateway_key":"private","payment_status":"pending"}');
  raw.prepare("INSERT INTO wishlist(user_id,product_id) VALUES(?,?)").run(PATIENT_ID, 12);
  raw.prepare("INSERT INTO appointment_reminder_log(id,appointment_id,reminder_type,status,attempts,last_error) VALUES(?,?,?,?,?,?)")
    .run("reminder-1", "appointment-1", "reminder_24h", "failed", 1, "Patient phone +919876543210 rejected");

  return {
    raw,
    DB,
    adminToken: ADMIN_TOKEN,
    patientToken: PATIENT_TOKEN,
    close() { raw.close(); }
  };
}

async function callApi(f, path, method = "GET", token = ADMIN_TOKEN, payload = undefined) {
  const headers = { Cookie: "lv_session=" + token };
  const options = { method, headers };
  if (method !== "GET") {
    headers.Origin = ORIGIN;
    headers["content-type"] = "application/json";
    options.body = JSON.stringify(payload || {});
  }
  const request = new Request(ORIGIN + path, options);
  return onRequest({ request, env: { DB: f.DB, PATIENT_RECORDS_KEY: "local-test-encryption-key" } });
}

async function fulfil(f) {
  return callApi(f, "/api/admin/account-deletion-request", "PATCH", ADMIN_TOKEN, {
    id: REQUEST_ID,
    status: "fulfilled",
    admin_note: "Verified identity and completed retention review.",
    confirm_retention_review: true
  });
}

test("SQLite-backed D1 integration: closure, retained access and legacy auth migration", async () => {
  const f = await fixture();
  try {
    const response = await fulfil(f);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.status, "fulfilled");

    const columns = f.raw.prepare("PRAGMA table_info(users)").all();
    assert.ok(columns.some(column => column.name === "account_status"));
    const patient = f.raw.prepare("SELECT email,name,phone,account_status FROM users WHERE id=?").get(PATIENT_ID);
    assert.equal(patient.account_status, "closed");
    assert.equal(patient.name, "Closed account");
    assert.equal(patient.phone, null);
    assert.equal(patient.email, "closed+patient-test@deleted.invalid");

    assert.equal(f.raw.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id=?").get(PATIENT_ID).n, 0);
    assert.equal(f.raw.prepare("SELECT COUNT(*) AS n FROM password_resets WHERE user_id=?").get(PATIENT_ID).n, 0);
    assert.equal(f.raw.prepare("SELECT COUNT(*) AS n FROM wishlist WHERE user_id=?").get(PATIENT_ID).n, 0);
    assert.equal(f.raw.prepare("SELECT COUNT(*) AS n FROM newsletter_subscribers WHERE lower(email)=lower(?)").get(PATIENT_EMAIL).n, 0);
    assert.equal(f.raw.prepare("SELECT COUNT(*) AS n FROM security_events WHERE subject_hash IN (?,?)")
      .get(digest("lv-subject:" + PATIENT_EMAIL), digest("lv-subject:" + PATIENT_ID)).n, 0);
    assert.equal(f.raw.prepare("SELECT COUNT(*) AS n FROM security_events WHERE id='security-unrelated'").get().n, 1);

    const appointment = f.raw.prepare("SELECT patient_name,patient_phone,patient_email,patient_age,patient_gender,notes FROM appointments WHERE id='appointment-1'").get();
    assert.deepEqual({ ...appointment }, { patient_name: null, patient_phone: null, patient_email: null, patient_age: null, patient_gender: null, notes: null });
    assert.equal(f.raw.prepare("SELECT notes FROM orders WHERE id='order-1'").get().notes, null);
    assert.equal(f.raw.prepare("SELECT last_error FROM appointment_reminder_log WHERE id='reminder-1'").get().last_error, null);
    const notice = f.raw.prepare("SELECT recipient_phone,error,provider_message_id FROM patient_notifications WHERE id='notice-1'").get();
    assert.equal(notice.recipient_phone, "");
    assert.equal(notice.error, null);
    assert.equal(notice.provider_message_id, "provider-secret-id");
    const invoice = f.raw.prepare("SELECT customer_name,customer_email,customer_phone,notes FROM billing_invoices WHERE id='invoice-1'").get();
    assert.deepEqual({ ...invoice }, { customer_name: "Former patient", customer_email: null, customer_phone: null, notes: null });
    assert.equal(f.raw.prepare("SELECT notes FROM patient_consents WHERE patient_user_id=?").get(PATIENT_ID).notes, null);
    assert.equal(f.raw.prepare("SELECT status FROM loyalty_memberships WHERE customer_user_id=?").get(PATIENT_ID).status, "withdrawn");

    const chats = f.raw.prepare("SELECT id,status,customer_user_id,customer_name,customer_phone FROM support_chats ORDER BY id").all();
    assert.equal(chats.length, 2);
    for (const chat of chats) {
      assert.equal(chat.status, "closed");
      assert.equal(chat.customer_user_id, PATIENT_ID);
      assert.equal(chat.customer_name, "Former patient");
      assert.equal(chat.customer_phone, "");
    }
    assert.equal(f.raw.prepare("SELECT COUNT(*) AS n FROM support_messages").get().n, 2);
    const deletion = f.raw.prepare("SELECT status,original_phone FROM account_deletion_requests WHERE id=?").get(REQUEST_ID);
    assert.equal(deletion.status, "fulfilled");
    assert.equal(deletion.original_phone, null);

    const patientAccess = await callApi(f, "/api/account-deletion-requests", "GET", PATIENT_TOKEN);
    assert.equal(patientAccess.status, 401);

    const financeResponse = await callApi(f, "/api/admin/retained-financial-records?user_id=patient-test&reason=Documented%20accounting%20retention%20review%20for%20this%20closed%20patient");
    const finance = await financeResponse.json();
    assert.equal(financeResponse.status, 200, JSON.stringify(finance));
    assert.equal(finance.invoices[0].payments[0].reference_last4, "1234");
    assert.equal(finance.invoices[0].payments[0].reference, undefined);
    assert.equal(finance.invoices[0].customer_email, undefined);
    assert.equal(finance.invoices[0].items_json, undefined);
    assert.equal(finance.loyalty.transactions[0].description, undefined);

    const clinicalResponse = await callApi(f, "/api/admin/retained-clinical-records?user_id=patient-test&reason=Documented%20clinical%20retention%20review%20for%20this%20closed%20patient");
    const clinical = await clinicalResponse.json();
    assert.equal(clinicalResponse.status, 200, JSON.stringify(clinical));
    assert.equal(clinical.appointment_reminders.length, 1);
    assert.equal(clinical.appointment_reminders[0].last_error, undefined);
    assert.equal(clinical.notifications.length, 1);
    assert.equal(clinical.notifications[0].recipient_phone, undefined);
    assert.equal(clinical.notifications[0].provider_message_id, undefined);
    assert.equal(clinical.notifications[0].error, undefined);

    const orderResponse = await callApi(f, "/api/admin/retained-orders?user_id=patient-test&reason=Documented%20order%20retention%20review%20for%20this%20closed%20patient");
    const orders = await orderResponse.json();
    assert.equal(orderResponse.status, 200, JSON.stringify(orders));
    assert.equal(orders.orders[0].items[0].name, "Frame");
    assert.equal(orders.orders[0].notes, undefined);

    const supportResponse = await callApi(f, "/api/admin/retained-support-chats?user_id=patient-test&reason=Documented%20support%20retention%20review%20for%20this%20closed%20patient");
    const support = await supportResponse.json();
    assert.equal(supportResponse.status, 200, JSON.stringify(support));
    assert.equal(support.chats.length, 2);
    assert.ok(support.chats.every(chat => chat.messages.length === 1));

    const auditResponse = await callApi(f, "/api/admin/retained-audit-logs?user_id=patient-test&reason=Documented%20audit%20retention%20review%20for%20this%20closed%20patient");
    const audit = await auditResponse.json();
    assert.equal(auditResponse.status, 200, JSON.stringify(audit));
    assert.ok(audit.logs.some(log => log.action === "account_deletion_fulfilled"));

    const routineAuditResponse = await callApi(f, "/api/admin/audit-logs");
    const routineAudit = await routineAuditResponse.json();
    assert.equal(routineAuditResponse.status, 200);
    assert.equal(routineAudit.logs.length, 0);
  } finally {
    f.close();
  }
});

test("SQLite-backed D1 integration: failed minimisation batch rolls back and can be retried", async () => {
  const f = await fixture();
  try {
    f.raw.exec("CREATE TRIGGER fail_wishlist_delete BEFORE DELETE ON wishlist BEGIN SELECT RAISE(ABORT,'forced test failure'); END;");
    const failed = await fulfil(f);
    assert.equal(failed.status, 500);
    assert.equal(f.raw.prepare("SELECT account_status FROM users WHERE id=?").get(PATIENT_ID).account_status, "active");
    assert.equal(f.raw.prepare("SELECT status FROM account_deletion_requests WHERE id=?").get(REQUEST_ID).status, "processing");
    assert.equal(f.raw.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id=?").get(PATIENT_ID).n, 1);
    assert.equal(f.raw.prepare("SELECT COUNT(*) AS n FROM wishlist WHERE user_id=?").get(PATIENT_ID).n, 1);
    assert.equal(f.raw.prepare("SELECT status FROM support_chats WHERE id='linked-chat'").get().status, "open");
    assert.equal(f.raw.prepare("SELECT patient_name FROM appointments WHERE id='appointment-1'").get().patient_name, "Patient One");
    assert.equal(f.raw.prepare("SELECT COUNT(*) AS n FROM security_events WHERE id='security-email'").get().n, 1);

    f.raw.exec("DROP TRIGGER fail_wishlist_delete;");
    const retried = await fulfil(f);
    const data = await retried.json();
    assert.equal(retried.status, 200, JSON.stringify(data));
    assert.equal(f.raw.prepare("SELECT account_status FROM users WHERE id=?").get(PATIENT_ID).account_status, "closed");
    assert.equal(f.raw.prepare("SELECT status FROM account_deletion_requests WHERE id=?").get(REQUEST_ID).status, "fulfilled");
  } finally {
    f.close();
  }
});
