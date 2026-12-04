import test from "node:test";
import assert from "node:assert/strict";
import worker from "../backup-worker.js";

test("backup health endpoint reports configuration without exposing secrets", async () => {
  const response = await worker.fetch(new Request("https://backup.test/health"), {});
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    service: "LUMIVISION encrypted D1 backup Worker",
    r2_configured: false,
    d1_export_configured: false,
    encryption_configured: false
  });
  const wrongPath = await worker.fetch(new Request("https://backup.test/"), {});
  assert.equal(wrongPath.status, 404);
});

test("scheduled backup polls D1 export, encrypts SQL, verifies R2, and stores only encrypted bytes", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  const objects = new Map();
  let deleted = [];
  const bucket = {
    async put(key, value, options) {
      objects.set(key, { value: new Uint8Array(value), options });
    },
    async head(key) {
      const item = objects.get(key);
      return item ? { size: item.value.byteLength, customMetadata: item.options.customMetadata } : null;
    },
    async list() {
      return { objects: [], truncated: false };
    },
    async delete(key) {
      deleted.push(key);
      objects.delete(key);
    }
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/export")) {
      const body = JSON.parse(init.body);
      if (calls.filter(x => x.url.endsWith("/export")).length === 1) {
        assert.equal(body.output_format, "polling");
        assert.equal(body.dump_options.compatibility, "d1");
        return Response.json({ success: true, result: { at_bookmark: "bookmark-1" } }, { status: 202 });
      }
      assert.equal(body.current_bookmark, "bookmark-1");
      return Response.json({
        success: true,
        result: {
          status: "complete",
          result: { filename: "lumivision-export.sql", signed_url: "https://download.test/export.sql" }
        }
      });
    }
    if (url === "https://download.test/export.sql") {
      return new Response("-- test SQL dump\nCREATE TABLE test_table (id INTEGER);\n");
    }
    throw new Error("Unexpected fetch URL: " + url);
  };

  try {
    const env = {
      CF_ACCOUNT_ID: "account-id",
      D1_DATABASE_ID: "database-id",
      CLOUDFLARE_API_TOKEN: "test-api-token",
      BACKUP_ENCRYPTION_KEY: "a".repeat(48),
      BACKUPS: bucket
    };
    const pending = [];
    const ctx = { waitUntil(promise) { pending.push(promise); } };
    await worker.scheduled({ scheduledTime: Date.now(), cron: "0 20 * * *" }, env, ctx);
    await Promise.all(pending);

    assert.equal(calls.filter(x => x.url.endsWith("/export")).length, 2);
    const download = calls.find(x => x.url === "https://download.test/export.sql");
    assert.ok(download);
    assert.equal(objects.size, 1);

    const [key, stored] = [...objects.entries()][0];
    assert.match(key, /^lumivision\/lumivision-.*\.sql\.aes$/);
    assert.notEqual(new TextDecoder().decode(stored.value), "-- test SQL dump");
    assert.equal(stored.options.customMetadata.format, "D1 SQL export");
    assert.equal(stored.options.customMetadata.encryption, "AES-256-GCM");
    assert.equal(stored.options.customMetadata.sourceFilename, "lumivision-export.sql");
    assert.equal(stored.options.customMetadata.sha256.length, 64);
    assert.equal(deleted.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
