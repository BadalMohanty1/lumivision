const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const enc = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const hex = b => [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
const hash = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const id = () => b64(crypto.getRandomValues(new Uint8Array(18)));
async function passwordHash(password, salt) {
 const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
 return b64(await crypto.subtle.deriveBits({name:"PBKDF2",salt:enc.encode(salt),iterations:100000,hash:"SHA-256"},key,256));
}
function cookie(token, maxAge) { return `lv_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`; }
function getCookie(req,name){return (req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="))?.slice(name.length+1)||"";}
async function body(req){try{return await req.json()}catch{return null}}
function validEmail(s){return typeof s==="string"&&s.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)}
function sameOrigin(req){const origin=req.headers.get("Origin");if(origin)return origin===new URL(req.url).origin;return req.headers.get("Sec-Fetch-Site")==="same-origin"}
async function ensureSecurity(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS security_events (id TEXT PRIMARY KEY,event_type TEXT NOT NULL,ip_hash TEXT NOT NULL,subject_hash TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS security_events_ip_time ON security_events(ip_hash,event_type,created_at)").run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS security_events_subject_time ON security_events(subject_hash,event_type,created_at)").run();
 await DB.prepare("DELETE FROM security_events WHERE created_at<datetime('now','-90 days')").run();
}
async function securityKeys(request,subject=""){
 const ip=request.headers.get("CF-Connecting-IP")||"unknown";
 return {ipHash:await hash("lv-ip:"+ip),subjectHash:await hash("lv-subject:"+String(subject||"").trim().toLowerCase())};
}
async function securityCount(DB,column,value,eventType,minutes){
 const row=await DB.prepare("SELECT COUNT(*) AS n FROM security_events WHERE "+column+"=? AND event_type=? AND created_at>datetime('now',?)").bind(value,eventType,"-"+minutes+" minutes").first();
 return Number(row?.n||0);
}
async function securityEvent(DB,request,eventType,subject=""){
 const k=await securityKeys(request,subject);
 await DB.prepare("INSERT INTO security_events(id,event_type,ip_hash,subject_hash) VALUES(?,?,?,?)").bind(id(),eventType,k.ipHash,k.subjectHash).run();
}
async function securityRateLimited(DB,request,eventType,subject,ipLimit,subjectLimit,minutes){
 const k=await securityKeys(request,subject);
 const ipCount=await securityCount(DB,"ip_hash",k.ipHash,eventType,minutes);
 const subjectCount=subject?await securityCount(DB,"subject_hash",k.subjectHash,eventType,minutes):0;
 return ipCount>=ipLimit||subjectCount>=subjectLimit;
}

async function patientCryptoKey(secret){
 if(!secret)throw new Error("Patient record encryption is not configured. Add PATIENT_RECORDS_KEY as a Cloudflare secret.");
 const raw=await crypto.subtle.digest("SHA-256",enc.encode(secret));
 return crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt","decrypt"]);
}
async function encryptPatientRecord(value,secret){
 const iv=crypto.getRandomValues(new Uint8Array(12)),key=await patientCryptoKey(secret);
 const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,enc.encode(JSON.stringify(value)));
 return {iv:b64(iv),cipher:b64(cipher)};
}
async function decryptPatientRecord(ivText,cipherText,secret){
 const key=await patientCryptoKey(secret),from=b=>Uint8Array.from(atob(b.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-b.length%4)%4)),c=>c.charCodeAt(0));
 const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:from(ivText)},key,from(cipherText));
 return JSON.parse(new TextDecoder().decode(plain));
}
async function ensureAccountStatus(DB){
 const info=await DB.prepare("PRAGMA table_info(users)").all();
 if(!info.results.some(c=>c.name==="account_status")){
  try{await DB.prepare("ALTER TABLE users ADD COLUMN account_status TEXT NOT NULL DEFAULT 'active' CHECK(account_status IN ('active','closed'))").run();}
  catch(e){if(!String(e?.message||e).toLowerCase().includes("duplicate column"))throw e;}
 }
}
async function ensurePatientRecords(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS patient_records (id TEXT PRIMARY KEY,patient_user_id TEXT NOT NULL,created_by TEXT NOT NULL,record_date TEXT NOT NULL,record_type TEXT NOT NULL,iv TEXT NOT NULL,ciphertext TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')),updated_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS idx_patient_records_user_date ON patient_records(patient_user_id,record_date DESC)").run();
}
async function ensurePhase7(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS patient_consents (patient_user_id TEXT NOT NULL,consent_type TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('granted','declined','revoked')),notes TEXT,recorded_by TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT (datetime('now')),PRIMARY KEY(patient_user_id,consent_type))").run();
 await DB.prepare("CREATE TABLE IF NOT EXISTS patient_audit_logs (id TEXT PRIMARY KEY,actor_user_id TEXT NOT NULL,action TEXT NOT NULL,target_user_id TEXT,details TEXT,created_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS patient_audit_target_idx ON patient_audit_logs(target_user_id,created_at DESC)").run();
}
async function logPatientAudit(DB,actor,action,target,details=""){
 await DB.prepare("INSERT INTO patient_audit_logs(id,actor_user_id,action,target_user_id,details) VALUES(?,?,?,?,?)").bind(id(),actor,action,target||null,String(details).slice(0,300)).run();
}
async function ensureSupportTables(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS support_chats (id TEXT PRIMARY KEY, access_hash TEXT NOT NULL, customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 try{await DB.prepare("ALTER TABLE support_chats ADD COLUMN customer_user_id TEXT").run();}catch(e){if(!String(e?.message||e).toLowerCase().includes("duplicate column"))throw e;}
 await DB.prepare("CREATE TABLE IF NOT EXISTS support_messages (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_type TEXT NOT NULL CHECK(sender_type IN ('customer','executive')), message TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
}
async function ensureAccountDeletionOriginalPhone(DB){
 const info=await DB.prepare("PRAGMA table_info(account_deletion_requests)").all();
 if(!info.results.some(c=>c.name==="original_phone")){
  try{await DB.prepare("ALTER TABLE account_deletion_requests ADD COLUMN original_phone TEXT").run();}
  catch(e){if(!String(e?.message||e).toLowerCase().includes("duplicate column"))throw e;}
 }
 await DB.prepare("UPDATE account_deletion_requests SET original_phone=(SELECT phone FROM users WHERE users.id=account_deletion_requests.user_id) WHERE original_phone IS NULL AND EXISTS(SELECT 1 FROM users WHERE users.id=account_deletion_requests.user_id)").run();
}
async function ensureAccountDeletionFulfillmentToken(DB){
 const info=await DB.prepare("PRAGMA table_info(account_deletion_requests)").all();
 if(!info.results.some(c=>c.name==="fulfillment_token")){
  try{await DB.prepare("ALTER TABLE account_deletion_requests ADD COLUMN fulfillment_token TEXT").run();}
  catch(e){if(!String(e?.message||e).toLowerCase().includes("duplicate column"))throw e;}
 }
}
async function finalizePatientAccountDeletion(DB,requestId,userId,adminId,note){
 // Fulfil the request and minimise eligible data in one atomic D1 batch.
 // A failed batch leaves both the account and request in their prior state.
 await ensureAccountStatus(DB);
 const patient=await DB.prepare("SELECT id,role,email,phone,account_status FROM users WHERE id=?").bind(userId).first();
 if(!patient||patient.role!=="customer")throw new Error("Patient account is unavailable or is not a customer account.");
 if(patient.account_status==="closed")throw new Error("This account is already closed. Reconcile its deletion request before retrying; no further data changes were made.");
 await ensureAppointmentDetails(DB);await ensurePatientRecords(DB);await ensurePhase7(DB);await ensurePhase8(DB);await ensureAppointmentReminderLog(DB);await ensureBilling(DB);await ensureLoyalty(DB);await ensureSupportTables(DB);await ensureSecurity(DB);
 await DB.prepare("CREATE TABLE IF NOT EXISTS password_resets (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,expires_at TEXT NOT NULL,used_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
 await DB.prepare("CREATE TABLE IF NOT EXISTS newsletter_subscribers (email TEXT PRIMARY KEY COLLATE NOCASE, consent_at TEXT NOT NULL DEFAULT (datetime('now')), source TEXT NOT NULL DEFAULT ('website'), status TEXT NOT NULL DEFAULT ('subscribed'))").run();
 await DB.prepare("CREATE TABLE IF NOT EXISTS appointment_reminder_log (id TEXT PRIMARY KEY,appointment_id TEXT NOT NULL,reminder_type TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,provider_message_id TEXT,last_error TEXT,updated_at TEXT NOT NULL DEFAULT (datetime('now')),sent_at TEXT,UNIQUE(appointment_id,reminder_type))").run();
 await ensureAccountDeletionFulfillmentToken(DB);
 const fulfillmentToken=id();
 const replacementEmail="closed+"+userId.replace(/[^a-zA-Z0-9_-]/g,"").slice(0,80)+"@deleted.invalid";
 const randomSalt=id(),randomPassword=id()+id(),replacementHash=await passwordHash(randomPassword,randomSalt);
 const sensitiveSubjectHashes=[
  await hash("lv-subject:"+(String(patient.email||"").trim()?String(patient.email).trim().toLowerCase():"missing-email:"+userId)),
  await hash("lv-subject:"+String(userId||"").trim().toLowerCase())
 ];
 const gate="EXISTS(SELECT 1 FROM account_deletion_requests WHERE id=? AND user_id=? AND status='fulfilled' AND fulfillment_token=?)";
 const statements=[
  DB.prepare("UPDATE account_deletion_requests SET status='fulfilled',fulfillment_token=?,original_phone=NULL,patient_message='',admin_note='Account access closed. Retained records require separate access-control and retention review.',reviewed_by=?,updated_at=datetime('now'),reviewed_at=COALESCE(reviewed_at,datetime('now')),fulfilled_at=datetime('now') WHERE id=? AND user_id=? AND status='processing' AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='customer' AND COALESCE(account_status,'active')='active')").bind(fulfillmentToken,adminId,requestId,userId,userId),
  DB.prepare("UPDATE support_chats SET status='closed',customer_user_id=?,customer_name='Former patient',customer_phone='',updated_at=datetime('now') WHERE (customer_user_id=? OR id IN (SELECT chat_id FROM account_deletion_support_reviews WHERE request_id=? AND decision='belongs_to_patient')) AND "+gate).bind(userId,userId,requestId,requestId,userId,fulfillmentToken),
  DB.prepare("UPDATE appointment_reminder_log SET status='cancelled',last_error='Account closed; reminder not sent',updated_at=datetime('now') WHERE appointment_id IN (SELECT id FROM appointments WHERE user_id=?) AND status IN ('processing','failed') AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("DELETE FROM sessions WHERE user_id=? AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("DELETE FROM password_resets WHERE user_id=? AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("DELETE FROM wishlist WHERE user_id=? AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("DELETE FROM security_events WHERE subject_hash IN (?,?) AND "+gate).bind(sensitiveSubjectHashes[0],sensitiveSubjectHashes[1],requestId,userId,fulfillmentToken),
  DB.prepare("UPDATE appointment_reminder_log SET last_error=NULL WHERE appointment_id IN (SELECT id FROM appointments WHERE user_id=?) AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("DELETE FROM newsletter_subscribers WHERE lower(email)=lower(?) AND "+gate).bind(patient.email,requestId,userId,fulfillmentToken),
  DB.prepare("UPDATE appointments SET patient_name=NULL,patient_phone=NULL,patient_email=NULL,patient_age=NULL,patient_gender=NULL,notes=NULL WHERE user_id=? AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("UPDATE orders SET notes=NULL WHERE user_id=? AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("UPDATE patient_notifications SET recipient_phone='',error=NULL WHERE patient_user_id=? AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("UPDATE patient_consents SET notes=NULL WHERE patient_user_id=? AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("UPDATE billing_invoices SET customer_name='Former patient',customer_email=NULL,customer_phone=NULL,notes=NULL WHERE patient_user_id=? AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("UPDATE loyalty_memberships SET status='withdrawn',updated_at=datetime('now') WHERE customer_user_id=? AND "+gate).bind(userId,requestId,userId,fulfillmentToken),
  DB.prepare("UPDATE users SET email=?,name='Closed account',phone=NULL,password_hash=?,password_salt=?,account_status='closed' WHERE id=? AND role='customer' AND COALESCE(account_status,'active')='active' AND "+gate).bind(replacementEmail,replacementHash,randomSalt,userId,requestId,userId,fulfillmentToken),
  DB.prepare("INSERT INTO patient_audit_logs(id,actor_user_id,action,target_user_id,details) SELECT ?,?,?,?,? WHERE "+gate).bind(id(),adminId,"account_deletion_data_minimised",userId,"request_id="+requestId+"; direct contact fields cleared where supported; retained source records require separate access-control review.",requestId,userId,fulfillmentToken),
  DB.prepare("INSERT INTO patient_audit_logs(id,actor_user_id,action,target_user_id,details) SELECT ?,?,?,?,? WHERE "+gate).bind(id(),adminId,"account_deletion_fulfilled",userId,"request_id="+requestId+"; login disabled; eligible direct contact fields cleared; retained records remain linked.",requestId,userId,fulfillmentToken)
 ];
 const results=await DB.batch(statements);
 if(!Number(results?.[0]?.meta?.changes||0))throw new Error("The deletion request is no longer processing or the account is not active. No closure changes were committed.");
}
async function ensureLoyalty(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS loyalty_memberships (customer_user_id TEXT PRIMARY KEY REFERENCES users(id),status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','withdrawn')),enrolled_at TEXT NOT NULL DEFAULT (datetime('now')),updated_at TEXT NOT NULL DEFAULT (datetime('now')))").run();

 await DB.prepare("CREATE TABLE IF NOT EXISTS loyalty_transactions (id TEXT PRIMARY KEY,customer_user_id TEXT NOT NULL,points INTEGER NOT NULL,transaction_type TEXT NOT NULL CHECK(transaction_type IN ('earned','redeemed','adjustment')),reference_type TEXT,reference_id TEXT,description TEXT NOT NULL,created_by TEXT,created_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS loyalty_customer_date_idx ON loyalty_transactions(customer_user_id,created_at DESC)").run();
 await DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS loyalty_invoice_award_once ON loyalty_transactions(reference_type,reference_id,transaction_type) WHERE reference_type='invoice' AND transaction_type='earned'").run();
}
function loyaltyTier(points){return points>=2500?'Platinum':points>=1000?'Gold':points>=250?'Silver':'Member'}
async function awardInvoicePoints(DB,invoice,actor){
 if(!invoice?.patient_user_id||Number(invoice.paid_amount)<Number(invoice.total_amount))return 0;
 const member=await DB.prepare("SELECT status FROM loyalty_memberships WHERE customer_user_id=?").bind(invoice.patient_user_id).first();if(member?.status!=="active")return 0;
 const points=Math.floor(Number(invoice.total_amount)/100);if(points<1)return 0;
 const result=await DB.prepare("INSERT OR IGNORE INTO loyalty_transactions(id,customer_user_id,points,transaction_type,reference_type,reference_id,description,created_by) VALUES(?,?,?,'earned','invoice',?,?,?)").bind(id(),invoice.patient_user_id,points,invoice.id,'Points earned on fully paid invoice '+invoice.id,actor).run();
 return result.meta?.changes?points:0;
}
async function ensureBilling(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS billing_invoices (id TEXT PRIMARY KEY,patient_user_id TEXT,customer_name TEXT NOT NULL,customer_email TEXT,customer_phone TEXT,items_json TEXT NOT NULL,subtotal INTEGER NOT NULL,discount_amount INTEGER NOT NULL DEFAULT 0,tax_amount INTEGER NOT NULL DEFAULT 0,total_amount INTEGER NOT NULL,paid_amount INTEGER NOT NULL DEFAULT 0,payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK(payment_status IN ('unpaid','partial','paid')),notes TEXT,created_by TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')),updated_at TEXT NOT NULL DEFAULT (datetime('now')))" ).run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS billing_invoice_date_idx ON billing_invoices(created_at DESC)").run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS billing_invoice_patient_idx ON billing_invoices(patient_user_id,created_at DESC)").run();
 await DB.prepare("CREATE TABLE IF NOT EXISTS billing_payments (id TEXT PRIMARY KEY,invoice_id TEXT NOT NULL REFERENCES billing_invoices(id),amount INTEGER NOT NULL CHECK(amount>0),payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','upi','card','bank_transfer','other')),reference TEXT,received_by TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')))" ).run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS billing_payment_invoice_idx ON billing_payments(invoice_id,created_at DESC)").run();
}
async function ensurePhase8(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS patient_notifications (id TEXT PRIMARY KEY,patient_user_id TEXT NOT NULL,notification_type TEXT NOT NULL,recipient_phone TEXT NOT NULL,related_id TEXT,provider_message_id TEXT,status TEXT NOT NULL,error TEXT,sent_by TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS patient_notifications_patient_date ON patient_notifications(patient_user_id,created_at DESC)").run();
}
async function ensureAppointmentReminderLog(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS appointment_reminder_log (id TEXT PRIMARY KEY,appointment_id TEXT NOT NULL,reminder_type TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,provider_message_id TEXT,last_error TEXT,updated_at TEXT NOT NULL DEFAULT (datetime('now')),sent_at TEXT,UNIQUE(appointment_id,reminder_type))").run();
}
function whatsappPhone(value){
 const digits=String(value||"").replace(/[^0-9]/g,"");
 if(digits.length===10)return "91"+digits;
 if(digits.length===12&&digits.startsWith("91"))return digits;
 return null;
}
async function ensureAppointmentTime(DB){
 const info=await DB.prepare("PRAGMA table_info(appointments)").all();
 if(!info.results.some(c=>c.name==="preferred_time"))await DB.prepare("ALTER TABLE appointments ADD COLUMN preferred_time TEXT").run();
}
async function ensureAppointmentDetails(DB){
 await ensureAppointmentTime(DB);
 const info=await DB.prepare("PRAGMA table_info(appointments)").all(),columns=new Set(info.results.map(c=>c.name));
 for(const [name,type] of [["patient_name","TEXT"],["patient_phone","TEXT"],["patient_email","TEXT"],["patient_age","INTEGER"],["patient_gender","TEXT"]]){
  if(!columns.has(name))await DB.prepare("ALTER TABLE appointments ADD COLUMN "+name+" "+type).run();
 }
}
async function ensureAppointmentSlotGuard(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS appointment_slot_blocks (id TEXT PRIMARY KEY,slot_date TEXT NOT NULL,slot_time TEXT NOT NULL,reason TEXT,created_by TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')),UNIQUE(slot_date,slot_time))").run();
 const duplicate=await DB.prepare("SELECT 1 FROM appointments WHERE status IN ('requested','confirmed') AND preferred_date IS NOT NULL AND preferred_time IS NOT NULL GROUP BY preferred_date,preferred_time HAVING COUNT(*)>1 LIMIT 1").first();
 if(!duplicate)await DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS appointments_active_slot_unique ON appointments(preferred_date,preferred_time) WHERE status IN ('requested','confirmed') AND preferred_date IS NOT NULL AND preferred_time IS NOT NULL").run();
}
function clinicDateIST(){const p=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());return p.find(x=>x.type==="year").value+"-"+p.find(x=>x.type==="month").value+"-"+p.find(x=>x.type==="day").value}
function clinicSlots(){return Array.from({length:8},(_,i)=>String(i+9).padStart(2,"0")+":00")}
function validClinicDate(value){if(typeof value!=="string"||value.length!==10||value[4]!=="-"||value[7]!=="-")return false;const [y,m,d]=value.split("-").map(Number),v=new Date(Date.UTC(y,m-1,d));return v.getUTCFullYear()===y&&v.getUTCMonth()===m-1&&v.getUTCDate()===d}
async function sendAppointmentWhatsApp(DB,env,ap,actorId,type="appointment_confirmation"){
 await ensurePhase8(DB);
 const consent=await DB.prepare("SELECT status FROM patient_consents WHERE patient_user_id=? AND consent_type='whatsapp_notifications'").bind(ap.user_id).first();
 if(consent?.status!=="granted")return {status:"skipped",reason:"WhatsApp consent not granted"};
 const prior=await DB.prepare("SELECT id FROM patient_notifications WHERE related_id=? AND notification_type=? AND status='sent' LIMIT 1").bind(ap.id,type).first();
 if(prior)return {status:"already_sent",reason:"This notification was already accepted by WhatsApp"};
 const phone=whatsappPhone(ap.patient_phone||ap.phone),phoneId=env.WHATSAPP_PHONE_NUMBER_ID,token=env.WHATSAPP_ACCESS_TOKEN;
 if(!phone||!phoneId||!token)return {status:"skipped",reason:"WhatsApp recipient or provider is not configured"};
 const template=type==="appointment_reminder"?(env.WHATSAPP_APPOINTMENT_REMINDER_TEMPLATE||"lumivision_appointment_reminder"):(env.WHATSAPP_APPOINTMENT_TEMPLATE||"lumivision_appointment_confirmation");
 const params=[ap.patient_name||ap.name||"Patient",ap.service,ap.preferred_date,ap.preferred_time||"As discussed"];
 const payload={messaging_product:"whatsapp",to:phone,type:"template",template:{name:template,language:{code:"en"},components:[{type:"body",parameters:params.map(v=>({type:"text",text:String(v).slice(0,200)}))}]}};
 let response,data;try{response=await fetch("https://graph.facebook.com/"+String(env.WHATSAPP_GRAPH_VERSION||"v26.0").replace(/[^a-zA-Z0-9.]/g,"")+"/"+encodeURIComponent(phoneId)+"/messages",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(payload)});data=await response.json()}catch(e){response={ok:false};data={error:{message:"WhatsApp provider request failed"}}}
 const status=response.ok?"sent":"failed",providerId=data.messages?.[0]?.id||null,error=response.ok?null:String(data.error?.message||"WhatsApp rejected the message").slice(0,300),notificationId=id();
 await DB.prepare("INSERT INTO patient_notifications(id,patient_user_id,notification_type,recipient_phone,related_id,provider_message_id,status,error,sent_by) VALUES(?,?,?,?,?,?,?,?,?)").bind(notificationId,ap.user_id,type,"+"+phone,ap.id,providerId,status,error,actorId||"appointment-reminder-worker").run();
 if(actorId)await logPatientAudit(DB,actorId,"whatsapp_"+type+"_"+status,ap.user_id,"appointment_id="+ap.id);
 return {status,error,provider_message_id:providerId};
}
async function sendAppointmentEmail(env,ap,event="confirmation"){
 const to=event==="new_request"?env.ADMIN_EMAIL:(ap.patient_email||ap.email);
 if(!env.RESEND_API_KEY||!env.RESEND_FROM_EMAIL)return {status:"skipped",reason:"Resend email provider is not configured in Cloudflare."};
 if(!validEmail(to))return {status:"skipped",reason:event==="new_request"?"Admin notification email is missing or invalid.":"Patient email address is missing or invalid."};
 const subject=event==="new_request"?"New LUMIVISION appointment request":"LUMIVISION appointment "+(event==="cancelled"?"cancelled":event==="rescheduled"?"updated":"confirmed");
 const text=event==="new_request"?"A new appointment request has been received.\nPatient: "+(ap.patient_name||ap.name||"")+"\nPhone: "+(ap.patient_phone||ap.phone||"")+"\nService: "+ap.service+"\nPreferred date: "+ap.preferred_date+"\nPreferred time: "+ap.preferred_time+"\nStatus: "+ap.status:"Hello "+(ap.patient_name||ap.name||"")+",\n\nYour LUMIVISION appointment is "+(event==="cancelled"?"cancelled":event==="rescheduled"?"updated":"confirmed")+".\nService: "+ap.service+"\nDate: "+ap.preferred_date+"\nTime: "+(ap.preferred_time||"To be discussed")+"\nReference: "+ap.id+"\n\nPlease contact the clinic if you need assistance.\n\nLUMIVISION Eye & Vision Care Clinic\nPhone: 9348528182\nEmail: optombadalmohanty@gmail.com";
 try{
  const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({from:env.RESEND_FROM_EMAIL,to:[to],subject,text})});
  const data=await r.json().catch(()=>({}));
  return r.ok?{status:"sent",reason:"Email accepted by Resend for delivery."}:{status:"failed",reason:String(data.message||data.error||"Resend rejected the email request.").slice(0,220)};
 }catch(e){return {status:"failed",reason:"Email provider request failed: "+String(e?.message||"network error").slice(0,160)}}
}
async function ensureProducts(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,category TEXT NOT NULL,shape TEXT NOT NULL,material TEXT NOT NULL DEFAULT '',price INTEGER NOT NULL CHECK(price>=0),tag TEXT NOT NULL DEFAULT 'New',style TEXT NOT NULL DEFAULT 'rect',stock INTEGER NOT NULL DEFAULT 0 CHECK(stock>=0),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),created_at TEXT NOT NULL DEFAULT (datetime('now')),updated_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 const seeds=[[1,"Classic Rectangle","men","rectangle","TR90 · Lightweight",1299,"Bestseller","rect",0],[2,"Everyday Round","women","round","Metal · Minimal",1499,"New style","round",0],[3,"Urban Square","men","square","Acetate · Bold",1699,"Popular","square",0],[4,"Grace Cat-Eye","women","cat-eye","Acetate · Elegant",1799,"Trending","cat",0],[5,"Aviator Classic","sunglasses","aviator","Metal · UV lens option",1999,"Sun collection","aviator",0],[6,"Little Explorer","kids","rectangle","Flexible frame",999,"Kids","kids",0]];
 for(const p of seeds) await DB.prepare("INSERT OR IGNORE INTO products(id,name,category,shape,material,price,tag,style,stock) VALUES(?,?,?,?,?,?,?,?,?)").bind(...p).run();
 const info=await DB.prepare("PRAGMA table_info(products)").all(),cols=new Set(info.results.map(x=>x.name));
 for(const [name,sql] of [["description","ALTER TABLE products ADD COLUMN description TEXT NOT NULL DEFAULT ''"],["colour","ALTER TABLE products ADD COLUMN colour TEXT NOT NULL DEFAULT ''"],["eye_size","ALTER TABLE products ADD COLUMN eye_size TEXT NOT NULL DEFAULT ''"],["bridge_size","ALTER TABLE products ADD COLUMN bridge_size TEXT NOT NULL DEFAULT ''"],["temple_length","ALTER TABLE products ADD COLUMN temple_length TEXT NOT NULL DEFAULT ''"],["image_key","ALTER TABLE products ADD COLUMN image_key TEXT NOT NULL DEFAULT ''"],["lens_options_json","ALTER TABLE products ADD COLUMN lens_options_json TEXT NOT NULL DEFAULT '[]'"]])if(!cols.has(name))await DB.prepare(sql).run();
}
async function ensureInventory(DB){
 await DB.prepare("CREATE TABLE IF NOT EXISTS optical_suppliers (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,contact_name TEXT NOT NULL DEFAULT '',phone TEXT NOT NULL DEFAULT '',email TEXT NOT NULL DEFAULT '',notes TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),created_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 await DB.prepare("CREATE TABLE IF NOT EXISTS inventory_movements (id TEXT PRIMARY KEY,product_id INTEGER NOT NULL REFERENCES products(id),supplier_id INTEGER REFERENCES optical_suppliers(id),movement_type TEXT NOT NULL CHECK(movement_type IN ('purchase','adjustment','sale','return')),quantity_change INTEGER NOT NULL CHECK(quantity_change<>0),unit_cost INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost>=0),reference TEXT NOT NULL DEFAULT '',reason TEXT NOT NULL DEFAULT '',created_by TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS inventory_movements_product_date ON inventory_movements(product_id,created_at DESC)").run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS inventory_movements_date ON inventory_movements(created_at DESC)").run();
 await DB.prepare("INSERT INTO inventory_movements(id,product_id,movement_type,quantity_change,unit_cost,reference,reason,created_by) SELECT lower(hex(randomblob(16))),p.id,'adjustment',p.stock,0,'OPENING','Opening balance when movement ledger was enabled','system' FROM products p WHERE p.stock>0 AND NOT EXISTS(SELECT 1 FROM inventory_movements m WHERE m.product_id=p.id)").run();
}
async function auth(req,env){const token=getCookie(req,"lv_session");if(!token)return null;const th=await hash(token);const row=await env.DB.prepare("SELECT u.id,u.email,u.name,u.phone,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>datetime('now') AND COALESCE(u.account_status,'active')='active'").bind(th).first();return row||null}
async function requireAuth(req,env){const user=await auth(req,env);return user}
async function handleRequest({request,env}) {
 if(!env.DB)return json({error:"Authentication database is not connected yet. Please finish the Cloudflare D1 setup."},503);
 const url=new URL(request.url), path=url.pathname.replace(/\/$/,""), method=request.method;
 if(path==="/api/visitor-count"&&method==="GET"){
  try{
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS website_stats (stat_key TEXT PRIMARY KEY, total_visitors INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
   const existing=getCookie(request,"lv_visitor");
   if(!existing){
    await env.DB.prepare("INSERT INTO website_stats(stat_key,total_visitors) VALUES('unique_visitors',1) ON CONFLICT(stat_key) DO UPDATE SET total_visitors=total_visitors+1,updated_at=datetime('now')").run();
   }else{
    await env.DB.prepare("INSERT OR IGNORE INTO website_stats(stat_key,total_visitors) VALUES('unique_visitors',0)").run();
   }
   const row=await env.DB.prepare("SELECT total_visitors FROM website_stats WHERE stat_key='unique_visitors'").first();
   const headers={"content-type":"application/json; charset=utf-8","cache-control":"no-store"};
   if(!existing)headers["set-cookie"]="lv_visitor="+id()+"; Path=/; Max-Age=31536000; Secure; SameSite=Lax";
   return new Response(JSON.stringify({ok:true,total:Number(row?.total_visitors||0)}),{status:200,headers});
  }catch(e){console.error("Visitor counter failed",e);return json({error:"Visitor count is temporarily unavailable."},503)}
 }

 if(path==="/api/newsletter/subscribe"&&method==="POST"){
  try{
   const x=await body(request);if(!x||!validEmail(x.email))return json({error:"Enter a valid email address."},400);
   if(x.consent!==true)return json({error:"Please confirm your consent to receive email updates."},400);
   await ensureSecurity(env.DB);
   if(await securityRateLimited(env.DB,request,"newsletter_subscribe",x.email,5,2,60))return json({error:"Too many attempts. Please try again later."},429);
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS newsletter_subscribers (email TEXT PRIMARY KEY COLLATE NOCASE, consent_at TEXT NOT NULL DEFAULT (datetime('now')), source TEXT NOT NULL DEFAULT ('website'), status TEXT NOT NULL DEFAULT ('subscribed'))").run();
   await env.DB.prepare("INSERT OR IGNORE INTO newsletter_subscribers(email) VALUES(?)").bind(x.email.trim().toLowerCase()).run();
   await securityEvent(env.DB,request,"newsletter_subscribe",x.email);
   return json({ok:true,message:"Thank you for subscribing to LUMIVISION updates."});
  }catch(e){console.error("Newsletter subscription failed",e);return json({error:"Subscription is temporarily unavailable. Please try again later."},503)}
 }
 if(!path.startsWith("/api/"))return new Response("Not found",{status:404});
 if(method!=="GET"&&path!=="/api/payments/webhook"&&!sameOrigin(request))return json({error:"Invalid request origin."},403);
  if(path==="/api/payments/webhook"&&method==="POST"){
   const secret=env.RAZORPAY_WEBHOOK_SECRET;
   if(!secret)return json({error:"Webhook secret is not configured."},503);
   const raw=await request.text(), supplied=request.headers.get("x-razorpay-signature")||"";
   const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
   const expected=hex(await crypto.subtle.sign("HMAC",key,enc.encode(raw)));
   if(expected.length!==supplied.length||![...expected].every((c,i)=>c===supplied[i]))return json({error:"Invalid webhook signature."},400);
   let event;try{event=JSON.parse(raw)}catch{return json({error:"Invalid webhook body."},400)}
   const entity=event.payload?.payment?.entity||event.payload?.order?.entity;
   const gatewayOrderId=entity?.order_id||entity?.id;
   if(gatewayOrderId&&["payment.captured","order.paid","payment.failed"].includes(event.event)){
    const row=await env.DB.prepare("SELECT id,notes FROM orders WHERE notes LIKE ? ORDER BY created_at DESC LIMIT 1").bind("%"+gatewayOrderId+"%").first();
    if(row){let details={};try{details=JSON.parse(row.notes||"{}")}catch{};if(details.gateway_order_id===gatewayOrderId){details.payment_status=event.event==="payment.failed"?"failed":"captured";if(entity?.id)details.razorpay_payment_id=entity.id;await env.DB.prepare("UPDATE orders SET notes=? WHERE id=?").bind(JSON.stringify(details),row.id).run();}}
   }
   return json({ok:true});
  }
  if(path==="/api/forgot-password"&&method==="POST"){
   await ensureSecurity(env.DB);
   if(await securityRateLimited(env.DB,request,"password_reset_request","",5,5,60))return json({error:"Too many password reset requests. Please try again later."},429);
   await securityEvent(env.DB,request,"password_reset_request");
   const x=await body(request);if(!x||!validEmail(x.email))return json({error:"Enter a valid email address."},400);
   if(!env.RESEND_API_KEY||!env.RESEND_FROM_EMAIL)return json({error:"Password recovery email is not configured yet. Please contact LUMIVISION for account assistance."},503);
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS password_resets (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,expires_at TEXT NOT NULL,used_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
   const email=x.email.trim().toLowerCase(),u=await env.DB.prepare("SELECT id,email FROM users WHERE email=?").bind(email).first();
   if(u){
    const recent=await env.DB.prepare("SELECT COUNT(*) AS n FROM password_resets WHERE user_id=? AND created_at>datetime('now','-15 minutes')").bind(u.id).first();
    if(Number(recent?.n||0)<3){
     const token=id()+id(),tokenHash=await hash(token),rid=id();
     await env.DB.prepare("UPDATE password_resets SET used_at=datetime('now') WHERE user_id=? AND used_at IS NULL").bind(u.id).run();
     await env.DB.prepare("INSERT INTO password_resets(id,user_id,token_hash,expires_at) VALUES(?,?,?,datetime('now','+30 minutes'))").bind(rid,u.id,tokenHash).run();
     const resetUrl=new URL("/",request.url);resetUrl.searchParams.set("reset_token",token);
     const mail=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"authorization":"Bearer "+env.RESEND_API_KEY,"content-type":"application/json"},body:JSON.stringify({from:env.RESEND_FROM_EMAIL,to:[u.email],subject:"Reset your LUMIVISION account password",html:"<p>We received a request to reset your LUMIVISION password.</p><p><a href=\""+resetUrl.toString()+"\">Reset my password</a></p><p>This link expires in 30 minutes and can be used once. If you did not request this, ignore this email.</p>"})});
     if(!mail.ok){console.error("Password reset email failed",await mail.text());await env.DB.prepare("DELETE FROM password_resets WHERE id=?").bind(rid).run();return json({error:"We could not send the reset email. Please try later or contact LUMIVISION."},502)}
    }
   }
   return json({ok:true,message:"If an account exists for that email, password reset instructions have been sent."});
  }
  if(path==="/api/reset-password"&&method==="POST"){
   await ensureSecurity(env.DB);
   if(await securityRateLimited(env.DB,request,"password_reset_attempt","",8,8,60))return json({error:"Too many password reset attempts. Please try again later."},429);
   await securityEvent(env.DB,request,"password_reset_attempt");
   const x=await body(request);if(!x||typeof x.token!=="string"||typeof x.password!=="string"||x.password.length<10||x.password.length>128)return json({error:"Use a valid reset link and a password of at least 10 characters."},400);
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS password_resets (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,expires_at TEXT NOT NULL,used_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
   const tokenHash=await hash(x.token),r=await env.DB.prepare("SELECT id,user_id FROM password_resets WHERE token_hash=? AND used_at IS NULL AND expires_at>datetime('now')").bind(tokenHash).first();
   if(!r)return json({error:"This password reset link is invalid or expired. Request a new one."},400);
   const salt=id(),pass=await passwordHash(x.password,salt);
   await env.DB.prepare("UPDATE users SET password_hash=?,password_salt=? WHERE id=?").bind(pass,salt,r.user_id).run();
   await env.DB.prepare("UPDATE password_resets SET used_at=datetime('now') WHERE user_id=? AND used_at IS NULL").bind(r.user_id).run();
   await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(r.user_id).run();
   return json({ok:true,message:"Password updated. Please sign in with your new password."});
  }
 if(path==="/api/product-image"&&method==="GET"){
  if(!env.PRODUCT_IMAGES)return json({error:"Product image storage is not configured."},503);
  const key=url.searchParams.get("key")||"";
  if(!/^[a-zA-Z0-9/_-]+\\.(jpg|jpeg|png|webp)$/i.test(key)||key.includes(".."))return json({error:"Invalid image key."},400);
  const obj=await env.PRODUCT_IMAGES.get(key);if(!obj)return new Response("Not found",{status:404});
  return new Response(obj.body,{headers:{"content-type":obj.httpMetadata?.contentType||"application/octet-stream","cache-control":"public, max-age=86400","x-content-type-options":"nosniff"}});
 }
 if(path==="/api/products"&&method==="GET"){
  await ensureProducts(env.DB);
  const rows=await env.DB.prepare("SELECT id,name,category,shape,material,price,tag,style,stock,active,description,colour,eye_size,bridge_size,temple_length,image_key,lens_options_json FROM products WHERE active=1 ORDER BY id").all();
  return json({products:rows.results.map(p=>({...p,image_url:p.image_key?"/api/product-image?key="+encodeURIComponent(p.image_key):null,lens_options:(()=>{try{return JSON.parse(p.lens_options_json||"[]")}catch{return []}})()}))});
 }
 if(path==="/api/health"&&method==="GET"){
  try{
   const tables=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('users','sessions','appointments','orders','wishlist') ORDER BY name").all();
   const adminEmail=(env.ADMIN_EMAIL||"").trim().toLowerCase();
   const admin=adminEmail?await env.DB.prepare("SELECT role FROM users WHERE email=?").bind(adminEmail).first():null;
   return json({ok:true,database:"connected",tables:tables.results.map(x=>x.name),adminEmailConfigured:!!adminEmail,adminAccountCreated:!!admin,adminRole:admin?.role||null});
  }catch(e){console.error("LUMIVISION health check failed",e);return json({ok:false,database:"query_failed",error:"Could not query the LUMIVISION database."},500)}
 }
 try {
  if(path==="/api/register"&&method==="POST"){
   await ensureSecurity(env.DB);
   if(await securityRateLimited(env.DB,request,"register_attempt","",5,5,60))return json({error:"Too many account creation attempts. Please try again later."},429);
   await securityEvent(env.DB,request,"register_attempt");
   const x=await body(request);
   if(!x||!validEmail(x.email)||typeof x.password!=="string"||x.password.length<10||x.password.length>128||typeof x.name!=="string"||x.name.trim().length<2||x.name.length>100)return json({error:"Enter your name, a valid email and a password of at least 10 characters."},400);
   const email=x.email.trim().toLowerCase();
   const existing=await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
   if(existing)return json({error:"An account already exists for this email. Please use Sign in instead."},409);
   const salt=id(), pass=await passwordHash(x.password,salt), uid=id();
   const role=email===(env.ADMIN_EMAIL||"").trim().toLowerCase()?"admin":"customer";
   try{
    await env.DB.prepare("INSERT INTO users(id,email,name,password_hash,password_salt,role) VALUES(?,?,?,?,?,?)").bind(uid,email,x.name.trim(),pass,salt,role).run();
   }catch(e){console.error("LUMIVISION user insert failed",e);return json({error:"Could not create the account record. Please retry once."},500)}
   const token=id(), th=await hash(token);
   try{
    await env.DB.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,datetime('now','+14 days'))").bind(th,uid).run();
   }catch(e){console.error("LUMIVISION session creation failed",e);return json({error:"Your account was created, but automatic sign-in failed. Please use Sign in with the password you just created."},500)}
   return new Response(JSON.stringify({user:{id:uid,email,name:x.name.trim(),role}}),{headers:{"content-type":"application/json","cache-control":"no-store","set-cookie":cookie(token,1209600)}});
  }
  if(path==="/api/login"&&method==="POST"){
   await ensureSecurity(env.DB);
   const x=await body(request);if(!x||!validEmail(x.email)||typeof x.password!=="string")return json({error:"Enter your email and password."},400);
   const loginType=x.login_type==="admin"?"admin":"patient";
   const loginEmail=x.email.trim().toLowerCase();
   if(await securityRateLimited(env.DB,request,"login_failed",loginEmail,12,8,15))return json({error:"Too many unsuccessful sign-in attempts. Please wait 15 minutes before trying again."},429);
   const u=await env.DB.prepare("SELECT id,email,name,phone,role,password_hash,password_salt,COALESCE(account_status,'active') AS account_status FROM users WHERE email=?").bind(loginEmail).first();
   const candidate=u?await passwordHash(x.password,u.password_salt):"";
   if(!u||candidate!==u.password_hash||u.account_status!=="active"){await securityEvent(env.DB,request,"login_failed",loginEmail);return json({error:"Email or password is incorrect."},401);}
   if((loginType==="admin"&&u.role!=="admin")||(loginType==="patient"&&u.role==="admin"))return json({error:loginType==="admin"?"This account does not have administrator access.":"Administrator accounts must use Admin sign in."},403);
   const token=id(),th=await hash(token);await env.DB.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,datetime('now','+14 days'))").bind(th,u.id).run();
   return new Response(JSON.stringify({user:{id:u.id,email:u.email,name:u.name,phone:u.phone,role:u.role}}),{headers:{"content-type":"application/json","cache-control":"no-store","set-cookie":cookie(token,1209600)}});
  }
  if(path==="/api/logout"&&method==="POST"){
   const token=getCookie(request,"lv_session");if(token)await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await hash(token)).run();
   return new Response(JSON.stringify({ok:true}),{headers:{"content-type":"application/json","cache-control":"no-store","set-cookie": cookie("",0)}});
  }
  // Public, read-only availability: expose times/status only, never patient details.
  if(path==="/api/appointment-slots"&&method==="GET"){
   // Keep availability reads independent from the unique-index migration used by booking writes.
   await ensureAppointmentDetails(env.DB);
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS appointment_slot_blocks (id TEXT PRIMARY KEY,slot_date TEXT NOT NULL,slot_time TEXT NOT NULL,reason TEXT,created_by TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')),UNIQUE(slot_date,slot_time))").run();
   const date=String(url.searchParams.get("date")||"");
   if(!validClinicDate(date)||date<clinicDateIST())return json({error:"Choose a valid date from today onward."},400);
   const [rows,blocks]=await Promise.all([env.DB.prepare("SELECT preferred_time,status FROM appointments WHERE preferred_date=? AND status IN ('requested','confirmed')").bind(date).all(),env.DB.prepare("SELECT slot_time,reason FROM appointment_slot_blocks WHERE slot_date=?").bind(date).all()]);
   const booked=new Map(rows.results.map(r=>[r.preferred_time,r.status])),blocked=new Map(blocks.results.map(r=>[r.slot_time,r.reason]));
   const slots=clinicSlots().map(time=>{const status=booked.get(time)|| (blocked.has(time)?"blocked":"available");return {time,status,available:status==="available",reason:blocked.get(time)||null}});
   return json({date,timezone:"Asia/Kolkata",slots});
  }
  // Ensure the status column exists before auth() queries it on legacy D1 databases.
  await ensureAccountStatus(env.DB);
  const user=await requireAuth(request,env);

  // Account deletion requests are reviewed by an administrator; no patient data is deleted automatically.
  if(path==="/api/account-deletion-requests"&&method==="POST"){
   if(!user||user.role!=="customer")return json({error:"Sign in with your patient account to submit a deletion request."},401);
   await ensureSecurity(env.DB);
   if(await securityRateLimited(env.DB,request,"account_deletion_request",user.id,4,1,1440))return json({error:"You already have a recent request. Please wait for the clinic to review it."},429);
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS account_deletion_requests (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verification_required','verified','processing','fulfilled','rejected')),patient_message TEXT NOT NULL DEFAULT '',admin_note TEXT NOT NULL DEFAULT '',reviewed_by TEXT,created_at TEXT NOT NULL DEFAULT (datetime('now')),updated_at TEXT NOT NULL DEFAULT (datetime('now')),reviewed_at TEXT,fulfilled_at TEXT)").run();
   await ensureAccountDeletionOriginalPhone(env.DB);
   const active=await env.DB.prepare("SELECT id,status FROM account_deletion_requests WHERE user_id=? AND status NOT IN ('fulfilled','rejected') ORDER BY created_at DESC LIMIT 1").bind(user.id).first();
   if(active)return json({error:"You already have an open deletion request.",request:active},409);
   const x=await body(request),message=String(x?.message||"").trim();
   if(message.length>500)return json({error:"The optional message must be 500 characters or fewer."},400);
   const requestId=id();
   const snapshot=await env.DB.prepare("SELECT phone FROM users WHERE id=? AND role='customer'").bind(user.id).first();
   await env.DB.prepare("INSERT INTO account_deletion_requests(id,user_id,patient_message,original_phone) VALUES(?,?,?,?)").bind(requestId,user.id,message,snapshot?.phone||null).run();
   await ensurePhase7(env.DB);await logPatientAudit(env.DB,user.id,"account_deletion_requested",user.id,"request_id="+requestId);
   await securityEvent(env.DB,request,"account_deletion_request",user.id);
   return json({ok:true,request:{id:requestId,status:"pending",created_at:new Date().toISOString()},message:"Your request has been submitted for administrator review. Your account remains active until the review process is completed."},201);
  }
  if(path==="/api/account-deletion-requests"&&method==="GET"){
   if(!user)return json({error:"Please sign in to view deletion requests."},401);
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS account_deletion_requests (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verification_required','verified','processing','fulfilled','rejected')),patient_message TEXT NOT NULL DEFAULT '',admin_note TEXT NOT NULL DEFAULT '',reviewed_by TEXT,created_at TEXT NOT NULL DEFAULT (datetime('now')),updated_at TEXT NOT NULL DEFAULT (datetime('now')),reviewed_at TEXT,fulfilled_at TEXT)").run();
   await ensureAccountDeletionOriginalPhone(env.DB);
   if(user.role==="admin"){
    const rows=await env.DB.prepare("SELECT r.id,r.status,r.patient_message,r.admin_note,r.created_at,r.updated_at,r.reviewed_at,r.fulfilled_at,u.id AS patient_user_id,u.name AS patient_name,u.email AS patient_email,u.phone AS patient_phone,a.name AS reviewer_name FROM account_deletion_requests r LEFT JOIN users u ON u.id=r.user_id LEFT JOIN users a ON a.id=r.reviewed_by ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'verification_required' THEN 1 WHEN 'verified' THEN 2 WHEN 'processing' THEN 3 ELSE 4 END,r.created_at DESC LIMIT 200").all();
    return json({requests:rows.results||[]});
   }
   const rows=await env.DB.prepare("SELECT id,status,patient_message,admin_note,created_at,updated_at,reviewed_at,fulfilled_at FROM account_deletion_requests WHERE user_id=? ORDER BY created_at DESC LIMIT 20").bind(user.id).all();
   return json({requests:rows.results||[]});
  }
  if(path==="/api/admin/account-deletion-request/support-review"&&method==="POST"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   const x=await body(request),requestId=String(x?.request_id||""),chatId=String(x?.chat_id||""),decision=String(x?.decision||""),reason=String(x?.reason||"").trim();
   if(!requestId||!chatId||!["belongs_to_patient","not_patient","uncertain"].includes(decision)||reason.length<10||reason.length>500)return json({error:"Provide a valid request, chat, review decision and reason (10–500 characters)."},400);
   await ensureSupportTables(env.DB);await ensurePhase7(env.DB);await ensureAccountDeletionOriginalPhone(env.DB);
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS account_deletion_support_reviews (request_id TEXT NOT NULL,chat_id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN ('belongs_to_patient','not_patient','uncertain')),reason TEXT NOT NULL,reviewed_by TEXT NOT NULL,reviewed_at TEXT NOT NULL DEFAULT (datetime('now')),PRIMARY KEY(request_id,chat_id))").run();
   const req=await env.DB.prepare("SELECT r.id,r.user_id,r.status,r.original_phone,u.role FROM account_deletion_requests r JOIN users u ON u.id=r.user_id WHERE r.id=?").bind(requestId).first();
   if(!req||req.role!=="customer"||["fulfilled","rejected"].includes(req.status))return json({error:"Deletion request not found or already closed."},404);
   const chat=await env.DB.prepare("SELECT id FROM support_chats WHERE id=? AND (customer_user_id=? OR (customer_user_id IS NULL AND ?<>'' AND customer_phone=?))").bind(chatId,req.user_id,req.original_phone||"",req.original_phone||"").first();
   if(!chat)return json({error:"That support conversation is not linked to this patient or a matching legacy phone record."},403);
   const auditDetails=("request_id="+requestId+"; chat_id="+chatId+"; decision="+decision+"; reason="+reason).slice(0,300);
   await env.DB.batch([
    env.DB.prepare("INSERT INTO account_deletion_support_reviews(request_id,chat_id,decision,reason,reviewed_by,reviewed_at) VALUES(?,?,?,?,?,datetime('now')) ON CONFLICT(request_id,chat_id) DO UPDATE SET decision=excluded.decision,reason=excluded.reason,reviewed_by=excluded.reviewed_by,reviewed_at=datetime('now')").bind(requestId,chatId,decision,reason,user.id),
    env.DB.prepare("INSERT INTO patient_audit_logs(id,actor_user_id,action,target_user_id,details) VALUES(?,?,?,?,?)").bind(id(),user.id,"account_deletion_support_chat_review",req.user_id,auditDetails)
   ]);
   return json({ok:true,decision,message:"Support-chat review and audit entry saved."});
  }
  if(path==="/api/admin/account-deletion-request/inventory"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   const requestId=new URL(request.url).searchParams.get("id")||"";
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS account_deletion_requests (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verification_required','verified','processing','fulfilled','rejected')),patient_message TEXT NOT NULL DEFAULT '',admin_note TEXT NOT NULL DEFAULT '',reviewed_by TEXT,created_at TEXT NOT NULL DEFAULT (datetime('now')),updated_at TEXT NOT NULL DEFAULT (datetime('now')),reviewed_at TEXT,fulfilled_at TEXT)").run();
   await ensureAccountDeletionOriginalPhone(env.DB);
    const requestRow=await env.DB.prepare("SELECT r.id,r.user_id,r.status,r.original_phone,u.email AS original_email FROM account_deletion_requests r LEFT JOIN users u ON u.id=r.user_id WHERE r.id=?").bind(requestId).first();
   if(!requestRow)return json({error:"Deletion request not found."},404);
   await ensureAccountStatus(env.DB);await ensurePatientRecords(env.DB);await ensurePhase7(env.DB);await ensurePhase8(env.DB);await ensureAppointmentReminderLog(env.DB);await ensureSecurity(env.DB);await ensureBilling(env.DB);await ensureLoyalty(env.DB);
 await env.DB.prepare("CREATE TABLE IF NOT EXISTS password_resets (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,expires_at TEXT NOT NULL,used_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
 await env.DB.prepare("CREATE TABLE IF NOT EXISTS newsletter_subscribers (email TEXT PRIMARY KEY COLLATE NOCASE, consent_at TEXT NOT NULL DEFAULT (datetime('now')), source TEXT NOT NULL DEFAULT ('website'), status TEXT NOT NULL DEFAULT ('subscribed'))").run();
   await ensureSupportTables(env.DB);
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS account_deletion_support_reviews (request_id TEXT NOT NULL,chat_id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN ('belongs_to_patient','not_patient','uncertain')),reason TEXT NOT NULL,reviewed_by TEXT NOT NULL,reviewed_at TEXT NOT NULL DEFAULT (datetime('now')),PRIMARY KEY(request_id,chat_id))").run();
   const uid=requestRow.user_id;
   const queries=[
    ["appointments","SELECT COUNT(*) AS n FROM appointments WHERE user_id=?"],
    ["orders","SELECT COUNT(*) AS n FROM orders WHERE user_id=?"],
    ["wishlist_items","SELECT COUNT(*) AS n FROM wishlist WHERE user_id=?" ],
    ["appointment_reminders","SELECT COUNT(*) AS n FROM appointment_reminder_log r JOIN appointments a ON a.id=r.appointment_id WHERE a.user_id=?" ],
    ["support_chats_matching_phone","SELECT COUNT(*) AS n FROM support_chats WHERE customer_user_id=? OR (customer_user_id IS NULL AND ?<>'' AND customer_phone=?)"],
    ["support_messages_matching_phone","SELECT COUNT(*) AS n FROM support_messages m JOIN support_chats c ON c.id=m.chat_id WHERE c.customer_user_id=? OR (c.customer_user_id IS NULL AND ?<>'' AND c.customer_phone=?)" ],
    ["encrypted_clinical_records","SELECT COUNT(*) AS n FROM patient_records WHERE patient_user_id=?"],
    ["patient_consents","SELECT COUNT(*) AS n FROM patient_consents WHERE patient_user_id=?"],
    ["patient_notifications","SELECT COUNT(*) AS n FROM patient_notifications WHERE patient_user_id=?"],
    ["billing_invoices","SELECT COUNT(*) AS n FROM billing_invoices WHERE patient_user_id=?"],
    ["billing_payments","SELECT COUNT(*) AS n FROM billing_payments p JOIN billing_invoices i ON i.id=p.invoice_id WHERE i.patient_user_id=?"],
    ["newsletter_subscriptions","SELECT COUNT(*) AS n FROM newsletter_subscribers WHERE lower(email)=lower((SELECT email FROM users WHERE id=?))"],
    ["active_sessions","SELECT COUNT(*) AS n FROM sessions WHERE user_id=?"],
    ["password_reset_tokens","SELECT COUNT(*) AS n FROM password_resets WHERE user_id=?"],
    ["loyalty_membership","SELECT COUNT(*) AS n FROM loyalty_memberships WHERE customer_user_id=?"],
    ["loyalty_transactions","SELECT COUNT(*) AS n FROM loyalty_transactions WHERE customer_user_id=?"],
    ["security_events_by_subject","SELECT COUNT(*) AS n FROM security_events WHERE subject_hash IN (?,?)"],
    ["audit_entries_as_actor","SELECT COUNT(*) AS n FROM patient_audit_logs WHERE actor_user_id=?"],
    ["audit_entries_as_target","SELECT COUNT(*) AS n FROM patient_audit_logs WHERE target_user_id=?"]
   ];
   const counts={};
   for(const [key,sql] of queries){
    const row=key.startsWith("support_")
     ?await env.DB.prepare(sql).bind(uid,requestRow.original_phone||"",requestRow.original_phone||"").first()
     :key==="security_events_by_subject"
      ?await env.DB.prepare(sql).bind(await hash("lv-subject:"+(String(requestRow.original_email||"").trim()?String(requestRow.original_email).trim().toLowerCase():"missing-email:"+uid)),await hash("lv-subject:"+String(uid).trim().toLowerCase())).first()
      :await env.DB.prepare(sql).bind(uid).first();
    counts[key]=Number(row?.n||0);
   }
   const supportOffset=Math.max(0,Math.min(100000,Number(new URL(request.url).searchParams.get("offset")||0)||0));
   const supportWhere="(customer_user_id=? OR (?<>'' AND customer_user_id IS NULL AND customer_phone=?))";
   const supportTotal=await env.DB.prepare("SELECT COUNT(*) AS n FROM support_chats WHERE "+supportWhere).bind(uid,requestRow.original_phone||"",requestRow.original_phone||"").first();
   const supportChats=await env.DB.prepare("SELECT c.id,c.customer_name,c.customer_phone,c.customer_user_id,c.status,c.created_at,CASE WHEN c.customer_user_id=? THEN 'linked_account' ELSE 'legacy_phone_match' END AS match_type,r.decision,r.reason,r.reviewed_at FROM support_chats c LEFT JOIN account_deletion_support_reviews r ON r.request_id=? AND r.chat_id=c.id WHERE c.customer_user_id=? OR (?<>'' AND c.customer_user_id IS NULL AND c.customer_phone=?) ORDER BY c.created_at DESC LIMIT 100 OFFSET ?").bind(uid,requestId,uid,requestRow.original_phone||"",requestRow.original_phone||"",supportOffset).all();
   const patient=await env.DB.prepare("SELECT id,name,email,phone,created_at,account_status FROM users WHERE id=? AND role='customer'").bind(uid).first();
   await logPatientAudit(env.DB,user.id,"account_deletion_inventory_view",uid,"request_id="+requestId);
   return json({request_id:requestId,status:requestRow.status,patient,counts,support_chats:supportChats.results||[],support_chats_total:Number(supportTotal?.n||0),support_chats_offset:supportOffset,support_chats_has_more:supportOffset+((supportChats.results||[]).length)<Number(supportTotal?.n||0),warning:"Inventory counts identify linked records; they do not determine which records may legally be erased. Review each category and applicable retention obligations before processing. Encrypted D1 backup snapshots have a 30-day retention target, not a guaranteed deadline: cleanup occurs only after a successful scheduled backup run. A deletion request does not edit existing backup snapshots, and restored data must be reconciled before it is returned to service."});
  }
  if(path==="/api/admin/account-deletion-request"&&method==="PATCH"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await env.DB.prepare("CREATE TABLE IF NOT EXISTS account_deletion_requests (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verification_required','verified','processing','fulfilled','rejected')),patient_message TEXT NOT NULL DEFAULT '',admin_note TEXT NOT NULL DEFAULT '',reviewed_by TEXT,created_at TEXT NOT NULL DEFAULT (datetime('now')),updated_at TEXT NOT NULL DEFAULT (datetime('now')),reviewed_at TEXT,fulfilled_at TEXT)").run();
   await ensureAccountDeletionOriginalPhone(env.DB);
   const x=await body(request),requestId=String(x?.id||""),status=String(x?.status||""),note=String(x?.admin_note||"").trim();
   if(!requestId||!["verification_required","verified","processing","fulfilled","rejected"].includes(status)||note.length<5||note.length>1000)return json({error:"Select a valid review status and enter an administrative note (5–1,000 characters)."},400);
   const current=await env.DB.prepare("SELECT id,user_id,status FROM account_deletion_requests WHERE id=?").bind(requestId).first();
   if(!current)return json({error:"Deletion request not found."},404);
   const allowed={pending:["verification_required","verified","rejected"],verification_required:["verified","rejected"],verified:["processing","rejected"],processing:["fulfilled","rejected"],fulfilled:[],rejected:[]};
   if(!allowed[current.status]?.includes(status))return json({error:"That status transition is not allowed. Refresh the request list."},409);
   if(status==="fulfilled"&&x.confirm_retention_review!==true)return json({error:"Confirm that the linked clinical, appointment, order and financial records were reviewed before processing account closure."},400);
   if(status==="fulfilled"){
    await ensureSupportTables(env.DB);
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS account_deletion_support_reviews (request_id TEXT NOT NULL,chat_id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN ('belongs_to_patient','not_patient','uncertain')),reason TEXT NOT NULL,reviewed_by TEXT NOT NULL,reviewed_at TEXT NOT NULL DEFAULT (datetime('now')),PRIMARY KEY(request_id,chat_id))").run();
    const p=await env.DB.prepare("SELECT original_phone FROM account_deletion_requests WHERE id=? AND user_id=?").bind(requestId,current.user_id).first();
    const unresolved=await env.DB.prepare("SELECT COUNT(*) AS n FROM support_chats c LEFT JOIN account_deletion_support_reviews r ON r.request_id=? AND r.chat_id=c.id WHERE (c.customer_user_id=? OR (?<>'' AND c.customer_user_id IS NULL AND c.customer_phone=?)) AND (r.decision IS NULL OR r.decision='uncertain')").bind(requestId,current.user_id,p?.original_phone||"",p?.original_phone||"").first();
    if(Number(unresolved?.n||0)>0)return json({error:"Review every linked or possible legacy support conversation before completing account closure."},409);
    try{
     await finalizePatientAccountDeletion(env.DB,requestId,current.user_id,user.id,note);
    }catch(e){console.error("Account deletion processing failed",e);return json({error:"Account closure could not be completed. The request remains in processing; review the database and retry only after reconciliation."},500)}
    return json({ok:true,status:"fulfilled",message:"Account sign-in has been disabled, sessions revoked and eligible direct contact fields cleared. Clinical and financial records were retained for controlled access; this is not a claim that all historical data has been erased."});
   }
   await env.DB.prepare("UPDATE account_deletion_requests SET status=?,admin_note=?,reviewed_by=?,updated_at=datetime('now'),reviewed_at=COALESCE(reviewed_at,datetime('now')) WHERE id=?").bind(status,note,user.id,requestId).run();
   await ensurePhase7(env.DB);await logPatientAudit(env.DB,user.id,"account_deletion_"+status,current.user_id,"request_id="+requestId);
   return json({ok:true,status,message:"Deletion request review status updated."});
  }

  if(path==="/api/support/start"&&method==="POST"){
   await ensureSupportTables(env.DB);
   const x=await body(request),name=String(x?.name||"").trim(),phone=String(x?.phone||"").trim(),message=String(x?.message||"").trim();
   if(name.length<2||name.length>100||phone.length<10||phone.length>20||![...phone].every(c=>"0123456789+()- ".includes(c))||[...phone].filter(c=>c>="0"&&c<="9").length<10||message.length<1||message.length>2000)return json({error:"Enter your name, a valid phone number and a message."},400);
   const chatId=id(),access=id(),linkedUserId=user?.role==="customer"?user.id:null;await env.DB.prepare("INSERT INTO support_chats(id,access_hash,customer_name,customer_phone,customer_user_id) VALUES(?,?,?,?,?)").bind(chatId,await hash(access),name,phone,linkedUserId).run();
   await env.DB.prepare("INSERT INTO support_messages(id,chat_id,sender_type,message) VALUES(?,?,?,?)").bind(id(),chatId,"customer",message).run();
   return json({ok:true,chat_id:chatId,access_token:access,messages:[{sender_type:"customer",message,created_at:new Date().toISOString()}]},201);
  }
  if(path==="/api/support/messages"&&method==="GET"){
   await ensureSupportTables(env.DB);
   const chatId=url.searchParams.get("chat_id")||"",token=request.headers.get("x-support-token")||"";
   if(!chatId||!token)return json({error:"Support conversation credentials are required."},401);
   await ensureAccountStatus(env.DB);const chat=await env.DB.prepare("SELECT c.id,c.status,COALESCE(u.account_status,'active') AS account_status FROM support_chats c LEFT JOIN users u ON u.id=c.customer_user_id WHERE c.id=? AND c.access_hash=?").bind(chatId,await hash(token)).first();
   if(!chat||chat.account_status!=="active")return json({error:"Support conversation not found."},404);
   const rows=await env.DB.prepare("SELECT sender_type,message,created_at FROM support_messages WHERE chat_id=? ORDER BY created_at,id LIMIT 200").bind(chatId).all();
   return json({status:chat.status,messages:rows.results});
  }
  if(path==="/api/support/messages"&&method==="POST"){
   const x=await body(request),chatId=String(x?.chat_id||""),token=request.headers.get("x-support-token")||"",message=String(x?.message||"").trim();
   if(!chatId||!token||!message||message.length>2000)return json({error:"Enter a message to send."},400);
   await ensureAccountStatus(env.DB);const chat=await env.DB.prepare("SELECT c.id,c.status,COALESCE(u.account_status,'active') AS account_status FROM support_chats c LEFT JOIN users u ON u.id=c.customer_user_id WHERE c.id=? AND c.access_hash=?").bind(chatId,await hash(token)).first();
   if(!chat||chat.status!=="open"||chat.account_status!=="active")return json({error:"This support conversation is unavailable or closed."},404);
   await env.DB.prepare("INSERT INTO support_messages(id,chat_id,sender_type,message) VALUES(?,?,?,?)").bind(id(),chatId,"customer",message).run();
   await env.DB.prepare("UPDATE support_chats SET updated_at=datetime('now') WHERE id=?").bind(chatId).run();
   return json({ok:true});
  }
  if(path==="/api/admin/support/messages"&&method==="GET"){
   if(!user||user.role!=="admin"||String(user.email||"").trim().toLowerCase()!=="optombadalmohanty@gmail.com")return json({error:"Main administrator access required."},403);
   const chatId=url.searchParams.get("chat_id")||"";
   await ensureSupportTables(env.DB);await ensureAccountStatus(env.DB);const linked=await env.DB.prepare("SELECT c.id FROM support_chats c LEFT JOIN users u ON u.id=c.customer_user_id WHERE c.id=? AND (c.customer_user_id IS NULL OR COALESCE(u.account_status,'active')='active')").bind(chatId).first();if(!linked)return json({error:"This conversation is unavailable in routine support access."},404);
   const rows=await env.DB.prepare("SELECT sender_type,message,created_at FROM support_messages WHERE chat_id=? ORDER BY created_at,id LIMIT 200").bind(chatId).all();
   return json({messages:rows.results});
  }
  if(path==="/api/admin/support/chats"&&(method==="GET"||method==="POST")){
   if(!user||user.role!=="admin"||String(user.email||"").trim().toLowerCase()!=="optombadalmohanty@gmail.com")return json({error:"Main administrator access required."},403);
   await ensureSupportTables(env.DB);
   if(method==="GET"){await ensureAccountStatus(env.DB);const rows=await env.DB.prepare("SELECT c.id,c.customer_name,c.customer_phone,c.customer_user_id,CASE WHEN c.customer_user_id IS NULL THEN 'unlinked_legacy' ELSE 'linked' END AS account_link,(SELECT message FROM support_messages m WHERE m.chat_id=c.id ORDER BY m.created_at DESC,m.id DESC LIMIT 1) AS last_message,(SELECT COUNT(*) FROM support_messages m WHERE m.chat_id=c.id AND m.sender_type='customer') AS customer_messages,c.status,c.created_at,c.updated_at FROM support_chats c LEFT JOIN users u ON u.id=c.customer_user_id WHERE c.customer_user_id IS NULL OR COALESCE(u.account_status,'active')='active' ORDER BY c.updated_at DESC LIMIT 100").all();return json({chats:rows.results});}
   const x=await body(request),chatId=String(x?.chat_id||""),message=String(x?.message||"").trim();
   if(!chatId||!message||message.length>2000)return json({error:"Enter a reply."},400);
   const chat=await env.DB.prepare("SELECT id FROM support_chats WHERE id=? AND status='open'").bind(chatId).first();if(!chat)return json({error:"Open conversation not found."},404);
   await env.DB.prepare("INSERT INTO support_messages(id,chat_id,sender_type,message) VALUES(?,?,?,?)").bind(id(),chatId,"executive",message).run();
   await env.DB.prepare("UPDATE support_chats SET updated_at=datetime('now') WHERE id=?").bind(chatId).run();return json({ok:true});
  }
  if(path==="/api/admin/backups"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   if(!env.BACKUPS)return json({error:"Backup storage is not connected. Configure the private BACKUPS R2 binding."},503);
   const page=await env.BACKUPS.list({prefix:"lumivision/",limit:30});
   const backups=(page.objects||[]).map(o=>({key:o.key,uploaded:o.uploaded?.toISOString?.()||null,size:o.size,format:o.customMetadata?.format||"Encrypted D1 backup",encryption:o.customMetadata?.encryption||"AES-256-GCM",sha256:o.customMetadata?.sha256||null,plain_bytes:Number(o.customMetadata?.plainBytes||0)}));
   return json({backups,truncated:!!page.truncated,retention_days:30});
  }
  if(path==="/api/loyalty"&&method==="GET"){
   if(!user)return json({error:"Please sign in."},401);
   await ensureLoyalty(env.DB);
   const membership=await env.DB.prepare("SELECT status,enrolled_at FROM loyalty_memberships WHERE customer_user_id=?").bind(user.id).first();
   const [summary,history]=await Promise.all([env.DB.prepare("SELECT COALESCE(SUM(points),0) AS balance,COALESCE(SUM(CASE WHEN points>0 THEN points ELSE 0 END),0) AS earned,COALESCE(SUM(CASE WHEN points<0 THEN -points ELSE 0 END),0) AS redeemed FROM loyalty_transactions WHERE customer_user_id=?").bind(user.id).first(),env.DB.prepare("SELECT points,transaction_type,description,created_at FROM loyalty_transactions WHERE customer_user_id=? ORDER BY created_at DESC LIMIT 50").bind(user.id).all()]);
   const balance=Number(summary.balance||0);return json({enrolled:membership?.status==="active",enrolled_at:membership?.enrolled_at||null,balance,earned:Number(summary.earned||0),redeemed:Number(summary.redeemed||0),tier:loyaltyTier(balance),points_per_100_rupees:1,history:history.results||[]});
  }
  if(path==="/api/loyalty/join"&&method==="POST"){
   if(!user)return json({error:"Please sign in."},401);await ensureLoyalty(env.DB);
   await env.DB.prepare("INSERT INTO loyalty_memberships(customer_user_id,status) VALUES(?,'active') ON CONFLICT(customer_user_id) DO UPDATE SET status='active',updated_at=datetime('now')").bind(user.id).run();
   return json({ok:true,enrolled:true});
  }
  if(path==="/api/loyalty/leave"&&method==="POST"){
   if(!user)return json({error:"Please sign in."},401);await ensureLoyalty(env.DB);
   await env.DB.prepare("INSERT INTO loyalty_memberships(customer_user_id,status) VALUES(?,'withdrawn') ON CONFLICT(customer_user_id) DO UPDATE SET status='withdrawn',updated_at=datetime('now')").bind(user.id).run();
   return json({ok:true,enrolled:false});
  }
  if(path==="/api/admin/loyalty"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);await ensureLoyalty(env.DB);
   const q=(url.searchParams.get("q")||"").trim().slice(0,100),like="%"+q+"%";
   const rows=await env.DB.prepare("SELECT u.id,u.name,u.email,u.phone,COALESCE(m.status,'not_enrolled') AS membership_status,COALESCE(SUM(t.points),0) AS points,COALESCE(SUM(CASE WHEN t.points>0 THEN t.points ELSE 0 END),0) AS earned,COALESCE(SUM(CASE WHEN t.points<0 THEN -t.points ELSE 0 END),0) AS redeemed FROM users u LEFT JOIN loyalty_transactions t ON t.customer_user_id=u.id LEFT JOIN loyalty_memberships m ON m.customer_user_id=u.id WHERE u.role='customer' AND COALESCE(u.account_status,'active')='active' AND (?='' OR u.name LIKE ? OR u.email LIKE ? OR COALESCE(u.phone,'') LIKE ?) GROUP BY u.id ORDER BY points DESC,u.name LIMIT 100").bind(q,like,like,like).all();
   return json({customers:(rows.results||[]).map(r=>({...r,tier:loyaltyTier(Number(r.points||0))}))});
  }
  if(path==="/api/admin/loyalty/adjust"&&method==="POST"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);await ensureLoyalty(env.DB);await ensureAccountStatus(env.DB);const x=await body(request);
   if(!x||typeof x.customer_email!=="string"||!validEmail(x.customer_email)||!Number.isInteger(x.points)||x.points===0||Math.abs(x.points)>10000||typeof x.description!=="string"||x.description.trim().length<3||x.description.length>160||!["adjustment","redeemed"].includes(x.transaction_type))return json({error:"Enter a registered customer email, valid points and a short reason."},400);
   const patient=await env.DB.prepare("SELECT id,account_status FROM users WHERE email=? AND role='customer'").bind(x.customer_email.trim().toLowerCase()).first();if(!patient)return json({error:"Registered customer not found."},404);if(patient.account_status==="closed")return json({error:"Loyalty adjustments are disabled for closed accounts."},403);
   const current=await env.DB.prepare("SELECT COALESCE(SUM(points),0) AS balance FROM loyalty_transactions WHERE customer_user_id=?").bind(patient.id).first();if(Number(current.balance||0)+x.points<0)return json({error:"Redemption exceeds the customer's available points."},409);
   if((x.transaction_type==="redeemed"&&x.points>=0)||(x.transaction_type==="adjustment"&&x.points===0))return json({error:"Redemptions must be negative points; adjustments may add or remove points."},400);
   await env.DB.prepare("INSERT INTO loyalty_transactions(id,customer_user_id,points,transaction_type,description,created_by) VALUES(?,?,?,?,?,?)").bind(id(),patient.id,x.points,x.transaction_type,x.description.trim(),user.id).run();const balance=Number(current.balance||0)+x.points;return json({ok:true,balance,tier:loyaltyTier(balance)});
  }
  if(path==="/api/admin/security-events"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureSecurity(env.DB);
   const rows=await env.DB.prepare("SELECT event_type,created_at FROM security_events ORDER BY created_at DESC LIMIT 100").all();
   return json({events:rows.results||[]});
  }
  if(path==="/api/billing/invoices"&&method==="GET"){
   if(!user)return json({error:"Please sign in."},401);
   await ensureBilling(env.DB);await ensureAccountStatus(env.DB);
   // Routine billing screens exclude invoices linked to closed accounts. The records remain retained in D1 for separately authorised retention handling.
   const rows=user.role==="admin"?await env.DB.prepare("SELECT i.*,u.name AS account_name FROM billing_invoices i LEFT JOIN users u ON u.id=i.patient_user_id WHERE i.patient_user_id IS NULL OR COALESCE(u.account_status,'active')='active' ORDER BY i.created_at DESC LIMIT 300").all():await env.DB.prepare("SELECT * FROM billing_invoices WHERE patient_user_id=? ORDER BY created_at DESC LIMIT 100").bind(user.id).all();
   return json({invoices:rows.results});
  }
  if(path==="/api/admin/billing/invoices"&&method==="POST"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureBilling(env.DB);await ensureAccountStatus(env.DB);
   const x=await body(request);
   if(!x||typeof x.customer_name!=="string"||x.customer_name.trim().length<2||x.customer_name.length>120||!(x.customer_email===undefined||x.customer_email===""||typeof x.customer_email==="string"&&validEmail(x.customer_email))||typeof (x.customer_phone||"")!=="string"||(x.customer_phone||"").length>30||!Array.isArray(x.items)||x.items.length<1||x.items.length>20||typeof (x.payment_reference||"")!=="string")return json({error:"Enter customer details and at least one valid bill item."},400);
   const items=[];
   for(const v of x.items){if(!v||typeof v.name!=="string"||!v.name.trim()||v.name.length>120||!Number.isInteger(v.quantity)||v.quantity<1||v.quantity>100||!Number.isInteger(v.unit_price)||v.unit_price<0||v.unit_price>1000000)return json({error:"Each bill item needs a name, whole-number quantity and non-negative unit price."},400);items.push({name:v.name.trim(),quantity:v.quantity,unit_price:v.unit_price,line_total:v.quantity*v.unit_price});}
   const subtotal=items.reduce((s,v)=>s+v.line_total,0),discount=Number(x.discount_amount||0),tax=Number(x.tax_amount||0);
   if(!Number.isSafeInteger(subtotal)||!Number.isInteger(discount)||!Number.isInteger(tax)||discount<0||discount>subtotal||tax<0||tax>1000000)return json({error:"Check discount and tax amounts. Enter whole rupee amounts."},400);
   const total=subtotal-discount+tax,initial=Number(x.initial_payment||0),methods=["cash","upi","card","bank_transfer","other"];
   if(!Number.isSafeInteger(total)||total<1)return json({error:"Invoice total must be at least ₹1."},400);
   if(!Number.isInteger(initial)||initial<0||initial>total||!methods.includes(x.payment_method||"cash")||typeof (x.notes||"")!=="string"||(x.notes||"").length>500)return json({error:"Check initial payment, payment method and notes."},400);
   let patient=null;const email=(x.customer_email||"").trim().toLowerCase();
   if(email){patient=await env.DB.prepare("SELECT id,name,email,phone FROM users WHERE email=? AND role='customer' AND COALESCE(account_status,'active')='active'").bind(email).first();if(!patient)return json({error:"No registered customer account matches this email. Remove the email for a walk-in customer or check it."},404);}
   const invoiceId="LV-"+Date.now().toString(36).toUpperCase()+"-"+id().slice(0,6).toUpperCase(),status=initial===total?"paid":initial>0?"partial":"unpaid";
   await env.DB.prepare("INSERT INTO billing_invoices(id,patient_user_id,customer_name,customer_email,customer_phone,items_json,subtotal,discount_amount,tax_amount,total_amount,paid_amount,payment_status,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(invoiceId,patient?.id||null,x.customer_name.trim(),email||null,(x.customer_phone||"").trim()||null,JSON.stringify(items),subtotal,discount,tax,total,initial,status,(x.notes||"").trim()||null,user.id).run();
   if(initial>0)await env.DB.prepare("INSERT INTO billing_payments(id,invoice_id,amount,payment_method,reference,received_by) VALUES(?,?,?,?,?,?)").bind(id(),invoiceId,initial,x.payment_method||"cash",(x.payment_reference||"").slice(0,100)||null,user.id).run();
   if(patient&&status==="paid"){await ensureLoyalty(env.DB);await awardInvoicePoints(env.DB,{id:invoiceId,patient_user_id:patient.id,total_amount:total,paid_amount:initial},user.id);}
   await ensurePhase7(env.DB);if(patient)await logPatientAudit(env.DB,user.id,"billing_invoice_created",patient.id,"invoice_id="+invoiceId);
   return json({ok:true,invoice_id:invoiceId,total_amount:total,paid_amount:initial,balance_amount:total-initial,payment_status:status},201);
  }
  if(path==="/api/admin/billing/payment"&&method==="POST"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureBilling(env.DB);await ensureAccountStatus(env.DB);
   const x=await body(request),methods=["cash","upi","card","bank_transfer","other"];
   if(!x||typeof x.invoice_id!=="string"||!Number.isInteger(x.amount)||x.amount<1||!methods.includes(x.payment_method)||typeof (x.reference||"")!=="string"||(x.reference||"").length>100)return json({error:"Enter a valid payment amount and method."},400);
   const invoice=await env.DB.prepare("SELECT i.id,i.total_amount,i.paid_amount FROM billing_invoices i LEFT JOIN users u ON u.id=i.patient_user_id WHERE i.id=? AND (i.patient_user_id IS NULL OR COALESCE(u.account_status,'active')='active')").bind(x.invoice_id).first();
   if(!invoice)return json({error:"Invoice not found or unavailable for routine billing."},404);
   const balance=invoice.total_amount-invoice.paid_amount;if(x.amount>balance)return json({error:"Payment exceeds the outstanding balance of ₹"+balance+"."},409);
   await env.DB.prepare("INSERT INTO billing_payments(id,invoice_id,amount,payment_method,reference,received_by) VALUES(?,?,?,?,?,?)").bind(id(),invoice.id,x.amount,x.payment_method,(x.reference||"").trim()||null,user.id).run();
   const paid=invoice.paid_amount+x.amount,status=paid===invoice.total_amount?"paid":"partial";
   await env.DB.prepare("UPDATE billing_invoices SET paid_amount=?,payment_status=?,updated_at=datetime('now') WHERE id=?").bind(paid,status,invoice.id).run();
   if(status==="paid"){const full=await env.DB.prepare("SELECT id,patient_user_id,total_amount,paid_amount FROM billing_invoices WHERE id=?").bind(invoice.id).first();if(full?.patient_user_id){await ensureLoyalty(env.DB);await awardInvoicePoints(env.DB,full,user.id);}}
   return json({ok:true,paid_amount:paid,balance_amount:invoice.total_amount-paid,payment_status:status});
  }
  if(path==="/api/admin/billing/summary"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureBilling(env.DB);await ensureAccountStatus(env.DB);
   const from=url.searchParams.get("from")||new Date().toISOString().slice(0,10),to=url.searchParams.get("to")||from;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)return json({error:"Choose a valid date range."},400);
   const [totals,payments]=await Promise.all([env.DB.prepare("SELECT COUNT(*) AS invoice_count,COALESCE(SUM(i.total_amount),0) AS billed,COALESCE(SUM(i.total_amount-i.paid_amount),0) AS outstanding FROM billing_invoices i LEFT JOIN users u ON u.id=i.patient_user_id WHERE date(i.created_at)>=? AND date(i.created_at)<=? AND (i.patient_user_id IS NULL OR COALESCE(u.account_status,'active')='active')").bind(from,to).first(),env.DB.prepare("SELECT p.payment_method,COALESCE(SUM(p.amount),0) AS amount,COUNT(*) AS transactions FROM billing_payments p JOIN billing_invoices i ON i.id=p.invoice_id LEFT JOIN users u ON u.id=i.patient_user_id WHERE date(p.created_at)>=? AND date(p.created_at)<=? AND (i.patient_user_id IS NULL OR COALESCE(u.account_status,'active')='active') GROUP BY p.payment_method").bind(from,to).all()]);
   return json({from,to,summary:totals,payments:payments.results});
  }
  if(path==="/api/admin/analytics"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureAccountStatus(env.DB);await ensureBilling(env.DB);await ensureProducts(env.DB);
   const today=new Date().toISOString().slice(0,10),from=url.searchParams.get("from")||today.slice(0,8)+"01",to=url.searchParams.get("to")||today;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)return json({error:"Choose a valid date range."},400);
   const [summary,patients,appointments,orders,stock,paid,daily,payments,statuses,staff]=await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS invoice_count,COALESCE(SUM(i.total_amount),0) AS billed,COALESCE(SUM(i.paid_amount),0) AS collected,COALESCE(SUM(i.total_amount-i.paid_amount),0) AS outstanding FROM billing_invoices i LEFT JOIN users u ON u.id=i.patient_user_id WHERE date(i.created_at)>=? AND date(i.created_at)<=? AND (i.patient_user_id IS NULL OR COALESCE(u.account_status,'active')='active')").bind(from,to).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role='customer' AND COALESCE(account_status,'active')='active' AND COALESCE(account_status,'active')='active' AND COALESCE(account_status,'active')='active'").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM appointments a LEFT JOIN users u ON u.id=a.user_id WHERE date(a.created_at)>=? AND date(a.created_at)<=? AND (a.user_id IS NULL OR COALESCE(u.account_status,'active')='active')").bind(from,to).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM orders o LEFT JOIN users u ON u.id=o.user_id WHERE date(o.created_at)>=? AND date(o.created_at)<=? AND COALESCE(u.account_status,'active')='active'").bind(from,to).first(),
    env.DB.prepare("SELECT SUM(CASE WHEN active=1 THEN 1 ELSE 0 END) AS active_products,SUM(CASE WHEN active=1 AND stock<=2 THEN 1 ELSE 0 END) AS low_stock_products FROM products").first(),
    env.DB.prepare("SELECT COALESCE(SUM(p.amount),0) AS collected FROM billing_payments p JOIN billing_invoices i ON i.id=p.invoice_id LEFT JOIN users u ON u.id=i.patient_user_id WHERE date(p.created_at)>=? AND date(p.created_at)<=? AND (i.patient_user_id IS NULL OR COALESCE(u.account_status,'active')='active')").bind(from,to).first(),
    env.DB.prepare("SELECT date(p.created_at) AS day,COALESCE(SUM(p.amount),0) AS amount FROM billing_payments p JOIN billing_invoices i ON i.id=p.invoice_id LEFT JOIN users u ON u.id=i.patient_user_id WHERE date(p.created_at)>=? AND date(p.created_at)<=? AND (i.patient_user_id IS NULL OR COALESCE(u.account_status,'active')='active') GROUP BY date(p.created_at) ORDER BY day").bind(from,to).all(),
    env.DB.prepare("SELECT p.payment_method,COALESCE(SUM(p.amount),0) AS amount,COUNT(*) AS transactions FROM billing_payments p JOIN billing_invoices i ON i.id=p.invoice_id LEFT JOIN users u ON u.id=i.patient_user_id WHERE date(p.created_at)>=? AND date(p.created_at)<=? AND (i.patient_user_id IS NULL OR COALESCE(u.account_status,'active')='active') GROUP BY p.payment_method ORDER BY amount DESC").bind(from,to).all(),
    env.DB.prepare("SELECT a.status,COUNT(*) AS count FROM appointments a LEFT JOIN users u ON u.id=a.user_id WHERE date(a.created_at)>=? AND date(a.created_at)<=? AND (a.user_id IS NULL OR COALESCE(u.account_status,'active')='active') GROUP BY a.status ORDER BY count DESC").bind(from,to).all(),
    env.DB.prepare("SELECT u.name AS staff_name,COUNT(DISTINCT i.id) AS invoice_count,COALESCE(SUM(p.amount),0) AS collected FROM billing_invoices i LEFT JOIN users patient ON patient.id=i.patient_user_id LEFT JOIN users u ON u.id=i.created_by LEFT JOIN billing_payments p ON p.invoice_id=i.id AND date(p.created_at)>=? AND date(p.created_at)<=? WHERE date(i.created_at)>=? AND date(i.created_at)<=? AND (i.patient_user_id IS NULL OR COALESCE(patient.account_status,'active')='active') GROUP BY i.created_by,u.name ORDER BY collected DESC LIMIT 8").bind(from,to,from,to).all()
   ]);
   return json({from,to,summary,collected_in_period:Number(paid?.collected||0),registered_patients:Number(patients?.n||0),appointment_count:Number(appointments?.n||0),order_count:Number(orders?.n||0),active_products:Number(stock?.active_products||0),low_stock_products:Number(stock?.low_stock_products||0),daily_collections:daily.results||[],payment_methods:payments.results||[],appointment_status:statuses.results||[],staff_performance:staff.results||[]});
  }
  if(path==="/api/patient-records"&&(method==="GET"||method==="POST")){
   if(!user)return json({error:"Please sign in."},401);
   await ensurePatientRecords(env.DB);await ensurePhase7(env.DB);
   if(method==="POST"){
    if(user.role!=="admin")return json({error:"Only the optometry administrator can create clinical records."},403);
    await ensureAccountStatus(env.DB);
    const x=await body(request);
    const required=["patient_email","record_date","record_type","od_sph","od_cyl","od_axis","os_sph","os_cyl","os_axis","add","pd","visual_acuity_od","visual_acuity_os","iop_od","iop_os","anterior_segment","posterior_segment","assessment","plan","referral","clinical_notes"];
    if(!x||required.some(k=>typeof x[k]!=="string"||x[k].length>2000)||!validEmail(x.patient_email)||!/^\d{4}-\d{2}-\d{2}$/.test(x.record_date)||!["spectacle_prescription","contact_lens","comprehensive_exam","follow_up"].includes(x.record_type))return json({error:"Complete the required patient and examination fields."},400);
    const patient=await env.DB.prepare("SELECT id,name,email,account_status FROM users WHERE email=? AND role='customer'").bind(x.patient_email.trim().toLowerCase()).first();
    if(!patient)return json({error:"No customer account found for that email. Ask the patient to register first."},404);
    if(patient.account_status==="closed")return json({error:"Clinical records for this closed account are retained but unavailable through routine access."},403);
    if(!env.PATIENT_RECORDS_KEY)return json({error:"Clinical record encryption is not configured. Add the PATIENT_RECORDS_KEY Cloudflare secret first."},503);
    const extra=["practitioner_name","practitioner_registration","cl_od_power","cl_od_cyl","cl_od_axis","cl_os_power","cl_os_cyl","cl_os_axis","cl_bc","cl_dia","cl_brand","cl_schedule","cl_instructions","follow_up_date","follow_up_recommendation"];if(extra.some(k=>x[k]!==undefined&&(typeof x[k]!=="string"||x[k].length>2000)))return json({error:"Check practitioner, contact lens and follow-up details."},400);if(x.follow_up_date&&!/^\d{4}-\d{2}-\d{2}$/.test(x.follow_up_date))return json({error:"Enter a valid follow-up date."},400);const payload={patient_name:patient.name,patient_email:patient.email,od_sph:x.od_sph,od_cyl:x.od_cyl,od_axis:x.od_axis,os_sph:x.os_sph,os_cyl:x.os_cyl,os_axis:x.os_axis,add:x.add,pd:x.pd,visual_acuity_od:x.visual_acuity_od,visual_acuity_os:x.visual_acuity_os,iop_od:x.iop_od,iop_os:x.iop_os,anterior_segment:x.anterior_segment,posterior_segment:x.posterior_segment,assessment:x.assessment,plan:x.plan,referral:x.referral,clinical_notes:x.clinical_notes,practitioner_name:x.practitioner_name||"",practitioner_registration:x.practitioner_registration||"",cl_od_power:x.cl_od_power||"",cl_od_cyl:x.cl_od_cyl||"",cl_od_axis:x.cl_od_axis||"",cl_os_power:x.cl_os_power||"",cl_os_cyl:x.cl_os_cyl||"",cl_os_axis:x.cl_os_axis||"",cl_bc:x.cl_bc||"",cl_dia:x.cl_dia||"",cl_brand:x.cl_brand||"",cl_schedule:x.cl_schedule||"",cl_instructions:x.cl_instructions||"",follow_up_date:x.follow_up_date||"",follow_up_recommendation:x.follow_up_recommendation||""};
    const encrypted=await encryptPatientRecord(payload,env.PATIENT_RECORDS_KEY),rid=id();
    await env.DB.prepare("INSERT INTO patient_records(id,patient_user_id,created_by,record_date,record_type,iv,ciphertext) VALUES(?,?,?,?,?,?,?)").bind(rid,patient.id,user.id,x.record_date,x.record_type,encrypted.iv,encrypted.cipher).run();
    await logPatientAudit(env.DB,user.id,"clinical_record_created",patient.id,"record_type="+x.record_type+";date="+x.record_date);
    return json({ok:true,id:rid,message:"Encrypted clinical record saved."},201);
   }
   await ensureAccountStatus(env.DB);
   const target=user.role==="admin"?(url.searchParams.get("email")||"").trim().toLowerCase():user.email;
   let patientId=user.id;
   if(user.role==="admin"&&target){const p=await env.DB.prepare("SELECT id,account_status FROM users WHERE email=? AND role='customer'").bind(target).first();if(!p)return json({records:[]});if(p.account_status==="closed")return json({error:"Retained records for this closed account are unavailable through routine access."},403);patientId=p.id;}
   const rows=await env.DB.prepare("SELECT id,patient_user_id,record_date,record_type,iv,ciphertext,created_at FROM patient_records WHERE patient_user_id=? ORDER BY record_date DESC,created_at DESC LIMIT 100").bind(patientId).all();
   if(rows.results.length&&!env.PATIENT_RECORDS_KEY)return json({error:"Clinical record encryption key is not configured."},503);
   const records=[];for(const r of rows.results){try{records.push({id:r.id,record_date:r.record_date,record_type:r.record_type,created_at:r.created_at,...await decryptPatientRecord(r.iv,r.ciphertext,env.PATIENT_RECORDS_KEY)})}catch(e){console.error("Clinical record decrypt failed",r.id);return json({error:"A clinical record could not be decrypted. Check PATIENT_RECORDS_KEY; do not change or rotate it."},500)}}
   await logPatientAudit(env.DB,user.id,"clinical_records_view",patientId,"count="+records.length);
   return json({records});
  }

  if(path==="/api/admin/patients"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureAccountStatus(env.DB);await ensurePhase7(env.DB);
   const q=(url.searchParams.get("q")||"").trim().slice(0,100);
   const like="%"+q+"%";
   const rows=await env.DB.prepare("SELECT u.id,u.name,u.email,u.phone,u.created_at,(SELECT COUNT(*) FROM patient_records pr WHERE pr.patient_user_id=u.id) AS record_count,(SELECT COUNT(*) FROM appointments ap WHERE ap.user_id=u.id) AS appointment_count FROM users u WHERE u.role='customer' AND COALESCE(u.account_status,'active')='active' AND (?='' OR u.name LIKE ? OR u.email LIKE ? OR COALESCE(u.phone,'') LIKE ?) ORDER BY u.name LIMIT 100").bind(q,like,like,like).all();
   await logPatientAudit(env.DB,user.id,"patient_directory_view",null,"query="+q);
   return json({patients:rows.results});
  }
  if(path==="/api/admin/retained-clinical-records"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   const targetId=String(url.searchParams.get("user_id")||"").trim();
   const reason=String(url.searchParams.get("reason")||"").trim();
   const offset=Math.max(0,Math.min(100000,Math.floor(Number(url.searchParams.get("offset")||0)||0))),limit=50;
   if(!targetId||targetId.length>128||reason.length<20||reason.length>500)return json({error:"Provide a patient user ID and a specific access reason of 20–500 characters."},400);
   await ensureAccountStatus(env.DB);await ensurePatientRecords(env.DB);await ensurePhase7(env.DB);await ensurePhase8(env.DB);await ensureAppointmentDetails(env.DB);await ensureAppointmentReminderLog(env.DB);
   const patient=await env.DB.prepare("SELECT id,account_status FROM users WHERE id=? AND role='customer'").bind(targetId).first();
   if(!patient)return json({error:"Patient account not found."},404);
   if(patient.account_status!=="closed")return json({error:"This controlled route is only for retained records of closed accounts."},409);
   await logPatientAudit(env.DB,user.id,"retained_clinical_records_access",patient.id,"reason="+reason+";offset="+offset+";limit="+limit);
   const [recordCount,appointmentCount,consentCount,reminderCount,notificationCount,rows,appointments,consents,reminders,notifications]=await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM patient_records WHERE patient_user_id=?").bind(patient.id).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM appointments WHERE user_id=?").bind(patient.id).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM patient_consents WHERE patient_user_id=?").bind(patient.id).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM appointment_reminder_log WHERE appointment_id IN (SELECT id FROM appointments WHERE user_id=?)").bind(patient.id).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM patient_notifications WHERE patient_user_id=?").bind(patient.id).first(),
    env.DB.prepare("SELECT id,record_date,record_type,iv,ciphertext,created_at FROM patient_records WHERE patient_user_id=? ORDER BY record_date DESC,created_at DESC LIMIT ? OFFSET ?").bind(patient.id,limit,offset).all(),
    env.DB.prepare("SELECT id,service,preferred_date,preferred_time,status,created_at FROM appointments WHERE user_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?").bind(patient.id,limit,offset).all(),
    env.DB.prepare("SELECT consent_type,status,recorded_by,updated_at FROM patient_consents WHERE patient_user_id=? ORDER BY consent_type LIMIT ? OFFSET ?").bind(patient.id,limit,offset).all(),
    env.DB.prepare("SELECT id,appointment_id,reminder_type,status,attempts,updated_at,sent_at FROM appointment_reminder_log WHERE appointment_id IN (SELECT id FROM appointments WHERE user_id=?) ORDER BY updated_at DESC LIMIT ? OFFSET ?").bind(patient.id,limit,offset).all(),
    env.DB.prepare("SELECT id,notification_type,related_id,status,sent_by,created_at FROM patient_notifications WHERE patient_user_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?").bind(patient.id,limit,offset).all()
   ]);
   if(rows.results.length&&!env.PATIENT_RECORDS_KEY)return json({error:"Clinical record encryption key is not configured."},503);
   const records=[];
   for(const row of rows.results){
    try{records.push({id:row.id,record_date:row.record_date,record_type:row.record_type,created_at:row.created_at,...await decryptPatientRecord(row.iv,row.ciphertext,env.PATIENT_RECORDS_KEY)})}
    catch(e){console.error("Retained clinical record decrypt failed",row.id);return json({error:"A retained clinical record could not be decrypted. Check PATIENT_RECORDS_KEY."},500)}
   }
   return json({
    records,appointments:appointments.results||[],consents:consents.results||[],appointment_reminders:reminders.results||[],notifications:notifications.results||[],
    pagination:{
     records:{total:Number(recordCount?.n||0),offset,limit,has_more:offset+records.length<Number(recordCount?.n||0)},
     appointments:{total:Number(appointmentCount?.n||0),offset,limit,has_more:offset+(appointments.results||[]).length<Number(appointmentCount?.n||0)},
     consents:{total:Number(consentCount?.n||0),offset,limit,has_more:offset+(consents.results||[]).length<Number(consentCount?.n||0)},
     appointment_reminders:{total:Number(reminderCount?.n||0),offset,limit,has_more:offset+(reminders.results||[]).length<Number(reminderCount?.n||0)},
     notifications:{total:Number(notificationCount?.n||0),offset,limit,has_more:offset+(notifications.results||[]).length<Number(notificationCount?.n||0)}
    },
    access_notice:"Restricted retained clinical, appointment, consent and communication metadata access was logged before records were read. Contact fields, error text and provider message IDs are excluded."
   });
  }
    if(path==="/api/admin/retained-financial-records"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   const targetId=String(url.searchParams.get("user_id")||"").trim();
   const reason=String(url.searchParams.get("reason")||"").trim();
   const offset=Math.max(0,Math.min(100000,Math.floor(Number(url.searchParams.get("offset")||0)||0))),limit=50;
   const paymentOffset=Math.max(0,Math.min(100000,Math.floor(Number(url.searchParams.get("payment_offset")||0)||0))),paymentLimit=100;
   if(!targetId||targetId.length>128||reason.length<20||reason.length>500)return json({error:"Provide a patient user ID and a specific access reason of 20–500 characters."},400);
   await ensureAccountStatus(env.DB);await ensureBilling(env.DB);await ensurePhase7(env.DB);await ensureLoyalty(env.DB);
   const patient=await env.DB.prepare("SELECT id,account_status FROM users WHERE id=? AND role='customer'").bind(targetId).first();
   if(!patient)return json({error:"Patient account not found."},404);
   if(patient.account_status!=="closed")return json({error:"This controlled route is only for retained financial records of closed accounts."},409);
   await logPatientAudit(env.DB,user.id,"retained_financial_records_access",patient.id,"reason="+reason+";offset="+offset+";limit="+limit+";payment_offset="+paymentOffset);
   const [count,invoices,loyaltyCount,loyaltyRows,membership]=await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM billing_invoices WHERE patient_user_id=?").bind(patient.id).first(),
    env.DB.prepare("SELECT id,items_json,subtotal,discount_amount,tax_amount,total_amount,paid_amount,payment_status,created_at,updated_at FROM billing_invoices WHERE patient_user_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?").bind(patient.id,limit,offset).all(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM loyalty_transactions WHERE customer_user_id=?").bind(patient.id).first(),
    env.DB.prepare("SELECT id,points,transaction_type,reference_type,reference_id,created_at FROM loyalty_transactions WHERE customer_user_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?").bind(patient.id,limit,offset).all(),
    env.DB.prepare("SELECT status,enrolled_at,updated_at FROM loyalty_memberships WHERE customer_user_id=?").bind(patient.id).first()
   ]);
   const records=[];
   for(const invoice of invoices.results||[]){
    const [paymentCount,payments]=await Promise.all([
     env.DB.prepare("SELECT COUNT(*) AS n FROM billing_payments WHERE invoice_id=?").bind(invoice.id).first(),
     env.DB.prepare("SELECT id,amount,payment_method,substr(reference,-4) AS reference_last4,received_by,created_at FROM billing_payments WHERE invoice_id=? ORDER BY created_at ASC LIMIT ? OFFSET ?").bind(invoice.id,paymentLimit,paymentOffset).all()
    ]);
    let items=[];try{const parsed=JSON.parse(invoice.items_json||"[]");if(Array.isArray(parsed))items=parsed.filter(x=>x&&typeof x.name==="string").map(x=>({name:x.name.slice(0,120),quantity:Number.isInteger(x.quantity)?x.quantity:null,unit_price:Number.isInteger(x.unit_price)?x.unit_price:null,line_total:Number.isInteger(x.line_total)?x.line_total:null}));}catch{}
    records.push({...invoice,items,items_json:undefined,payments:payments.results||[],payments_pagination:{total:Number(paymentCount?.n||0),offset:paymentOffset,limit:paymentLimit,has_more:paymentOffset+(payments.results||[]).length<Number(paymentCount?.n||0)}});
   }
   return json({invoices:records,loyalty:{membership:membership||null,transactions:loyaltyRows.results||[],pagination:{total:Number(loyaltyCount?.n||0),offset,limit,has_more:offset+(loyaltyRows.results||[]).length<Number(loyaltyCount?.n||0)}},pagination:{total:Number(count?.n||0),offset,limit,has_more:offset+records.length<Number(count?.n||0)},access_notice:"Restricted retained-financial and loyalty-record access was logged before records were read. Customer contact details, descriptions, invoice notes and full payment references are excluded."});
  }
    if(path==="/api/admin/retained-orders"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   const targetId=String(url.searchParams.get("user_id")||"").trim();
   const reason=String(url.searchParams.get("reason")||"").trim();
   const offset=Math.max(0,Math.min(100000,Math.floor(Number(url.searchParams.get("offset")||0)||0))),limit=50;
   if(!targetId||targetId.length>128||reason.length<20||reason.length>500)return json({error:"Provide a patient user ID and a specific access reason of 20–500 characters."},400);
   await ensureAccountStatus(env.DB);await ensurePhase7(env.DB);
   const patient=await env.DB.prepare("SELECT id,account_status FROM users WHERE id=? AND role='customer'").bind(targetId).first();
   if(!patient)return json({error:"Patient account not found."},404);
   if(patient.account_status!=="closed")return json({error:"This controlled route is only for retained orders of closed accounts."},409);
   await logPatientAudit(env.DB,user.id,"retained_orders_access",patient.id,"reason="+reason+";offset="+offset+";limit="+limit);
   const [count,rows]=await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE user_id=?").bind(patient.id).first(),
    env.DB.prepare("SELECT id,items_json,total_amount,status,created_at FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?").bind(patient.id,limit,offset).all()
   ]);
   const orders=(rows.results||[]).map(row=>{
    let items=[];try{const parsed=JSON.parse(row.items_json||"[]");if(Array.isArray(parsed))items=parsed.filter(x=>x&&Number.isInteger(x.id)&&typeof x.name==="string").map(x=>({id:x.id,name:x.name.slice(0,120),price:Number.isInteger(x.price)?x.price:null,category:typeof x.category==="string"?x.category.slice(0,80):null,shape:typeof x.shape==="string"?x.shape.slice(0,80):null,material:typeof x.material==="string"?x.material.slice(0,80):null}));}catch{}
    return {id:row.id,items,total_amount:row.total_amount,status:row.status,created_at:row.created_at};
   });
   return json({orders,pagination:{total:Number(count?.n||0),offset,limit,has_more:offset+orders.length<Number(count?.n||0)},access_notice:"Restricted retained-order access was logged before records were read. Order-note payloads and payment references are excluded."});
  }
  if(path==="/api/admin/retained-support-chats"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   const targetId=String(url.searchParams.get("user_id")||"").trim();
   const reason=String(url.searchParams.get("reason")||"").trim();
   const offset=Math.max(0,Math.min(100000,Math.floor(Number(url.searchParams.get("offset")||0)||0))),limit=50;
   const messageOffset=Math.max(0,Math.min(100000,Math.floor(Number(url.searchParams.get("message_offset")||0)||0))),messageLimit=100;
   if(!targetId||targetId.length>128||reason.length<20||reason.length>500)return json({error:"Provide a patient user ID and a specific access reason of 20–500 characters."},400);
   await ensureAccountStatus(env.DB);await ensureSupportTables(env.DB);await ensurePhase7(env.DB);
   const patient=await env.DB.prepare("SELECT id,account_status FROM users WHERE id=? AND role='customer'").bind(targetId).first();
   if(!patient)return json({error:"Patient account not found."},404);
   if(patient.account_status!=="closed")return json({error:"This controlled route is only for retained support conversations of closed accounts."},409);
   await logPatientAudit(env.DB,user.id,"retained_support_chats_access",patient.id,"reason="+reason+";offset="+offset+";limit="+limit+";message_offset="+messageOffset);
   const [count,rows]=await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM support_chats WHERE customer_user_id=?").bind(patient.id).first(),
    env.DB.prepare("SELECT id,status,created_at,updated_at FROM support_chats WHERE customer_user_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?").bind(patient.id,limit,offset).all()
   ]);
   const chats=[];
   for(const row of rows.results||[]){
    const [messageCount,messages]=await Promise.all([
     env.DB.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE chat_id=?").bind(row.id).first(),
     env.DB.prepare("SELECT id,sender_type,message,created_at FROM support_messages WHERE chat_id=? ORDER BY created_at,id LIMIT ? OFFSET ?").bind(row.id,messageLimit,messageOffset).all()
    ]);
    chats.push({...row,messages:messages.results||[],messages_pagination:{total:Number(messageCount?.n||0),offset:messageOffset,limit:messageLimit,has_more:messageOffset+(messages.results||[]).length<Number(messageCount?.n||0)}});
   }
   return json({chats,pagination:{total:Number(count?.n||0),offset,limit,has_more:offset+chats.length<Number(count?.n||0)},access_notice:"Restricted retained-support conversation access was logged before messages were read. Messages may contain personal information; use only for the documented legal or regulatory purpose."});
  }
  if(path==="/api/admin/patient-timeline"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensurePhase7(env.DB);await ensurePatientRecords(env.DB);
   const email=(url.searchParams.get("email")||"").trim().toLowerCase();
   if(!validEmail(email))return json({error:"Enter a valid registered patient email."},400);
   await ensureAccountStatus(env.DB);
   const patient=await env.DB.prepare("SELECT id,name,email,phone,created_at,account_status FROM users WHERE email=? AND role='customer'").bind(email).first();
   if(!patient)return json({error:"Patient account not found."},404);
   if(patient.account_status==="closed")return json({error:"Retained records for this closed account are unavailable through routine access."},403);
   const [ap,ord,rec,cons]=await Promise.all([
    env.DB.prepare("SELECT id,service,preferred_date,preferred_time,status,notes,created_at FROM appointments WHERE user_id=? ORDER BY created_at DESC LIMIT 100").bind(patient.id).all(),
    env.DB.prepare("SELECT id,items_json,total_amount,status,created_at FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 100").bind(patient.id).all(),
    env.DB.prepare("SELECT id,record_date,record_type,iv,ciphertext,created_at FROM patient_records WHERE patient_user_id=? ORDER BY record_date DESC,created_at DESC LIMIT 100").bind(patient.id).all(),
    env.DB.prepare("SELECT consent_type,status,notes,updated_at FROM patient_consents WHERE patient_user_id=? ORDER BY consent_type").bind(patient.id).all()
   ]);
   if(rec.results.length&&!env.PATIENT_RECORDS_KEY)return json({error:"Clinical record encryption key is not configured."},503);
   const records=[];for(const row of rec.results){try{records.push({id:row.id,record_date:row.record_date,record_type:row.record_type,created_at:row.created_at,...await decryptPatientRecord(row.iv,row.ciphertext,env.PATIENT_RECORDS_KEY)})}catch(e){return json({error:"A clinical record could not be decrypted. Check PATIENT_RECORDS_KEY."},500)}}
   await logPatientAudit(env.DB,user.id,"patient_timeline_view",patient.id,"records="+records.length+";appointments="+ap.results.length);
   return json({patient,appointments:ap.results,orders:ord.results,records,consents:cons.results});
  }
  if(path==="/api/admin/patient-consent"&&(method==="GET"||method==="POST")){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensurePhase7(env.DB);
   if(method==="POST"){
    const x=await body(request),email=String(x?.email||"").trim().toLowerCase(),type=String(x?.consent_type||"").trim(),status=x?.status;
    if(!validEmail(email)||!["clinical_records","appointment_communications","data_processing","whatsapp_notifications"].includes(type)||!["granted","declined","revoked"].includes(status)||typeof (x.notes||"")!=="string"||(x.notes||"").length>500)return json({error:"Check patient email, consent type, status and notes."},400);
    const patient=await env.DB.prepare("SELECT id,account_status FROM users WHERE email=? AND role='customer'").bind(email).first();if(!patient)return json({error:"Patient account not found."},404);if(patient.account_status==="closed")return json({error:"Consent records for this closed account are unavailable through routine access."},403);
    await env.DB.prepare("INSERT INTO patient_consents(patient_user_id,consent_type,status,notes,recorded_by,updated_at) VALUES(?,?,?,?,?,datetime('now')) ON CONFLICT(patient_user_id,consent_type) DO UPDATE SET status=excluded.status,notes=excluded.notes,recorded_by=excluded.recorded_by,updated_at=datetime('now')").bind(patient.id,type,status,(x.notes||"").trim(),user.id).run();
    await logPatientAudit(env.DB,user.id,"patient_consent_"+status,patient.id,type);
    return json({ok:true,message:"Consent status recorded."});
   }
   const email=(url.searchParams.get("email")||"").trim().toLowerCase();if(!validEmail(email))return json({error:"Enter a valid patient email."},400);
   const patient=await env.DB.prepare("SELECT id,account_status FROM users WHERE email=? AND role='customer'").bind(email).first();if(!patient)return json({error:"Patient account not found."},404);if(patient.account_status==="closed")return json({error:"Consent records for this closed account are unavailable through routine access."},403);
   const rows=await env.DB.prepare("SELECT consent_type,status,notes,updated_at FROM patient_consents WHERE patient_user_id=? ORDER BY consent_type").bind(patient.id).all();
   await logPatientAudit(env.DB,user.id,"patient_consent_view",patient.id,"");
   return json({consents:rows.results});
  }
  if(path==="/api/admin/follow-ups"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureAccountStatus(env.DB);await ensurePatientRecords(env.DB);await ensurePhase7(env.DB);
   if(!env.PATIENT_RECORDS_KEY)return json({error:"Clinical record encryption key is not configured."},503);
   const rows=await env.DB.prepare("SELECT pr.id,pr.patient_user_id,pr.record_date,pr.record_type,pr.iv,pr.ciphertext,u.name,u.email,u.phone FROM patient_records pr JOIN users u ON u.id=pr.patient_user_id WHERE COALESCE(u.account_status,'active')='active' ORDER BY pr.record_date DESC LIMIT 500").all();
   const today=new Date().toISOString().slice(0,10),items=[];
   for(const row of rows.results){try{const data=await decryptPatientRecord(row.iv,row.ciphertext,env.PATIENT_RECORDS_KEY);if(data.follow_up_date)items.push({record_id:row.id,patient_user_id:row.patient_user_id,name:row.name,email:row.email,phone:row.phone,record_date:row.record_date,follow_up_date:data.follow_up_date,recommendation:data.follow_up_recommendation||"",status:data.follow_up_date<today?"overdue":data.follow_up_date===today?"due_today":"upcoming"});}catch(e){console.error("Follow-up decrypt failed",row.id);}}
   items.sort((a,b)=>a.follow_up_date.localeCompare(b.follow_up_date));
   await logPatientAudit(env.DB,user.id,"follow_up_list_view",null,"items="+items.length);
   return json({follow_ups:items,today});
  }
  if(path==="/api/admin/audit-logs"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensurePhase7(env.DB);
   await ensureAccountStatus(env.DB);
   const rows=await env.DB.prepare("SELECT l.id,l.action,l.details,l.created_at,a.name AS actor_name,a.email AS actor_email,p.name AS patient_name,p.email AS patient_email FROM patient_audit_logs l LEFT JOIN users a ON a.id=l.actor_user_id LEFT JOIN users p ON p.id=l.target_user_id WHERE (l.target_user_id IS NULL OR COALESCE(p.account_status,'active')='active') AND COALESCE(a.account_status,'active')='active' ORDER BY l.created_at DESC LIMIT 200").all();
   return json({logs:rows.results});
  }
  if(path==="/api/admin/retained-audit-logs"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   const targetId=String(url.searchParams.get("user_id")||"").trim();
   const reason=String(url.searchParams.get("reason")||"").trim();
   const offset=Math.max(0,Math.min(100000,Math.floor(Number(url.searchParams.get("offset")||0)||0))),limit=100;
   if(!targetId||targetId.length>128||reason.length<20||reason.length>500)return json({error:"Provide a patient user ID and a specific access reason of 20–500 characters."},400);
   await ensureAccountStatus(env.DB);await ensurePhase7(env.DB);
   const patient=await env.DB.prepare("SELECT id,account_status FROM users WHERE id=? AND role='customer'").bind(targetId).first();
   if(!patient)return json({error:"Patient account not found."},404);
   if(patient.account_status!=="closed")return json({error:"This controlled route is only for audit logs associated with closed accounts."},409);
   await logPatientAudit(env.DB,user.id,"retained_audit_logs_access",patient.id,"reason="+reason+";offset="+offset+";limit="+limit);
   const [count,rows]=await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM patient_audit_logs WHERE target_user_id=? OR actor_user_id=?").bind(patient.id,patient.id).first(),
    env.DB.prepare("SELECT l.id,l.action,l.details,l.created_at,a.name AS actor_name FROM patient_audit_logs l LEFT JOIN users a ON a.id=l.actor_user_id WHERE l.target_user_id=? OR l.actor_user_id=? ORDER BY l.created_at DESC LIMIT ? OFFSET ?").bind(patient.id,patient.id,limit,offset).all()
   ]);
   return json({logs:rows.results||[],pagination:{total:Number(count?.n||0),offset,limit,has_more:offset+(rows.results||[]).length<Number(count?.n||0)},access_notice:"Restricted audit-log access was logged before records were read. Patient contact fields are not returned."});
  }
  if(path==="/api/admin/notifications"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensurePhase8(env.DB);
   const rows=await env.DB.prepare("SELECT n.id,n.notification_type,n.recipient_phone,n.related_id,n.provider_message_id,n.status,n.error,n.created_at,u.name AS patient_name,u.email AS patient_email FROM patient_notifications n LEFT JOIN users u ON u.id=n.patient_user_id WHERE COALESCE(u.account_status,'active')='active' ORDER BY n.created_at DESC LIMIT 100").all();
   return json({notifications:rows.results});
  }
  if(path==="/api/admin/notifications/send"&&method==="POST"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensurePhase7(env.DB);await ensurePhase8(env.DB);
   const x=await body(request),email=String(x?.email||"").trim().toLowerCase(),type=x?.notification_type;
   if(!validEmail(email)||!["appointment_confirmation","follow_up_reminder"].includes(type))return json({error:"Enter a registered patient email and a supported notification type."},400);
   await ensureAccountStatus(env.DB);
   const patient=await env.DB.prepare("SELECT id,name,phone,account_status FROM users WHERE email=? AND role='customer'").bind(email).first();
   if(!patient)return json({error:"Patient account not found."},404);
   if(patient.account_status==="closed")return json({error:"Notifications are disabled for this closed account."},403);
   const consent=await env.DB.prepare("SELECT status FROM patient_consents WHERE patient_user_id=? AND consent_type='whatsapp_notifications'").bind(patient.id).first();
   if(!consent||consent.status!=="granted")return json({error:"WhatsApp notification consent is not recorded as granted. Obtain and record the patient's permission first."},403);
   let appointmentPhone=null,template="",parameters=[],relatedId=null;
   if(type==="appointment_confirmation"){
    const appointmentId=String(x.appointment_id||"").trim();if(!appointmentId)return json({error:"Select an appointment ID."},400);
    const ap=await env.DB.prepare("SELECT id,service,preferred_date,preferred_time,status,patient_phone,patient_name FROM appointments WHERE id=? AND user_id=?").bind(appointmentId,patient.id).first();
    if(!ap)return json({error:"Appointment not found for this patient."},404);
    if(ap.status!=="confirmed")return json({error:"Confirm the appointment in the admin dashboard before sending its confirmation."},409);
    const prior=await env.DB.prepare("SELECT id FROM patient_notifications WHERE related_id=? AND notification_type='appointment_confirmation' AND status='sent' LIMIT 1").bind(ap.id).first();
    if(prior)return json({error:"An appointment confirmation has already been sent for this booking."},409);
    appointmentPhone=ap.patient_phone;
    template=env.WHATSAPP_APPOINTMENT_TEMPLATE||"lumivision_appointment_confirmation";
    parameters=[ap.patient_name||patient.name,ap.service,ap.preferred_date,ap.preferred_time||"As discussed"].map(text=>({type:"text",text:String(text).slice(0,200)}));relatedId=ap.id;
   }else{
    const followDate=String(x.follow_up_date||"");if(!/^\d{4}-\d{2}-\d{2}$/.test(followDate))return json({error:"Enter a valid follow-up date."},400);
    await ensurePatientRecords(env.DB);if(!env.PATIENT_RECORDS_KEY)return json({error:"Clinical record encryption key is not configured."},503);
    const records=await env.DB.prepare("SELECT id,iv,ciphertext FROM patient_records WHERE patient_user_id=? ORDER BY record_date DESC,created_at DESC LIMIT 100").bind(patient.id).all();
    let matched=null;for(const row of records.results){try{const data=await decryptPatientRecord(row.iv,row.ciphertext,env.PATIENT_RECORDS_KEY);if(data.follow_up_date===followDate){matched=row;break;}}catch(e){return json({error:"A clinical record could not be decrypted. Check PATIENT_RECORDS_KEY."},500)}}
    if(!matched)return json({error:"No clinical record has this follow-up date. Add the follow-up in the patient's record first."},404);
    template=env.WHATSAPP_FOLLOWUP_TEMPLATE||"lumivision_follow_up_reminder";
    parameters=[patient.name,followDate].map(text=>({type:"text",text:String(text).slice(0,200)}));relatedId=matched.id;
   }
   const to=whatsappPhone(appointmentPhone||patient.phone);
   if(!to)return json({error:"The patient or appointment must have a valid Indian mobile number with 10 digits or +91 country code."},400);
   const phoneId=env.WHATSAPP_PHONE_NUMBER_ID,token=env.WHATSAPP_ACCESS_TOKEN;
   if(!phoneId||!token)return json({error:"WhatsApp is not configured. Add WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN in Cloudflare secrets/variables."},503);
   const version=String(env.WHATSAPP_GRAPH_VERSION||"v26.0").replace(/[^a-zA-Z0-9.]/g,"");
   const payload={messaging_product:"whatsapp",to,type:"template",template:{name:template,language:{code:"en"},components:[{type:"body",parameters:parameters.map(p=>({type:"text",text:p.text}))}]}};
   let response,data;try{response=await fetch("https://graph.facebook.com/"+version+"/"+encodeURIComponent(phoneId)+"/messages",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(payload)});data=await response.json()}catch(e){data={error:{message:"WhatsApp provider request failed."}};response={ok:false,status:0};}
   const status=response.ok?"sent":"failed",providerId=data.messages?.[0]?.id||null,error=response.ok?null:String(data.error?.message||"WhatsApp rejected the message.").slice(0,300),notificationId=id();
   await env.DB.prepare("INSERT INTO patient_notifications(id,patient_user_id,notification_type,recipient_phone,related_id,provider_message_id,status,error,sent_by) VALUES(?,?,?,?,?,?,?,?,?)").bind(notificationId,patient.id,type,"+"+to,relatedId,providerId,status,error,user.id).run();
   await logPatientAudit(env.DB,user.id,"whatsapp_"+type+"_"+status,patient.id,"notification_id="+notificationId);
   if(!response.ok)return json({error:"WhatsApp did not accept the message: "+error,notification_id:notificationId},502);
   return json({ok:true,status,notification_id:notificationId,provider_message_id:providerId,message:"WhatsApp message accepted by Meta. Delivery status may update separately."},200);
  }
  if(path==="/api/admin/phase7-summary"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensurePhase7(env.DB);await ensurePatientRecords(env.DB);await ensureAccountStatus(env.DB);
   const [patients,records,appointments,orders,openAppts,openOrders]=await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role='customer' AND COALESCE(account_status,'active')='active'").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM patient_records pr JOIN users u ON u.id=pr.patient_user_id WHERE COALESCE(u.account_status,'active')='active'").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM appointments a JOIN users u ON u.id=a.user_id WHERE COALESCE(u.account_status,'active')='active'").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM orders o JOIN users u ON u.id=o.user_id WHERE COALESCE(u.account_status,'active')='active'").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM appointments a JOIN users u ON u.id=a.user_id WHERE COALESCE(u.account_status,'active')='active' AND a.status NOT IN ('completed','cancelled')").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM orders o JOIN users u ON u.id=o.user_id WHERE COALESCE(u.account_status,'active')='active' AND o.status NOT IN ('fulfilled','delivered','cancelled')").first()
   ]);
   return json({patients:patients.n,clinical_records:records.n,appointments:appointments.n,orders:orders.n,open_appointments:openAppts.n,open_orders:openOrders.n});
  }

  if(path==="/api/me"&&method==="GET")return json({user});
  if(path==="/api/admin/product-image"&&method==="POST"){
   if(user.role!=="admin")return json({error:"Administrator access required."},403);
   if(!env.PRODUCT_IMAGES)return json({error:"Connect a Cloudflare R2 bucket using the PRODUCT_IMAGES binding first."},503);
   const form=await request.formData(),file=form.get("file"),productId=Number(form.get("product_id"));
   if(!file||typeof file.arrayBuffer!=="function"||!Number.isInteger(productId)||productId<1)return json({error:"Choose a product and an image."},400);
   if(file.size<1||file.size>5*1024*1024)return json({error:"Image must be 5 MB or smaller."},400);
   const types={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"};
   if(!types[file.type])return json({error:"Use JPG, PNG or WebP image files."},400);
   await ensureProducts(env.DB);const product=await env.DB.prepare("SELECT id FROM products WHERE id=?").bind(productId).first();if(!product)return json({error:"Product not found."},404);
   const key="products/"+productId+"/"+id()+"."+types[file.type];
   await env.PRODUCT_IMAGES.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:file.type}});
   await env.DB.prepare("UPDATE products SET image_key=?,updated_at=datetime('now') WHERE id=?").bind(key,productId).run();
   return json({ok:true,image_url:"/api/product-image?key="+encodeURIComponent(key)});
  }
  if(path==="/api/admin/inventory"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureProducts(env.DB);await ensureInventory(env.DB);
   const [suppliers,movements,products]=await Promise.all([
    env.DB.prepare("SELECT id,name,contact_name,phone,email,notes,active,created_at FROM optical_suppliers ORDER BY active DESC,name").all(),
    env.DB.prepare("SELECT m.*,p.name AS product_name,s.name AS supplier_name,u.name AS staff_name FROM inventory_movements m JOIN products p ON p.id=m.product_id LEFT JOIN optical_suppliers s ON s.id=m.supplier_id LEFT JOIN users u ON u.id=m.created_by ORDER BY m.created_at DESC LIMIT 150").all(),
    env.DB.prepare("SELECT id,name,category,stock,price,active FROM products ORDER BY name").all()
   ]);
   return json({suppliers:suppliers.results||[],movements:movements.results||[],products:products.results||[]});
  }
  if(path==="/api/admin/inventory/supplier"&&method==="POST"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureInventory(env.DB);const x=await body(request);
   if(!x||typeof x.name!=="string"||x.name.trim().length<2||x.name.length>120||typeof (x.contact_name||"")!=="string"||(x.contact_name||"").length>100||typeof (x.phone||"")!=="string"||(x.phone||"").length>30||typeof (x.email||"")!=="string"||(x.email||"").length>160||typeof (x.notes||"")!=="string"||(x.notes||"").length>500)return json({error:"Enter valid supplier details."},400);
   const r=await env.DB.prepare("INSERT INTO optical_suppliers(name,contact_name,phone,email,notes) VALUES(?,?,?,?,?)").bind(x.name.trim(),(x.contact_name||"").trim(),(x.phone||"").trim(),(x.email||"").trim(),(x.notes||"").trim()).run();
   return json({ok:true,supplier_id:r.meta.last_row_id},201);
  }
  if(path==="/api/admin/inventory/movement"&&method==="POST"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureProducts(env.DB);await ensureInventory(env.DB);const x=await body(request);
   const types=["purchase","adjustment","sale","return"],change=Number(x?.quantity_change),cost=Number(x?.unit_cost||0),pid=Number(x?.product_id),sid=x?.supplier_id?Number(x.supplier_id):null;
   if(!x||!Number.isInteger(pid)||pid<1||!types.includes(x.movement_type)||!Number.isInteger(change)||change===0||Math.abs(change)>100000||!Number.isInteger(cost)||cost<0||cost>1000000||typeof (x.reference||"")!=="string"||(x.reference||"").length>100||typeof (x.reason||"")!=="string"||(x.reason||"").trim().length<2||(x.reason||"").length>240)return json({error:"Enter a product, movement type, non-zero quantity change and reason."},400);
   if((x.movement_type==="purchase"||x.movement_type==="return")&&change<1||x.movement_type==="sale"&&change>-1)return json({error:"Purchase and return quantities must be positive; sale quantities must be negative."},400);
   const product=await env.DB.prepare("SELECT id,stock FROM products WHERE id=?").bind(pid).first();if(!product)return json({error:"Product not found."},404);
   if(sid){const supplier=await env.DB.prepare("SELECT id FROM optical_suppliers WHERE id=? AND active=1").bind(sid).first();if(!supplier)return json({error:"Supplier not found."},404)}
   const result=await env.DB.batch([
    env.DB.prepare("UPDATE products SET stock=stock+?,updated_at=datetime('now') WHERE id=? AND stock+?>=0").bind(change,pid,change),
    env.DB.prepare("INSERT INTO inventory_movements(id,product_id,supplier_id,movement_type,quantity_change,unit_cost,reference,reason,created_by) SELECT ?,?,?,?,?,?,?,?,? WHERE changes()=1").bind(id(),pid,sid,x.movement_type,change,cost,(x.reference||"").trim(),x.reason.trim(),user.id)
   ]);
   if(!result[0]?.meta?.changes)return json({error:"Stock update rejected. Check available stock and try again."},409);
   if(!result[1]?.meta?.changes)return json({error:"Stock updated but movement log was not recorded. Contact support before further adjustments."},500);
   return json({ok:true,stock:Number(product.stock)+change});
  }
  if(path==="/api/admin/products"&&method==="GET"){
   if(user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureProducts(env.DB);
   const rows=await env.DB.prepare("SELECT id,name,category,shape,material,price,tag,style,stock,active,description,colour,eye_size,bridge_size,temple_length,image_key,lens_options_json FROM products ORDER BY active DESC,name").all();
   return json({products:rows.results.map(p=>({...p,image_url:p.image_key?"/api/product-image?key="+encodeURIComponent(p.image_key):null,lens_options:(()=>{try{return JSON.parse(p.lens_options_json||"[]")}catch{return []}})()}))});
  }
  if(path==="/api/admin/products"&&method==="POST"){
   if(user.role!=="admin")return json({error:"Administrator access required."},403);
   const x=await body(request);
   if(!x||typeof x.name!=="string"||x.name.trim().length<2||x.name.length>100||!["men","women","kids","sunglasses","accessories"].includes(x.category)||!["rectangle","round","square","cat-eye","aviator","other"].includes(x.shape)||typeof x.material!=="string"||x.material.length>120||!Number.isInteger(x.price)||x.price<0||x.price>1000000||!Number.isInteger(x.stock)||x.stock<0||x.stock>100000||typeof x.tag!=="string"||x.tag.length>40||!["rect","round","square","cat","aviator","kids"].includes(x.style)||typeof (x.description||"")!=="string"||(x.description||"").length>1200||typeof (x.colour||"")!=="string"||(x.colour||"").length>160||typeof (x.eye_size||"")!=="string"||typeof (x.bridge_size||"")!=="string"||typeof (x.temple_length||"")!=="string"||!Array.isArray(x.lens_options||[])||(x.lens_options||[]).length>12||(x.lens_options||[]).some(v=>typeof v!=="string"||v.length>80))return json({error:"Check product details, dimensions and lens options."},400);
   await ensureProducts(env.DB);
   const result=await env.DB.prepare("INSERT INTO products(name,category,shape,material,price,tag,style,stock,description,colour,eye_size,bridge_size,temple_length,lens_options_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(x.name.trim(),x.category,x.shape,x.material.trim(),x.price,x.tag.trim()||"New",x.style,x.stock,(x.description||"").trim(),(x.colour||"").trim(),(x.eye_size||"").trim(),(x.bridge_size||"").trim(),(x.temple_length||"").trim(),JSON.stringify(x.lens_options||[])).run();
   return json({ok:true,id:result.meta.last_row_id},201);
  }
  if(path==="/api/admin/products"&&method==="PATCH"){
   if(user.role!=="admin")return json({error:"Administrator access required."},403);
   const x=await body(request);
   if(!x||!Number.isInteger(Number(x.id))||Number(x.id)<1||typeof x.name!=="string"||x.name.trim().length<2||x.name.length>100||!["men","women","kids","sunglasses","accessories"].includes(x.category)||!["rectangle","round","square","cat-eye","aviator","other"].includes(x.shape)||typeof x.material!=="string"||x.material.length>120||!Number.isInteger(x.price)||x.price<0||x.price>1000000||!Number.isInteger(x.stock)||x.stock<0||x.stock>100000||typeof x.tag!=="string"||x.tag.length>40||!["rect","round","square","cat","aviator","kids"].includes(x.style)||![0,1].includes(Number(x.active))||typeof (x.description||"")!=="string"||(x.description||"").length>1200||typeof (x.colour||"")!=="string"||(x.colour||"").length>160||typeof (x.eye_size||"")!=="string"||typeof (x.bridge_size||"")!=="string"||typeof (x.temple_length||"")!=="string"||!Array.isArray(x.lens_options||[])||(x.lens_options||[]).length>12||(x.lens_options||[]).some(v=>typeof v!=="string"||v.length>80))return json({error:"Check all product details, dimensions and lens options."},400);
   await ensureProducts(env.DB);
   const result=await env.DB.prepare("UPDATE products SET name=?,category=?,shape=?,material=?,price=?,tag=?,style=?,stock=?,active=?,description=?,colour=?,eye_size=?,bridge_size=?,temple_length=?,lens_options_json=?,updated_at=datetime('now') WHERE id=?").bind(x.name.trim(),x.category,x.shape,x.material.trim(),x.price,x.tag.trim()||"New",x.style,x.stock,Number(x.active),(x.description||"").trim(),(x.colour||"").trim(),(x.eye_size||"").trim(),(x.bridge_size||"").trim(),(x.temple_length||"").trim(),JSON.stringify(x.lens_options||[]),Number(x.id)).run();
   if(!result.meta.changes)return json({error:"Product not found."},404);
   return json({ok:true});
  }
  if(path==="/api/admin/products"&&method==="DELETE"){
   if(user.role!=="admin")return json({error:"Administrator access required."},403);
   const x=await body(request);if(!x||!Number.isInteger(Number(x.id))||Number(x.id)<1)return json({error:"Invalid product."},400);
   await ensureProducts(env.DB);
   const result=await env.DB.prepare("UPDATE products SET active=0,updated_at=datetime('now') WHERE id=?").bind(Number(x.id)).run();
   if(!result.meta.changes)return json({error:"Product not found."},404);
   return json({ok:true});
  }

  if(!user)return json({error:"Please sign in to continue."},401);
  if(path==="/api/payments/create"&&method==="POST"){
   if(!env.RAZORPAY_KEY_ID||!env.RAZORPAY_KEY_SECRET)return json({error:"Razorpay is not configured on the server."},503);
   const x=await body(request);if(!x||typeof x.order_id!=="string")return json({error:"Order reference is required."},400);
   const row=await env.DB.prepare("SELECT id,total_amount,notes,user_id FROM orders WHERE id=? AND user_id=?").bind(x.order_id,user.id).first();
   if(!row)return json({error:"Order not found."},404);
   let details={};try{details=JSON.parse(row.notes||"{}")}catch{}
   if(details.payment_method!=="RAZORPAY")return json({error:"This order is not configured for Razorpay."},400);
   if(details.payment_status==="captured")return json({error:"This order is already paid."},409);
   if(!Number.isInteger(row.total_amount)||row.total_amount<1)return json({error:"Invalid order amount."},400);
   let gatewayOrderId=details.gateway_order_id;
   if(!gatewayOrderId){
    const authHeader="Basic "+btoa(env.RAZORPAY_KEY_ID+":"+env.RAZORPAY_KEY_SECRET);
    const response=await fetch("https://api.razorpay.com/v1/orders",{method:"POST",headers:{"authorization":authHeader,"content-type":"application/json"},body:JSON.stringify({amount:row.total_amount*100,currency:"INR",receipt:row.id,notes:{lumivision_order_id:row.id}})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.id){console.error("Razorpay order creation failed",data);return json({error:"Razorpay could not create the payment order. Please retry or choose COD."},502);}
    gatewayOrderId=data.id;details.gateway_order_id=gatewayOrderId;details.payment_status="gateway_order_created";
    await env.DB.prepare("UPDATE orders SET notes=? WHERE id=? AND user_id=?").bind(JSON.stringify(details),row.id,user.id).run();
   }
   return json({key_id:env.RAZORPAY_KEY_ID,razorpay_order_id:gatewayOrderId,amount:row.total_amount*100,currency:"INR",name:"LUMIVISION — Eye & Vision Care",description:"Order "+row.id,local_order_id:row.id,prefill:{name:details.customer_name||user.name,email:user.email,contact:details.customer_phone||user.phone||""}});
  }
  if(path==="/api/payments/verify"&&method==="POST"){
   if(!env.RAZORPAY_KEY_SECRET)return json({error:"Razorpay is not configured on the server."},503);
   const x=await body(request);if(!x||typeof x.order_id!=="string"||typeof x.razorpay_payment_id!=="string"||typeof x.razorpay_signature!=="string")return json({error:"Payment verification details are incomplete."},400);
   const row=await env.DB.prepare("SELECT id,total_amount,notes,user_id FROM orders WHERE id=? AND user_id=?").bind(x.order_id,user.id).first();
   if(!row)return json({error:"Order not found."},404);
   let details={};try{details=JSON.parse(row.notes||"{}")}catch{}
   if(!details.gateway_order_id)return json({error:"No Razorpay order is linked to this order."},400);
   const key=await crypto.subtle.importKey("raw",enc.encode(env.RAZORPAY_KEY_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
   const expected=hex(await crypto.subtle.sign("HMAC",key,enc.encode(details.gateway_order_id+"|"+x.razorpay_payment_id)));
   const supplied=x.razorpay_signature;
   if(expected.length!==supplied.length||![...expected].every((c,i)=>c===supplied[i]))return json({error:"Payment signature verification failed."},400);
   const authHeader="Basic "+btoa(env.RAZORPAY_KEY_ID+":"+env.RAZORPAY_KEY_SECRET);
   const response=await fetch("https://api.razorpay.com/v1/payments/"+encodeURIComponent(x.razorpay_payment_id),{headers:{authorization:authHeader}});
   const payment=await response.json().catch(()=>({}));
   if(!response.ok||payment.order_id!==details.gateway_order_id||payment.amount!==row.total_amount*100||payment.currency!=="INR"||payment.status!=="captured")return json({error:"Payment is not yet captured. Please wait and refresh your order status; do not pay again immediately."},409);
   details.payment_status="captured";details.razorpay_payment_id=x.razorpay_payment_id;details.razorpay_verified_at=new Date().toISOString();
   await env.DB.prepare("UPDATE orders SET notes=? WHERE id=? AND user_id=?").bind(JSON.stringify(details),row.id,user.id).run();
   return json({ok:true,payment_status:"captured",order_id:row.id});
  }
  if(path==="/api/change-password"&&method==="POST"){
   const x=await body(request);if(!x||typeof x.current_password!=="string"||typeof x.new_password!=="string"||x.new_password.length<10||x.new_password.length>128)return json({error:"Enter your current password and a new password of at least 10 characters."},400);
   const u=await env.DB.prepare("SELECT password_hash,password_salt FROM users WHERE id=?").bind(user.id).first();
   const candidate=await passwordHash(x.current_password,u.password_salt);
   if(candidate!==u.password_hash)return json({error:"Current password is incorrect."},401);
   const salt=id(),pass=await passwordHash(x.new_password,salt);
   await env.DB.prepare("UPDATE users SET password_hash=?,password_salt=? WHERE id=?").bind(pass,salt,user.id).run();
   await env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND token_hash<>?").bind(user.id,await hash(getCookie(request,"lv_session"))).run();
   return json({ok:true,message:"Password changed successfully."});
  }
  if(path==="/api/profile"&&method==="PATCH"){
   const x=await body(request);if(!x||typeof x.name!=="string"||x.name.trim().length<2||x.name.length>100||!(x.phone===null||typeof x.phone==="string")||(x.phone&&x.phone.length>30))return json({error:"Check your name and phone number."},400);
   await env.DB.prepare("UPDATE users SET name=?,phone=? WHERE id=?").bind(x.name.trim(),x.phone||null,user.id).run();return json({ok:true});
  }
  if(path==="/api/appointments"&&method==="GET"){
   if(!user)return json({error:"Please sign in to view appointments."},401);
   await ensureAppointmentDetails(env.DB);
   if(user.role==="admin")await ensureAccountStatus(env.DB);
   const rows=user.role==="admin"?await env.DB.prepare("SELECT a.*,COALESCE(a.patient_name,u.name) AS name,COALESCE(a.patient_email,u.email) AS email,COALESCE(a.patient_phone,u.phone) AS phone FROM appointments a JOIN users u ON u.id=a.user_id WHERE COALESCE(u.account_status,'active')='active' ORDER BY a.created_at DESC LIMIT 200").all():await env.DB.prepare("SELECT * FROM appointments WHERE user_id=? ORDER BY created_at DESC").bind(user.id).all();return json({appointments:rows.results});
  }
  if(path==="/api/appointments"&&method==="POST"){
   if(!user)return json({error:"Please sign in or create an account before requesting an appointment."},401);
   await ensureAppointmentDetails(env.DB);await ensureAppointmentSlotGuard(env.DB);
   const x=await body(request),date=String(x?.preferred_date||""),time=String(x?.preferred_time||"");
   const dateOk=validClinicDate(date)&&date>=clinicDateIST(),timeOk=clinicSlots().includes(time);
   const patientName=typeof x?.patient_name==="string"?x.patient_name.trim():"",patientPhone=typeof x?.patient_phone==="string"?x.patient_phone.trim():"",patientEmail=typeof x?.patient_email==="string"?x.patient_email.trim().toLowerCase():"",age=Number(x?.patient_age),gender=String(x?.patient_gender||"");
   if(!x||typeof x.service!=="string"||!x.service.trim()||x.service.length>120||!dateOk||!timeOk||patientName.length<2||patientName.length>100||!(patientPhone.length>=10&&patientPhone.length<=20&&[...patientPhone].every(ch=>"0123456789+()- ".includes(ch))&&[...patientPhone].filter(ch=>ch>="0"&&ch<="9").length>=10)||!validEmail(patientEmail)||!Number.isInteger(age)||age<0||age>120||!["Male","Female","Other","Prefer not to say"].includes(gender)||typeof (x.notes||"")!=="string"||(x.notes||"").length>1000||x.consent!==true)return json({error:"Complete the patient details, valid contact information, preferred date and time, and consent."},400);
   const blocked=await env.DB.prepare("SELECT id FROM appointment_slot_blocks WHERE slot_date=? AND slot_time=?").bind(date,time).first();
   if(blocked)return json({error:"This time slot is blocked by the clinic. Please choose another available time."},409);
   const duplicate=await env.DB.prepare("SELECT id FROM appointments WHERE preferred_date=? AND preferred_time=? AND status IN ('requested','confirmed') LIMIT 1").bind(date,time).first();
   if(duplicate)return json({error:"This time slot is already requested or confirmed. Please choose another available time."},409);
   const aid=id();try{await env.DB.prepare("INSERT INTO appointments(id,user_id,service,preferred_date,preferred_time,notes,patient_name,patient_phone,patient_email,patient_age,patient_gender) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(aid,user.id,x.service.trim(),date,time,x.notes||null,patientName,patientPhone,patientEmail,age,gender).run()}catch(e){return json({error:"This time slot was just taken. Please select another available time."},409)}
   const appointment={id:aid,user_id:user.id,patient_name:patientName,patient_phone:patientPhone,patient_email:patientEmail,service:x.service.trim(),preferred_date:date,preferred_time:time,status:"requested"};
   if(env.ADMIN_EMAIL&&env.RESEND_API_KEY&&env.RESEND_FROM_EMAIL)await sendAppointmentEmail(env,appointment,"new_request");
   return json({ok:true,id:aid,status:"requested"},201);
  }
  if(path==="/api/orders"&&method==="GET"){
   if(user.role==="admin")await ensureAccountStatus(env.DB);
   const rows=user.role==="admin"?await env.DB.prepare("SELECT o.*,u.name,u.email,u.phone FROM orders o JOIN users u ON u.id=o.user_id WHERE COALESCE(u.account_status,'active')='active' ORDER BY o.created_at DESC LIMIT 200").all():await env.DB.prepare("SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC").bind(user.id).all();return json({orders:rows.results});
  }
  if(path==="/api/orders"&&method==="POST"){
   const x=await body(request);if(!x||!Array.isArray(x.items)||x.items.length<1||x.items.length>30)return json({error:"Your bag is empty or too large."},400);
   await ensureProducts(env.DB);
   const ids=[...new Set(x.items.map(i=>Number(i.id)))];
   if(ids.some(i=>!Number.isInteger(i)||i<1))return json({error:"One or more products are not recognised."},400);
   const placeholders=ids.map(()=>"?").join(",");
   const rows=await env.DB.prepare("SELECT id,name,category,shape,material,price,tag,style,stock FROM products WHERE active=1 AND id IN ("+placeholders+")").bind(...ids).all();
   const catalogue=new Map(rows.results.map(p=>[p.id,p]));
   const counts=new Map();for(const item of x.items){const pid=Number(item.id);counts.set(pid,(counts.get(pid)||0)+1);}
   for(const [pid,count] of counts){const product=catalogue.get(pid);if(!product)return json({error:"A selected product is no longer available."},409);if(product.stock<count)return json({error:"Insufficient stock for "+product.name+". Please contact LUMIVISION."},409);}
   const items=x.items.map(i=>{const p=catalogue.get(Number(i.id));return {id:p.id,name:p.name,price:p.price,category:p.category,shape:p.shape,material:p.material}});
   const total=items.reduce((sum,p)=>sum+p.price,0),oid=id();
   let details={};try{details=JSON.parse(typeof x.notes==="string"?x.notes:"{}")}catch{}
   details.order_tracking="placed";details.inventory_deducted=false;
   await env.DB.prepare("INSERT INTO orders(id,user_id,items_json,total_amount,status,notes) VALUES(?,?,?,?,?,?)").bind(oid,user.id,JSON.stringify(items),total,"placed",JSON.stringify(details)).run();
   return json({ok:true,id:oid,total,status:"placed"},201);
  }

  if(path==="/api/orders/payment-reference"&&method==="PATCH"){
   const x=await body(request);if(!x||typeof x.id!=="string"||typeof x.reference!=="string"||x.reference.trim().length<6||x.reference.length>100)return json({error:"Enter a valid UPI transaction reference."},400);
   const row=await env.DB.prepare("SELECT id,notes FROM orders WHERE id=? AND user_id=?").bind(x.id,user.id).first();if(!row)return json({error:"Order not found."},404);
   let details={};try{details=JSON.parse(row.notes||"{}")}catch{}
   if(details.payment_method!=="UPI")return json({error:"This order is not a UPI order."},400);
   details.payment_reference=x.reference.trim();details.payment_status="reference_submitted";
   await env.DB.prepare("UPDATE orders SET notes=? WHERE id=? AND user_id=?").bind(JSON.stringify(details),x.id,user.id).run();return json({ok:true});
  }
  if(path==="/api/wishlist"&&method==="GET"){const rows=await env.DB.prepare("SELECT product_id FROM wishlist WHERE user_id=? ORDER BY created_at DESC").bind(user.id).all();return json({items:rows.results.map(r=>r.product_id)});}
  if(path==="/api/wishlist"&&method==="POST"){
   const x=await body(request);const pid=Number(x?.product_id);if(!Number.isInteger(pid)||pid<1)return json({error:"Unknown catalogue item."},400);await env.DB.prepare("INSERT OR IGNORE INTO wishlist(user_id,product_id) VALUES(?,?)").bind(user.id,pid).run();return json({ok:true});
  }
  if(path==="/api/wishlist"&&method==="DELETE"){
   const pid=Number(url.searchParams.get("product_id"));if(!Number.isInteger(pid))return json({error:"Invalid item."},400);await env.DB.prepare("DELETE FROM wishlist WHERE user_id=? AND product_id=?").bind(user.id,pid).run();return json({ok:true});
  }
  if(path==="/api/admin/appointment-health"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureAppointmentDetails(env.DB);await ensureAppointmentSlotGuard(env.DB);
   const [active,conflicts,blocks,index]=await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM appointments a JOIN users u ON u.id=a.user_id WHERE COALESCE(u.account_status,'active')='active' AND a.status IN ('requested','confirmed')").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM (SELECT a.preferred_date,a.preferred_time FROM appointments a JOIN users u ON u.id=a.user_id WHERE COALESCE(u.account_status,'active')='active' AND a.status IN ('requested','confirmed') AND a.preferred_date IS NOT NULL AND a.preferred_time IS NOT NULL GROUP BY a.preferred_date,a.preferred_time HAVING COUNT(*)>1)").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM appointment_slot_blocks WHERE slot_date>=?").bind(clinicDateIST()).first(),
    env.DB.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='appointments_active_slot_unique'").first()
   ]);
   let reminderWorkerStatus="not_configured";
   if(env.APPOINTMENT_REMINDER_WORKER_URL){try{const response=await fetch(env.APPOINTMENT_REMINDER_WORKER_URL);const data=await response.json();reminderWorkerStatus=response.ok&&data.database&&data.whatsapp_configured&&data.template_configured?"healthy":"needs_configuration"}catch{reminderWorkerStatus="unreachable"}}
   return json({database:"connected",active_appointments:Number(active?.n||0),active_slot_conflicts:Number(conflicts?.n||0),slot_guard_index:!!index,upcoming_blocked_slots:Number(blocks?.n||0),email_configured:!!(env.ADMIN_EMAIL&&env.RESEND_API_KEY&&env.RESEND_FROM_EMAIL),whatsapp_configured:!!(env.WHATSAPP_PHONE_NUMBER_ID&&env.WHATSAPP_ACCESS_TOKEN),whatsapp_template_configured:!!env.WHATSAPP_APPOINTMENT_TEMPLATE,reminder_worker_url_configured:!!env.APPOINTMENT_REMINDER_WORKER_URL,reminder_worker_status:reminderWorkerStatus,timezone:"Asia/Kolkata"});
  }
  if(path==="/api/admin/slot-blocks"&&method==="GET"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureAppointmentSlotGuard(env.DB);
   const date=String(url.searchParams.get("date")||"");
   if(date&&!validClinicDate(date))return json({error:"Invalid calendar date."},400);
   const rows=date?await env.DB.prepare("SELECT * FROM appointment_slot_blocks WHERE slot_date=? ORDER BY slot_time").bind(date).all():await env.DB.prepare("SELECT * FROM appointment_slot_blocks WHERE slot_date>=? ORDER BY slot_date,slot_time LIMIT 300").bind(clinicDateIST()).all();
   return json({blocks:rows.results});
  }
  if(path==="/api/admin/slot-block"&&method==="POST"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureAppointmentSlotGuard(env.DB);
   const x=await body(request),date=String(x?.date||""),time=String(x?.time||""),reason=String(x?.reason||"").trim();
   if(!validClinicDate(date)||date<clinicDateIST()||!clinicSlots().includes(time)||reason.length>160)return json({error:"Choose a valid future date, clinic time and a short reason."},400);
   const booked=await env.DB.prepare("SELECT id FROM appointments WHERE preferred_date=? AND preferred_time=? AND status IN ('requested','confirmed') LIMIT 1").bind(date,time).first();
   if(booked)return json({error:"This slot already has a request or confirmed appointment. Resolve it before blocking."},409);
   const blockId=id();try{await env.DB.prepare("INSERT INTO appointment_slot_blocks(id,slot_date,slot_time,reason,created_by) VALUES(?,?,?,?,?)").bind(blockId,date,time,reason||null,user.id).run()}catch(e){return json({error:"This slot is already blocked."},409)}
   await ensurePhase7(env.DB);await logPatientAudit(env.DB,user.id,"appointment_slot_blocked",null,"date="+date+"; time="+time+"; reason="+reason);
   return json({ok:true,id:blockId});
  }
  if(path==="/api/admin/slot-block"&&method==="DELETE"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   const idValue=String(url.searchParams.get("id")||"");if(!idValue)return json({error:"Select a blocked slot."},400);
   const block=await env.DB.prepare("SELECT slot_date,slot_time FROM appointment_slot_blocks WHERE id=?").bind(idValue).first();
   if(!block)return json({error:"Blocked slot not found."},404);
   await env.DB.prepare("DELETE FROM appointment_slot_blocks WHERE id=?").bind(idValue).run();
   await ensurePhase7(env.DB);await logPatientAudit(env.DB,user.id,"appointment_slot_unblocked",null,"date="+block.slot_date+"; time="+block.slot_time);
   return json({ok:true});
  }
  if(path==="/api/admin/appointment-status"&&method==="PATCH"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   const x=await body(request);if(!x?.id||!["requested","confirmed","completed","cancelled"].includes(x.status))return json({error:"Invalid status."},400);
   await ensureAppointmentDetails(env.DB);await ensureAppointmentSlotGuard(env.DB);
   await ensureAccountStatus(env.DB);const ap=await env.DB.prepare("SELECT a.*,u.email,u.phone FROM appointments a JOIN users u ON u.id=a.user_id WHERE a.id=? AND COALESCE(u.account_status,'active')='active'").bind(x.id).first();
   if(!ap)return json({error:"Appointment not found."},404);
   if(ap.status===x.status)return json({ok:true,no_change:true,email_notification:"not_needed",whatsapp_notification:"not_needed"});
   let result;
   if(x.status==="confirmed"){
    result=await env.DB.prepare("UPDATE appointments SET status='confirmed' WHERE id=? AND NOT EXISTS(SELECT 1 FROM appointments other WHERE other.id<>appointments.id AND other.preferred_date=appointments.preferred_date AND other.preferred_time=appointments.preferred_time AND other.status IN ('requested','confirmed'))").bind(x.id).run();
    if(!result.meta?.changes)return json({error:"This time slot has another active request or confirmation. Resolve the other request first."},409);
   }else result=await env.DB.prepare("UPDATE appointments SET status=? WHERE id=?").bind(x.status,x.id).run();
   await ensurePhase7(env.DB);await logPatientAudit(env.DB,user.id,"appointment_status_"+x.status,ap.user_id,"appointment_id="+x.id);
   const updated={...ap,status:x.status};
   let email={status:"skipped"},whatsapp={status:"skipped"};
   if(x.status==="confirmed"){email=await sendAppointmentEmail(env,updated,"confirmation");whatsapp=await sendAppointmentWhatsApp(env.DB,env,updated,user.id)}
   if(x.status==="cancelled")email=await sendAppointmentEmail(env,updated,"cancelled");
   return json({ok:true,email_notification:email.status,email_detail:email.reason||null,whatsapp_notification:whatsapp.status,whatsapp_detail:whatsapp.reason||whatsapp.error||null});
  }
  if(path==="/api/admin/appointment-email"&&method==="POST"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   const x=await body(request);if(!x?.id)return json({error:"Appointment ID is required."},400);
   await ensureAccountStatus(env.DB);const ap=await env.DB.prepare("SELECT a.*,u.email,u.phone FROM appointments a JOIN users u ON u.id=a.user_id WHERE a.id=? AND COALESCE(u.account_status,'active')='active'").bind(x.id).first();
   if(!ap)return json({error:"Appointment not found."},404);
   if(ap.status!=="confirmed")return json({error:"Only confirmed appointments can receive a confirmation email."},409);
   const email=await sendAppointmentEmail(env,ap,"confirmation");
   const recipient=ap.patient_email||ap.email||"";
   const masked=recipient.includes("@")?recipient.replace(/^(.{1,2}).*(@.*)$/,"$1•••$2"):"";
   return json({ok:email.status==="sent",email_notification:email.status,email_detail:email.reason||null,email_recipient:masked});
  }
  if(path==="/api/admin/appointment-reschedule"&&method==="PATCH"){
   if(!user||user.role!=="admin")return json({error:"Administrator access required."},403);
   await ensureAppointmentDetails(env.DB);await ensureAppointmentSlotGuard(env.DB);
   const x=await body(request),date=String(x?.preferred_date||""),time=String(x?.preferred_time||""),dateOk=validClinicDate(date)&&date>=clinicDateIST(),timeOk=clinicSlots().includes(time);
   if(!x?.id||!dateOk||!timeOk)return json({error:"Choose a valid future date and clinic time."},400);
   await ensureAccountStatus(env.DB);const ap=await env.DB.prepare("SELECT a.*,u.email,u.phone FROM appointments a JOIN users u ON u.id=a.user_id WHERE a.id=? AND COALESCE(u.account_status,'active')='active'").bind(x.id).first();
   if(!ap)return json({error:"Appointment not found."},404);
   if(["completed","cancelled"].includes(ap.status))return json({error:"Completed or cancelled appointments cannot be rescheduled."},409);
   if(ap.preferred_date===date&&ap.preferred_time===time)return json({ok:true,no_change:true,email_notification:"not_needed",whatsapp_notification:"not_needed"});
   const blocked=await env.DB.prepare("SELECT id FROM appointment_slot_blocks WHERE slot_date=? AND slot_time=?").bind(date,time).first();
   if(blocked)return json({error:"The clinic has blocked this slot. Choose another time."},409);
   const result=await env.DB.prepare("UPDATE appointments SET preferred_date=?,preferred_time=? WHERE id=? AND NOT EXISTS(SELECT 1 FROM appointments other WHERE other.id<>appointments.id AND other.preferred_date=? AND other.preferred_time=? AND other.status IN ('requested','confirmed'))").bind(date,time,x.id,date,time).run();
   if(!result.meta?.changes)return json({error:"This time slot is already requested or confirmed. Choose another time."},409);
   await ensurePhase7(env.DB);await logPatientAudit(env.DB,user.id,"appointment_rescheduled",ap.user_id,"appointment_id="+x.id+"; date="+date+"; time="+time);
   const updated={...ap,preferred_date:date,preferred_time:time};
   const email=ap.status==="confirmed"?await sendAppointmentEmail(env,updated,"rescheduled"):{status:"skipped"};
   const whatsapp=ap.status==="confirmed"?await sendAppointmentWhatsApp(env.DB,env,updated,user.id,"appointment_rescheduled"):{status:"skipped"};
   return json({ok:true,email_notification:email.status,whatsapp_notification:whatsapp.status});
  }
  if(path==="/api/admin/order-status"&&method==="PATCH"){
   if(user.role!=="admin")return json({error:"Administrator access required."},403);
   const x=await body(request),allowed=["placed","confirmed","processing","shipped","delivered","cancelled"];
   if(!x?.id||!allowed.includes(x.status))return json({error:"Choose a valid order tracking status."},400);
   await ensureAccountStatus(env.DB);const row=await env.DB.prepare("SELECT o.id,o.user_id,o.status,o.items_json,o.notes FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=? AND COALESCE(u.account_status,'active')='active'").bind(x.id).first();
   if(!row)return json({error:"Order not found."},404);
   const current=({enquiry:"placed",fulfilled:"delivered"}[row.status]||row.status||"placed");
   if(current===x.status)return json({ok:true,status:current});
   const transitions={placed:["confirmed","cancelled"],confirmed:["processing","cancelled"],processing:["shipped","cancelled"],shipped:["delivered"],delivered:[],cancelled:[]};
   if(!transitions[current]||!transitions[current].includes(x.status))return json({error:"This order cannot move from "+current+" to "+x.status+"."},409);
   let details={};try{details=JSON.parse(row.notes||"{}")}catch{}
   let items=[];try{items=JSON.parse(row.items_json||"[]")}catch{}
   const counts=new Map();for(const item of items){const pid=Number(item.id);if(Number.isInteger(pid)&&pid>0)counts.set(pid,(counts.get(pid)||0)+1);}
   if(x.status==="confirmed"&&!details.inventory_deducted){
    if(!counts.size)return json({error:"This order has no valid product details; inventory was not changed."},409);
    const productRows=await env.DB.prepare("SELECT id,name,stock,active FROM products WHERE id IN ("+[...counts.keys()].map(()=>"?").join(",")+")").bind(...counts.keys()).all();
    const products=new Map(productRows.results.map(p=>[p.id,p]));
    for(const [pid,count] of counts){const p=products.get(pid);if(!p||!p.active)return json({error:"A product in this order is no longer active. Inventory was not deducted."},409);if(p.stock<count)return json({error:"Insufficient stock for "+p.name+". Available: "+p.stock+", required: "+count+". Order remains placed."},409);}
    const deducted=[];
    for(const [pid,count] of counts){const result=await env.DB.prepare("UPDATE products SET stock=stock-?,updated_at=datetime('now') WHERE id=? AND active=1 AND stock>=?").bind(count,pid,count).run();if(!result.meta.changes){for(const d of deducted)await env.DB.prepare("UPDATE products SET stock=stock+?,updated_at=datetime('now') WHERE id=?").bind(d.count,d.id).run();return json({error:"Stock changed while confirming this order. No inventory was deducted; refresh and retry."},409);}deducted.push({id:pid,count});}
    details.inventory_deducted=true;details.inventory_deducted_at=new Date().toISOString();
   }
   if(x.status==="cancelled"&&details.inventory_deducted){
    for(const [pid,count] of counts)await env.DB.prepare("UPDATE products SET stock=stock+?,updated_at=datetime('now') WHERE id=?").bind(count,pid).run();
    details.inventory_deducted=false;details.inventory_restored_at=new Date().toISOString();
   }
   details.order_tracking=x.status;
   await env.DB.prepare("UPDATE orders SET status=?,notes=? WHERE id=?").bind(x.status,JSON.stringify(details),x.id).run();
   await ensurePhase7(env.DB);await logPatientAudit(env.DB,user.id,"order_status_"+x.status,row.user_id,"order_id="+x.id);
   return json({ok:true,status:x.status,inventory_deducted:!!details.inventory_deducted});
  }
  return json({error:"Not found."},404);
 }catch(e){console.error("LUMIVISION API request failed",path,e);const detail=String(e?.message||"Unknown server error").replace(/[\\r\\n]/g," ").slice(0,220);return json({error:"Server error: "+detail},500)}
}

export async function onRequest(context){
 const response=await handleRequest(context);
 const headers=new Headers(response.headers);
 headers.set("X-Content-Type-Options","nosniff");
 headers.set("X-Frame-Options","DENY");
 headers.set("Referrer-Policy","strict-origin-when-cross-origin");
 headers.set("Permissions-Policy","camera=(), microphone=(), geolocation=()");
 headers.set("Cross-Origin-Opener-Policy","same-origin-allow-popups");
 headers.set("Cache-Control","no-store");
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
