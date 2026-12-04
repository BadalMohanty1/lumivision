const encoder = new TextEncoder();
const PREFIX = "lumivision/";
const RETENTION_DAYS = 30;
const EXPORT_TIMEOUT_MS = 10 * 60 * 1000;
const EXPORT_POLL_MS = 2000;
const MAX_EXPORT_BYTES = 32 * 1024 * 1024;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const hex = bytes => [...new Uint8Array(bytes)].map(v => v.toString(16).padStart(2, "0")).join("");

async function keyFromSecret(secret) {
  if (!secret || secret.length < 32) {
    throw new Error("BACKUP_ENCRYPTION_KEY must contain at least 32 characters.");
  }
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt"]);
}

async function sha256(data) {
  return hex(await crypto.subtle.digest("SHA-256", data));
}

function requiredConfig(env) {
  const missing = [];
  for (const name of ["CF_ACCOUNT_ID", "D1_DATABASE_ID", "CLOUDFLARE_API_TOKEN", "BACKUP_ENCRYPTION_KEY"]) {
    if (!env[name]) missing.push(name);
  }
  if (!env.BACKUPS) missing.push("BACKUPS R2 binding");
  if (missing.length) throw new Error("Missing backup configuration: " + missing.join(", "));
}

async function exportD1Sql(env) {
  const endpoint = "https://api.cloudflare.com/client/v4/accounts/" +
    encodeURIComponent(env.CF_ACCOUNT_ID) + "/d1/database/" +
    encodeURIComponent(env.D1_DATABASE_ID) + "/export";
  const deadline = Date.now() + EXPORT_TIMEOUT_MS;
  let bookmark = null;

  while (Date.now() < deadline) {
    const body = { output_format: "polling", dump_options: { compatibility: "d1" } };
    if (bookmark) body.current_bookmark = bookmark;

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "authorization": "Bearer " + env.CLOUDFLARE_API_TOKEN,
        "content-type": "application/json"
      },
      body: JSON.stringify(body)
    });
    const payload = await response.json().catch(() => null);

    if (!response.ok || !payload || payload.success === false) {
      const detail = payload?.errors?.map(x => x.message).filter(Boolean).join("; ");
      throw new Error("Cloudflare D1 export request failed (" + response.status + ")" +
        (detail ? ": " + detail : "."));
    }

    const result = payload.result || {};
    if (result.status === "error") {
      throw new Error("Cloudflare D1 export failed: " + (result.error || "unknown export error"));
    }

    if (result.status === "complete" && result.result?.signed_url) {
      const fileResponse = await fetch(result.result.signed_url);
      if (!fileResponse.ok) {
        throw new Error("The completed D1 export file could not be downloaded (" + fileResponse.status + ").");
      }
      const declaredSize = Number(fileResponse.headers.get("content-length") || 0);
      if (declaredSize > MAX_EXPORT_BYTES) {
        throw new Error("The SQL export exceeds the 32 MiB safe Worker memory limit. No backup object was written.");
      }
      const sql = new Uint8Array(await fileResponse.arrayBuffer());
      if (!sql.length) throw new Error("Cloudflare returned an empty SQL export.");
      if (sql.byteLength > MAX_EXPORT_BYTES) {
        throw new Error("The SQL export exceeds the 32 MiB safe Worker memory limit. No backup object was written.");
      }
      return { sql, filename: result.result.filename || "d1-export.sql" };
    }

    if (result.at_bookmark) bookmark = result.at_bookmark;
    else throw new Error("Cloudflare D1 export returned no completion status or polling bookmark.");

    await sleep(EXPORT_POLL_MS);
  }

  throw new Error("Cloudflare D1 export did not finish within 10 minutes. No backup object was written.");
}

async function removeExpiredBackups(bucket, keepKey) {
  const cutoff = Date.now() - RETENTION_DAYS * 86400000;
  let cursor;
  do {
    const page = await bucket.list({ prefix: PREFIX, limit: 100, ...(cursor ? { cursor } : {}) });
    for (const object of page.objects || []) {
      if (object.key !== keepKey && object.uploaded && object.uploaded.getTime() < cutoff) {
        await bucket.delete(object.key);
      }
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

async function createBackup(env) {
  requiredConfig(env);
  const { sql, filename } = await exportD1Sql(env);
  const key = await keyFromSecret(env.BACKUP_ENCRYPTION_KEY);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, sql));
  const envelope = new Uint8Array(iv.length + encrypted.length);
  envelope.set(iv, 0);
  envelope.set(encrypted, iv.length);

  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const objectKey = PREFIX + "lumivision-" + stamp + ".sql.aes";
  const digest = await sha256(sql);

  await env.BACKUPS.put(objectKey, envelope, {
    httpMetadata: { contentType: "application/octet-stream" },
    customMetadata: {
      createdAt: now.toISOString(),
      sourceFilename: filename,
      format: "D1 SQL export",
      encryption: "AES-256-GCM",
      iv: b64(iv),
      sha256: digest,
      plainBytes: String(sql.byteLength)
    }
  });

  const stored = await env.BACKUPS.head(objectKey);
  if (!stored || stored.size !== envelope.byteLength || stored.customMetadata?.sha256 !== digest) {
    throw new Error("R2 backup upload verification failed. The object was not confirmed.");
  }

  await removeExpiredBackups(env.BACKUPS, objectKey);
  return {
    key: objectKey,
    bytes: sql.byteLength,
    sha256: digest,
    createdAt: now.toISOString()
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/health") {
      return new Response("Not found", { status: 404 });
    }
    return Response.json({
      service: "LUMIVISION encrypted D1 backup Worker",
      r2_configured: !!env.BACKUPS,
      d1_export_configured: !!(env.CF_ACCOUNT_ID && env.D1_DATABASE_ID && env.CLOUDFLARE_API_TOKEN),
      encryption_configured: !!(env.BACKUP_ENCRYPTION_KEY && env.BACKUP_ENCRYPTION_KEY.length >= 32)
    }, { headers: { "cache-control": "no-store" } });
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const result = await createBackup(env);
        console.log("LUMIVISION encrypted D1 backup completed", JSON.stringify(result));
      } catch (error) {
        console.error("LUMIVISION scheduled backup failed", String(error?.message || error));
        throw error;
      }
    })());
  }
};
