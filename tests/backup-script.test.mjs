import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Phase 13 uses the current D1 export API and does not call the legacy dump binding", async () => {
  const script = await readFile(new URL("../scripts/backup-d1.mjs", import.meta.url), "utf8");
  assert.ok(script.includes("/d1/database/") && script.includes("/export"), "missing D1 export API endpoint");
  assert.match(script, /output_format: "polling"/);
  assert.match(script, /compatibility: "d1"/);
  assert.match(script, /createCipheriv\("aes-256-gcm"/);
  assert.match(script, /Readable\.fromWeb\(response\.body\)/);
  assert.match(script, /R2 operation failed/);
  assert.match(script, /pruneExpiredBackups/);
  assert.doesNotMatch(script, /\.dump\(\)/);
});

test("Phase 13 automation runs only on schedule or manual dispatch", async () => {
  const workflow = await readFile(new URL("../.github/workflows/d1-backup.yml", import.meta.url), "utf8");
  assert.match(workflow, /schedule:/);
  assert.match(workflow, /cron: ["']0 20 \* \* \*["']/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /pull_request:/);
  for (const secret of [
    "CF_ACCOUNT_ID", "D1_DATABASE_ID", "CLOUDFLARE_API_TOKEN",
    "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "BACKUP_ENCRYPTION_KEY"
  ]) assert.ok(workflow.includes(secret), "missing workflow secret " + secret);
});
