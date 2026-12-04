import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { appendFile, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const execFile = promisify(execFileCallback);
const PREFIX = "lumivision/";
const RETENTION_DAYS = 30;
const EXPORT_TIMEOUT_MS = 10 * 60 * 1000;
const POLL_INTERVAL_MS = 2000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function requireConfig(env) {
  const required = [
    "CF_ACCOUNT_ID",
    "D1_DATABASE_ID",
    "CLOUDFLARE_API_TOKEN",
    "BACKUP_ENCRYPTION_KEY",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY"
  ];
  const missing = required.filter(name => !env[name]);
  if (missing.length) throw new Error("Missing GitHub Actions secrets: " + missing.join(", "));
  if (env.BACKUP_ENCRYPTION_KEY.length < 32) {
    throw new Error("BACKUP_ENCRYPTION_KEY must contain at least 32 characters.");
  }
  const bucket = env.R2_BUCKET || "lumivision-backups";
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error("R2_BUCKET is not a valid R2 bucket name.");
  }
  return { bucket };
}

async function requestD1Export(env) {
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
        authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN,
        "content-type": "application/json"
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000)
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload || payload.success === false) {
      const detail = payload?.errors?.map(item => item.message).filter(Boolean).join("; ");
      throw new Error("Cloudflare D1 export request failed (" + response.status + ")" +
        (detail ? ": " + detail : "."));
    }

    const result = payload.result || {};
    if (result.status === "error") {
      throw new Error("Cloudflare D1 export failed: " + (result.error || "unknown export error"));
    }
    if (result.status === "complete" && result.result?.signed_url) {
      const signedUrl = new URL(result.result.signed_url);
      if (signedUrl.protocol !== "https:") throw new Error("Cloudflare returned a non-HTTPS export URL.");
      const download = await fetch(signedUrl, { signal: AbortSignal.timeout(10 * 60 * 1000) });
      if (!download.ok || !download.body) {
        throw new Error("The completed D1 SQL export could not be downloaded (" + download.status + ").");
      }
      return { response: download, filename: result.result.filename || "d1-export.sql" };
    }

    if (result.at_bookmark) bookmark = result.at_bookmark;
    else throw new Error("Cloudflare D1 export returned no completion status or polling bookmark.");
    await sleep(POLL_INTERVAL_MS);
  }

  throw new Error("Cloudflare D1 export did not finish within 10 minutes. No backup was uploaded.");
}

async function encryptExportToFile(response, filePath, secret) {
  const iv = randomBytes(12);
  const key = createHash("sha256").update(secret, "utf8").digest();
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const digest = createHash("sha256");
  let plainBytes = 0;

  await writeFile(filePath, iv, { flag: "wx", mode: 0o600 });
  const meter = new Transform({
    transform(chunk, encoding, callback) {
      plainBytes += chunk.length;
      digest.update(chunk);
      callback(null, chunk);
    }
  });

  // Stream the export through AES-GCM. Plain SQL is never written to disk.
  await pipeline(
    Readable.fromWeb(response.body),
    meter,
    cipher,
    createWriteStream(filePath, { flags: "a", mode: 0o600 })
  );
  await appendFile(filePath, cipher.getAuthTag());

  const sha256 = digest.digest("hex");
  const encryptedBytes = (await stat(filePath)).size;
  if (!plainBytes || encryptedBytes !== plainBytes + 28) {
    throw new Error("Encrypted backup size/integrity check failed.");
  }
  return { plainBytes, encryptedBytes, sha256 };
}

function makeAwsRunner(env, endpoint) {
  const awsEnv = {
    ...process.env,
    AWS_ACCESS_KEY_ID: env.R2_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: env.R2_SECRET_ACCESS_KEY,
    AWS_DEFAULT_REGION: "auto",
    AWS_REGION: "auto",
    AWS_EC2_METADATA_DISABLED: "true"
  };
  return async args => {
    try {
      const result = await execFile("aws", [
        "s3api", ...args,
        "--endpoint-url", endpoint,
        "--region", "auto",
        "--no-cli-pager"
      ], { env: awsEnv, maxBuffer: 10 * 1024 * 1024 });
      return result.stdout.trim();
    } catch (error) {
      const detail = String(error.stderr || error.message || "unknown AWS CLI error").trim();
      throw new Error("R2 operation failed: " + detail.slice(0, 1200));
    }
  };
}

async function pruneExpiredBackups(aws, bucket, keepKey, now) {
  const listingText = await aws([
    "list-objects-v2", "--bucket", bucket, "--prefix", PREFIX, "--output", "json"
  ]);
  const listing = listingText ? JSON.parse(listingText) : {};
  const cutoff = now.getTime() - RETENTION_DAYS * 86400000;
  for (const object of listing.Contents || []) {
    if (!object.Key || object.Key === keepKey || !object.LastModified) continue;
    const uploadedAt = Date.parse(object.LastModified);
    if (Number.isFinite(uploadedAt) && uploadedAt < cutoff) {
      await aws(["delete-object", "--bucket", bucket, "--key", object.Key, "--output", "json"]);
    }
  }
}

export async function runBackup(env = process.env) {
  const { bucket } = requireConfig(env);
  const { response, filename } = await requestD1Export(env);
  const tempDir = await mkdtemp(join(tmpdir(), "lumivision-d1-backup-"));
  const encryptedFile = join(tempDir, "lumivision.sql.aes");

  try {
    const details = await encryptExportToFile(response, encryptedFile, env.BACKUP_ENCRYPTION_KEY);
    const now = new Date();
    const timestamp = now.toISOString().replace(/[:.]/g, "-");
    const objectKey = PREFIX + "backup-" + timestamp + ".sql.aes";
    const sourceFilename = String(filename).split("/").pop().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
    const endpoint = "https://" + env.CF_ACCOUNT_ID + ".r2.cloudflarestorage.com";
    const aws = makeAwsRunner(env, endpoint);

    await aws([
      "put-object",
      "--bucket", bucket,
      "--key", objectKey,
      "--body", encryptedFile,
      "--content-type", "application/octet-stream",
      "--metadata",
      "sha256=" + details.sha256 +
        ",encryption=AES-256-GCM,format=d1-sql-export,plainbytes=" + details.plainBytes +
        ",createdat=" + now.toISOString() +
        ",sourcefilename=" + sourceFilename,
      "--output", "json"
    ]);

    const headText = await aws([
      "head-object", "--bucket", bucket, "--key", objectKey, "--output", "json"
    ]);
    const head = JSON.parse(headText);
    const metadata = Object.fromEntries(
      Object.entries(head.Metadata || {}).map(([key, value]) => [key.toLowerCase(), value])
    );
    if (Number(head.ContentLength) !== details.encryptedBytes || metadata.sha256 !== details.sha256) {
      throw new Error("R2 upload verification failed. The uploaded object did not match the backup metadata.");
    }

    // Retention runs only after the new encrypted object has been confirmed.
    await pruneExpiredBackups(aws, bucket, objectKey, now);
    console.log("LUMIVISION D1 backup completed", JSON.stringify({
      key: objectKey,
      plainBytes: details.plainBytes,
      encryptedBytes: details.encryptedBytes,
      sha256: details.sha256,
      uploadedAt: now.toISOString()
    }));
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (invokedPath && import.meta.url === invokedPath) {
  runBackup().catch(error => {
    console.error("LUMIVISION D1 backup failed:", String(error?.message || error));
    process.exitCode = 1;
  });
}
