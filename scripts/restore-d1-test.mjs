import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const execFile = promisify(execFileCallback);
const PREFIX = "lumivision/";
const BUCKET = process.env.R2_BUCKET || "lumivision-backups";
const WRANGLER = ["--yes", "wrangler@4"];
const required = [
  "CF_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "BACKUP_ENCRYPTION_KEY",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "GITHUB_RUN_ID",
  "GITHUB_RUN_ATTEMPT"
];
const missing = required.filter(key => !process.env[key]);
if (missing.length) throw new Error("Missing restore-test configuration: " + missing.join(", "));
if (process.env.BACKUP_ENCRYPTION_KEY.length < 32) {
  throw new Error("BACKUP_ENCRYPTION_KEY must contain at least 32 characters.");
}
if (!/^lumivision-restore-test-[0-9]+-[0-9]+$/.test(
  `lumivision-restore-test-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`
)) throw new Error("Unsafe temporary database name.");

const testDatabase = `lumivision-restore-test-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`;
const endpoint = `https://${process.env.CF_ACCOUNT_ID}.r2.cloudflarestorage.com`;
const awsEnv = {
  ...process.env,
  AWS_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
  AWS_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
  AWS_DEFAULT_REGION: "auto",
  AWS_REGION: "auto",
  AWS_EC2_METADATA_DISABLED: "true",
  CLOUDFLARE_ACCOUNT_ID: process.env.CF_ACCOUNT_ID
};
const run = async (command, args, options = {}) => {
  try {
    const result = await execFile(command, args, {
      env: awsEnv,
      maxBuffer: 50 * 1024 * 1024,
      timeout: 15 * 60 * 1000,
      ...options
    });
    return { stdout: result.stdout || "", stderr: result.stderr || "" };
  } catch (error) {
    const detail = String(error.stderr || error.message || "command failed").trim();
    throw new Error(command + " failed: " + detail.slice(0, 1800));
  }
};

const tempDir = await mkdtemp(join(tmpdir(), "lumivision-restore-test-"));
const encryptedPath = join(tempDir, "backup.sql.aes");
const plaintextPath = join(tempDir, "restored.sql");
let createAttempted = false;
let failure = null;

try {
  const listing = await run("aws", [
    "s3api", "list-objects-v2",
    "--bucket", BUCKET,
    "--prefix", PREFIX,
    "--endpoint-url", endpoint,
    "--region", "auto",
    "--no-cli-pager",
    "--output", "json"
  ]);
  const objects = JSON.parse(listing.stdout || "{}").Contents || [];
  const latest = objects
    .filter(item => typeof item.Key === "string" &&
      item.Key.startsWith(PREFIX + "backup-") &&
      item.Key.endsWith(".sql.aes") &&
      item.LastModified)
    .sort((a, b) => Date.parse(b.LastModified) - Date.parse(a.LastModified))[0];
  if (!latest) throw new Error("No encrypted D1 backup was found in the private R2 bucket.");

  console.log("Selected encrypted backup:", latest.Key);
  await run("aws", [
    "s3api", "get-object",
    "--bucket", BUCKET,
    "--key", latest.Key,
    encryptedPath,
    "--endpoint-url", endpoint,
    "--region", "auto",
    "--no-cli-pager",
    "--output", "json"
  ]);
  const downloaded = await stat(encryptedPath);
  if (!downloaded.size) throw new Error("Downloaded backup is empty.");

  await run("node", ["scripts/decrypt-backup.mjs", encryptedPath, plaintextPath]);
  const plain = await stat(plaintextPath);
  if (!plain.size) throw new Error("Decrypted SQL file is empty.");
  console.log("Encrypted backup downloaded and authenticated; plaintext SQL stays on the ephemeral runner.");

  createAttempted = true;
  await run("npx", [...WRANGLER, "d1", "create", testDatabase, "--location", "apac"]);
  console.log("Created isolated temporary D1 database:", testDatabase);

  await run("npx", [
    ...WRANGLER, "d1", "execute", testDatabase,
    "--remote", "--file", plaintextPath, "--yes"
  ]);
  console.log("Imported encrypted backup into the temporary D1 database.");

  const verificationSql =
    "SELECT 'RESTORE_OK' AS result WHERE " +
    "(SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN " +
    "('users','sessions','appointments','orders','wishlist','appointment_slot_blocks','appointment_reminder_log'))=7 " +
    "AND (SELECT COUNT(*) FROM users)>=1;";
  const verification = await run("npx", [
    ...WRANGLER, "d1", "execute", testDatabase,
    "--remote", "--command", verificationSql
  ]);
  if (!verification.stdout.includes("RESTORE_OK") && !verification.stderr.includes("RESTORE_OK")) {
    throw new Error("Restore verification did not find all seven core tables and at least one user record.");
  }
  console.log("RESTORE TEST PASSED: core schema and administrator/user record are present.");
} catch (error) {
  failure = error;
} finally {
  if (createAttempted) {
    try {
      await run("npx", [...WRANGLER, "d1", "delete", testDatabase, "--skip-confirmation"]);
      console.log("Temporary restore-test database deleted.");
    } catch (cleanupError) {
      console.error("IMPORTANT: temporary restore-test database cleanup failed. Delete this database manually in Cloudflare D1:", testDatabase);
      if (!failure) failure = cleanupError;
    }
  }
  await rm(tempDir, { recursive: true, force: true });
  console.log("Temporary encrypted and decrypted files removed from the runner.");
}

if (failure) {
  console.error("LUMIVISION restore test failed:", String(failure.message || failure));
  process.exitCode = 1;
}
