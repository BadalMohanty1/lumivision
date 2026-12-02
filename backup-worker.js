const encoder = new TextEncoder();
const PREFIX = "lumivision/";
const RETENTION_DAYS = 30;
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const hex = bytes => [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,"0")).join("");
async function keyFromSecret(secret){
 if(!secret||secret.length<32)throw new Error("BACKUP_ENCRYPTION_KEY must contain at least 32 characters.");
 const digest=await crypto.subtle.digest("SHA-256",encoder.encode(secret));
 return crypto.subtle.importKey("raw",digest,{name:"AES-GCM"},false,["encrypt","decrypt"]);
}
async function sha256(data){return hex(await crypto.subtle.digest("SHA-256",data));}
async function createBackup(env){
 if(!env.DB||!env.BACKUPS)throw new Error("Missing DB or BACKUPS binding.");
 const dump=await env.DB.dump();
 const plain=new Uint8Array(dump);
 if(!plain.length)throw new Error("D1 returned an empty backup.");
 const key=await keyFromSecret(env.BACKUP_ENCRYPTION_KEY);
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},key,plain));
 const envelope=new Uint8Array(iv.length+encrypted.length);
 envelope.set(iv,0);envelope.set(encrypted,iv.length);
 const now=new Date(),stamp=now.toISOString().replace(/[:.]/g,"-");
 const name=PREFIX+"lumivision-"+stamp+".sql.aes";
 const digest=await sha256(plain);
 // Verify the encrypted payload before persisting it.
 const verified=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv},key,encrypted));
 if(await sha256(verified)!==digest)throw new Error("Backup integrity verification failed.");
 await env.BACKUPS.put(name,envelope,{httpMetadata:{contentType:"application/octet-stream"},customMetadata:{createdAt:now.toISOString(),format:"D1 SQL dump",encryption:"AES-256-GCM",iv:b64(iv),sha256:digest,plainBytes:String(plain.length)}});
 const cutoff=Date.now()-RETENTION_DAYS*86400000;
 let cursor;
 do{
  const page=await env.BACKUPS.list({prefix:PREFIX,limit:100,cursor});
  for(const object of page.objects){
   if(object.key!==name&&object.uploaded&&object.uploaded.getTime()<cutoff)await env.BACKUPS.delete(object.key);
  }
  cursor=page.truncated?page.cursor:undefined;
 }while(cursor);
 return {key:name,bytes:plain.length,sha256:digest,createdAt:now.toISOString()};
}
export default {
 async scheduled(controller,env,ctx){
  ctx.waitUntil((async()=>{
   try{
    const result=await createBackup(env);
    console.log("LUMIVISION backup completed",JSON.stringify(result));
   }catch(error){
    console.error("LUMIVISION scheduled backup failed",String(error?.message||error));
    throw error;
   }
  })());
 }
};
