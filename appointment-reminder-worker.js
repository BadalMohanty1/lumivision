// LUMIVISION appointment reminder Worker
// Deploy as a separate Cloudflare Worker with D1 binding DB and Cron: */15 * * * *
// Required Worker secrets: WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN
// Required Worker variables: WHATSAPP_APPOINTMENT_REMINDER_TEMPLATE, WHATSAPP_GRAPH_VERSION
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const makeId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
function istDateTime(now){const d=new Date(now.getTime()+330*60000);return d.toISOString().slice(0,16).replace("T"," ")}
function toWhatsAppPhone(value){const digits=String(value||"").replace(/[^0-9]/g,"");if(digits.length===10)return "91"+digits;if(digits.length===12&&digits.startsWith("91"))return digits;return null}
async function ensureTables(DB){
 const userColumns=await DB.prepare("PRAGMA table_info(users)").all();
 if(!userColumns.results.some(c=>c.name==="account_status")){
  try{await DB.prepare("ALTER TABLE users ADD COLUMN account_status TEXT NOT NULL DEFAULT 'active'").run();}
  catch(e){if(!String(e?.message||e).toLowerCase().includes("duplicate column"))throw e;}
 }
 const appointmentColumns=await DB.prepare("PRAGMA table_info(appointments)").all(),known=new Set(appointmentColumns.results.map(c=>c.name));
 for(const [name,type] of [["preferred_time","TEXT"],["patient_name","TEXT"],["patient_phone","TEXT"],["patient_email","TEXT"],["patient_age","INTEGER"],["patient_gender","TEXT"]])if(!known.has(name))await DB.prepare("ALTER TABLE appointments ADD COLUMN "+name+" "+type).run();
 await DB.prepare("CREATE TABLE IF NOT EXISTS patient_consents (patient_user_id TEXT NOT NULL,consent_type TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('granted','declined','revoked')),notes TEXT,recorded_by TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT (datetime('now')),PRIMARY KEY(patient_user_id,consent_type))").run();
 await DB.prepare("CREATE TABLE IF NOT EXISTS patient_notifications (id TEXT PRIMARY KEY,patient_user_id TEXT NOT NULL,notification_type TEXT NOT NULL,recipient_phone TEXT NOT NULL,related_id TEXT,provider_message_id TEXT,status TEXT NOT NULL,error TEXT,sent_by TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 await DB.prepare("CREATE INDEX IF NOT EXISTS patient_notifications_patient_date ON patient_notifications(patient_user_id,created_at DESC)").run();
 await DB.prepare("CREATE TABLE IF NOT EXISTS appointment_reminder_log (id TEXT PRIMARY KEY,appointment_id TEXT NOT NULL,reminder_type TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,provider_message_id TEXT,last_error TEXT,updated_at TEXT NOT NULL DEFAULT (datetime('now')),sent_at TEXT,UNIQUE(appointment_id,reminder_type))").run();
}
async function claimReminder(DB,appointmentId,type){
 const result=await DB.prepare("INSERT INTO appointment_reminder_log(id,appointment_id,reminder_type,status,attempts) VALUES(?,?,?,'processing',1) ON CONFLICT(appointment_id,reminder_type) DO UPDATE SET status='processing',attempts=appointment_reminder_log.attempts+1,last_error=NULL,updated_at=datetime('now') WHERE appointment_reminder_log.status!='sent' AND appointment_reminder_log.attempts<5 AND (appointment_reminder_log.status!='processing' OR appointment_reminder_log.updated_at<datetime('now','-10 minutes'))").bind(makeId(),appointmentId,type).run();
 return Number(result.meta?.changes||0)>0;
}
async function sendReminder(env,appointment,type){
 const phone=toWhatsAppPhone(appointment.patient_phone||appointment.account_phone);
 if(!phone)throw new Error("Patient mobile number is missing or invalid");
 if(!env.WHATSAPP_PHONE_NUMBER_ID||!env.WHATSAPP_ACCESS_TOKEN)throw new Error("WhatsApp Cloud API credentials are not configured on the reminder Worker");
 const version=String(env.WHATSAPP_GRAPH_VERSION||"v26.0").replace(/[^a-zA-Z0-9.]/g,"");
 const template=env.WHATSAPP_APPOINTMENT_REMINDER_TEMPLATE||"lumivision_appointment_reminder";
 const parameters=[appointment.patient_name||appointment.account_name||"Patient",appointment.service,appointment.preferred_date,appointment.preferred_time||"As discussed"];
 const payload={messaging_product:"whatsapp",to:phone,type:"template",template:{name:template,language:{code:"en"},components:[{type:"body",parameters:parameters.map(value=>({type:"text",text:String(value).slice(0,200)}))}]}};
 const response=await fetch("https://graph.facebook.com/"+version+"/"+encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)+"/messages",{method:"POST",headers:{Authorization:"Bearer "+env.WHATSAPP_ACCESS_TOKEN,"Content-Type":"application/json"},body:JSON.stringify(payload)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(String(data.error?.message||"WhatsApp provider rejected the reminder").slice(0,300));
 return {phone:"+"+phone,messageId:data.messages?.[0]?.id||null};
}
async function runReminders(env){
 if(!env.DB)throw new Error("D1 binding DB is not configured");
 await ensureTables(env.DB);
 const now=new Date(),localNow=istDateTime(now),localToday=localNow.slice(0,10),endDate=new Date(now.getTime()+48*3600000+330*60000).toISOString().slice(0,10);
 const rows=await env.DB.prepare("SELECT a.id,a.user_id,a.service,a.preferred_date,a.preferred_time,a.patient_name,a.patient_phone,a.patient_email,u.name AS account_name,u.phone AS account_phone FROM appointments a JOIN users u ON u.id=a.user_id JOIN patient_consents c ON c.patient_user_id=a.user_id AND c.consent_type='whatsapp_notifications' AND c.status='granted' WHERE COALESCE(u.account_status,'active')='active' AND a.status='confirmed' AND a.preferred_date BETWEEN ? AND ? AND a.preferred_time IS NOT NULL ORDER BY a.preferred_date,a.preferred_time").bind(localToday,endDate).all();
 let considered=0,sent=0,failed=0,skipped=0;
 for(const ap of rows.results){
  const appointmentAt=Date.parse(ap.preferred_date+"T"+ap.preferred_time+":00+05:30");
  if(!Number.isFinite(appointmentAt))continue;
  const minutes=(appointmentAt-now.getTime())/60000;
  const type=minutes>=1425&&minutes<=1455?"reminder_24h":minutes>=105&&minutes<=135?"reminder_2h":null;
  if(!type)continue;
  considered++;
  const claimed=await claimReminder(env.DB,ap.id,type);if(!claimed){skipped++;continue}
  const stillActive=await env.DB.prepare("SELECT 1 AS active FROM users WHERE id=? AND COALESCE(account_status,'active')='active'").bind(ap.user_id).first();
  if(!stillActive){
   await env.DB.prepare("UPDATE appointment_reminder_log SET status='cancelled',last_error='Closed account; reminder not sent',updated_at=datetime('now') WHERE appointment_id=? AND reminder_type=?").bind(ap.id,type).run();
   skipped++;continue;
  }
  try{
   const result=await sendReminder(env,ap,type);
   await env.DB.prepare("UPDATE appointment_reminder_log SET status='sent',provider_message_id=?,last_error=NULL,updated_at=datetime('now'),sent_at=datetime('now') WHERE appointment_id=? AND reminder_type=?").bind(result.messageId,ap.id,type).run();
   await env.DB.prepare("INSERT INTO patient_notifications(id,patient_user_id,notification_type,recipient_phone,related_id,provider_message_id,status,error,sent_by) VALUES(?,?,?,?,?,?,'sent',NULL,'appointment-reminder-worker')").bind(makeId(),ap.user_id,type,result.phone,ap.id,result.messageId).run();
   sent++;
  }catch(error){
   const message=String(error?.message||"Reminder send failed").slice(0,300);
   await env.DB.prepare("UPDATE appointment_reminder_log SET status='failed',last_error=?,updated_at=datetime('now') WHERE appointment_id=? AND reminder_type=?").bind(message,ap.id,type).run();
   const phone=toWhatsAppPhone(ap.patient_phone||ap.account_phone);
   await env.DB.prepare("INSERT INTO patient_notifications(id,patient_user_id,notification_type,recipient_phone,related_id,status,error,sent_by) VALUES(?,?,?,?,?,'failed',?,'appointment-reminder-worker')").bind(makeId(),ap.user_id,type,phone?"+"+phone:"unavailable",ap.id,message).run();
   failed++;
  }
 }
 return {ok:true,checked:rows.results.length,considered,sent,failed,skipped,timezone:"Asia/Kolkata",run_at_ist:localNow};
}
export default {
 async scheduled(controller,env,ctx){ctx.waitUntil(runReminders(env).then(result=>console.log("LUMIVISION appointment reminders",JSON.stringify(result))).catch(error=>console.error("LUMIVISION reminder Worker failed",error?.message||error)))},
 async fetch(request,env){
  const url=new URL(request.url);
  if(url.pathname==="/health"&&request.method==="GET")return json({service:"LUMIVISION appointment reminder Worker",database:!!env.DB,whatsapp_configured:!!(env.WHATSAPP_PHONE_NUMBER_ID&&env.WHATSAPP_ACCESS_TOKEN),template_configured:!!env.WHATSAPP_APPOINTMENT_REMINDER_TEMPLATE});
  if(url.pathname==="/run"&&request.method==="POST")return json({error:"Manual execution is disabled. Use the configured Cron Trigger."},405);
  return json({error:"Not found"},404);
 }
};

export { istDateTime, toWhatsAppPhone };
