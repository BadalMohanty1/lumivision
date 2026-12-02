import { createDecipheriv, createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const [inputPath, outputPath] = process.argv.slice(2);
const secret = process.env.BACKUP_ENCRYPTION_KEY;
if (!inputPath || !outputPath || !secret || secret.length < 32) {
  console.error("Usage: BACKUP_ENCRYPTION_KEY='your-secret' node scripts/decrypt-backup.mjs <backup.sql.aes> <restored.sql>");
  process.exit(1);
}
const envelope = await readFile(inputPath);
if (envelope.length <= 28) throw new Error("Backup file is too small or invalid.");
const iv = envelope.subarray(0, 12);
const tag = envelope.subarray(envelope.length - 16);
const ciphertext = envelope.subarray(12, envelope.length - 16);
const key = createHash("sha256").update(secret, "utf8").digest();
const decipher = createDecipheriv("aes-256-gcm", key, iv);
decipher.setAuthTag(tag);
const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
if (!plaintext.length) throw new Error("Decrypted backup is empty.");
await writeFile(outputPath, plaintext, { flag: "wx", mode: 0o600 });
console.log("Decrypted SQL backup written to:", outputPath);
console.log("Keep this file private and delete it securely after recovery.");
