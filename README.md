# LUMIVISION — EYE & VISION CARE

Official website for LUMIVISION, Kakatpur, Odisha, India.

## Customer and administrator accounts

The storefront includes customer registration/sign-in, profile, appointments, order enquiries and wishlist. Administrator accounts can review customer appointments and order enquiries and update their status.

Authentication is implemented in Cloudflare Pages Functions. Passwords are PBKDF2-SHA-256 hashes (never stored in plaintext); sessions use HttpOnly, Secure, SameSite=Lax cookies. Customer records are scoped to the signed-in user. The admin role is assigned only when a new account registers with the email configured in the Cloudflare Pages environment variable `ADMIN_EMAIL`.

**The account API will return a setup error until the D1 database and binding below are configured.**

### One-time Cloudflare setup (free-tier compatible)

1. Open Cloudflare Dashboard → **Workers & Pages** → **D1 SQL Database** (or **Storage & databases → D1**) and create a database named `lumivision-db`.
2. Open the new database → **Console**. Copy all SQL from this repository's `schema.sql`, paste it into the console and run it once.
3. Open **Workers & Pages → lumivision → Settings → Functions → D1 database bindings** (the exact menu label may vary). Add a binding:
   - Variable name: `DB`
   - D1 database: `lumivision-db`
4. Under the Pages project's **Settings → Variables and Secrets**, add the production environment variable:
   - Name: `ADMIN_EMAIL`
   - Value: `optombadalmohanty@gmail.com`
5. Save and trigger a new deployment (Deployments → Retry deployment, or push a commit).
6. After the deployment is ready, visit the website and choose **Sign in → Create account**. Register using the administrator email above. That account will receive the admin role. Use a unique password of at least 10 characters. Do not share it in chat or commit it to GitHub.
7. Customers can then create their own accounts using their own email addresses.

**Important:** Set `ADMIN_EMAIL` before creating the first admin account. If that email has already registered as a customer, contact the site maintainer before changing its role; do not expose an unauthenticated role-upgrade endpoint.

### Current workflow boundaries

- Appointment submissions are stored in the account when the customer is signed in. The existing WhatsApp appointment request remains available as a contact channel.
- The catalogue's order flow records an **order enquiry**, not an online payment or confirmed sale. Payment processing, stock control, delivery management and automated WhatsApp notifications are not implemented.
- Guests can still browse the catalogue and send appointment/order enquiries through WhatsApp.
- Keep D1 data private. Do not publish database credentials, session tokens or customer records.


## Phase 13 — encrypted D1 backup and recovery

The repository includes a separate scheduled Cloudflare Worker at `backup-worker.js`. It uses the D1 `DB` binding's native SQL dump, encrypts the dump with AES-256-GCM, verifies the encrypted payload before upload, and stores it in a private R2 bucket. Backups older than 30 days are removed by the scheduled Worker. The Pages admin panel lists backup metadata; it does not expose backup contents or provide a one-click restore.

### One-time setup

1. In Cloudflare R2, create a **private** bucket, for example `lumivision-backups`. Do not enable public access or publish an R2.dev URL.
2. In **Workers & Pages**, create a separate Worker named `lumivision-backup-worker`. Deploy the contents of `backup-worker.js` as its Worker entry point.
3. In that Worker’s **Settings → Bindings**, add:
   - D1 database binding: variable `DB` → the existing `lumivision-db`.
   - R2 bucket binding: variable `BACKUPS` → `lumivision-backups`.
4. Add Worker secret `BACKUP_ENCRYPTION_KEY`. Generate a unique random secret of at least 32 characters and store it in a password manager. Do not commit it, send it in chat, or reuse a website password. Losing this secret makes encrypted backups unrecoverable.
5. Add a **Cron Trigger** to the backup Worker: `0 20 * * *` (daily at 20:00 UTC / 01:30 IST the following day).
6. In the existing Pages project `lumivision`, add an R2 bucket binding:
   - Variable name: `BACKUPS`
   - Bucket: `lumivision-backups`
   This binding is used only by the administrator backup-history API. It does not need the encryption secret.
7. Redeploy the Pages project after adding the binding. The administrator can then open **Phase 13 · Backup & Recovery** in the account dashboard and refresh the backup inventory.

### Restore procedure (manual, controlled)

1. Pause writes to the live site if practical. Create a separate temporary D1 database for recovery testing.
2. Download one `.sql.aes` object from the private R2 bucket using an authorized Cloudflare account. Never put it in a public folder.
3. On a trusted computer with Node.js installed, set the same `BACKUP_ENCRYPTION_KEY` securely in the environment and run:
   ```sh
   BACKUP_ENCRYPTION_KEY='your-secret' node scripts/decrypt-backup.mjs ./backup.sql.aes ./restored.sql
   ```
   The script refuses to overwrite an existing output file. Avoid shell history for secrets; use a secure environment-variable manager instead.
4. Restore the decrypted SQL to the **test** D1 database using Wrangler:
   ```sh
   npx wrangler d1 execute lumivision-restore-test --remote --file=./restored.sql
   ```
   Wrangler must be authenticated and the test database must be configured/available to that account. Verify customer counts, appointments, orders, clinical records and invoices in the test database before considering production recovery.
5. Only perform a production restore after a separate reviewed recovery plan and a verified backup. A restore can overwrite current database state; it is intentionally not exposed as a website button.
6. Securely remove local decrypted SQL after the recovery exercise. Preserve the encryption secret separately.

### Operational limitations

- The Worker must be deployed, bound to the correct D1/R2 resources, given the encryption secret, and assigned its Cron Trigger before scheduled backups actually run.
- A backup inventory entry proves an encrypted object was uploaded, not that a production restore has succeeded. Perform a test restore periodically.
- D1 dump size/runtime and account limits apply. Monitor Worker logs and R2 storage. The backup worker logs failures but this first version does not send email/SMS alerts.
- The Pages admin panel needs its own `BACKUPS` R2 binding to display the inventory.
- Backups contain sensitive account and patient data. Keep the bucket private, limit Cloudflare account access, protect the encryption secret, and never share decrypted dumps.
- The backup Worker does not change or delete live D1 records. Its 30-day cleanup deletes only old objects under the `lumivision/` prefix in the backup bucket.


## Phase 20 — customer loyalty and membership

The loyalty module is opt-in. Signed-in customers can join or leave from **My LUMIVISION Rewards**. Only enrolled customers earn points. A linked clinic invoice earns 1 point per ₹100 of invoice total when it becomes fully paid. A unique invoice-ledger constraint prevents duplicate awards if the payment flow is retried.

Membership tiers use current points balance:
- Member: 0–249 points
- Silver: 250–999 points
- Gold: 1,000–2,499 points
- Platinum: 2,500+ points

Customers can see their balance, tier and transaction history. Administrators can search registered customers, view membership/enrollment status and record manual point adjustments or redemptions. Redemptions must be negative points and cannot exceed the available balance. Loyalty transactions are append-only; the module does not edit historical invoices or patient records.

### Important scope and safeguards

- Points are based on **fully paid clinic billing invoices** linked to a registered customer account. Walk-in invoices without a linked customer account do not earn points.
- Enrolment is explicit; existing customers are not automatically enrolled.
- Leaving the programme stops future awards; it does not erase historical ledger entries.
- The current version tracks points and tiers only. Automated coupon creation, checkout discounts, referral rewards, birthday rewards, expiry rules and WhatsApp marketing campaigns are not enabled.
- The programme does not change the invoice amount, tax calculation or payment status.
- Test opt-in, invoice settlement, duplicate-payment retry, redemption and opt-out in a test account before using it operationally.
