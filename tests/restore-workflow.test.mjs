import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("restore test uses only a generated isolated D1 database and removes it", async () => {
  const script = await readFile(new URL("../scripts/restore-d1-test.mjs", import.meta.url), "utf8");
  const workflow = await readFile(new URL("../.github/workflows/d1-restore-test.yml", import.meta.url), "utf8");

  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /lumivision-restore-test-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(workflow, /d1 create/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /d1 delete/);
  assert.match(script, /scripts\/decrypt-backup\.mjs/);
  assert.match(script, /"d1", "execute"/);
  assert.match(script, /\.sql\.aes/);
  assert.match(script, /RESTORE_OK/);
  assert.match(script, /appointment_reminder_log/);
  assert.doesNotMatch(script, /D1_DATABASE_ID/);
});
