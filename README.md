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
- The catalogue's order flow records an **order enquiry**, not an online payment or confirmed sale. Payment processing, stock control and delivery management are separate from appointment management. Appointment confirmation and reminder notifications require the Meta/Resend configuration described in Phase 31.
- Guests can still browse the catalogue and send appointment/order enquiries through WhatsApp.
- Keep D1 data private. Do not publish database credentials, session tokens or customer records.


## Phase 13 — encrypted D1 backup and recovery

LUMIVISION uses a scheduled GitHub Actions workflow to export the production D1 database through Cloudflare's D1 SQL export API, stream-encrypt the SQL with AES-256-GCM, and upload the encrypted object to a private Cloudflare R2 bucket. This runs on a GitHub-hosted runner rather than a Cloudflare Free Worker, avoiding the Free Worker Cron CPU limit. The administrator panel lists backup metadata only; it never exposes backup contents or provides a one-click restore.

### One-time setup

1. In Cloudflare R2, create a **private** bucket named `lumivision-backups`. Do not enable public access or publish an R2.dev URL.
2. Create a dedicated Cloudflare API token with **D1 Edit** permission, restricted to the relevant account/database where Cloudflare allows. The export API requires D1 Edit and temporarily makes the database unavailable while an export is running. Do not use a Global API Key or broad administrator token.
3. In Cloudflare R2 → **Manage R2 API tokens**, create an S3 API token with **Object Read & Write** access scoped only to `lumivision-backups`. Save its Access Key ID and Secret Access Key securely; the secret is shown only once.
4. In GitHub, open `BadalMohanty1/lumivision` → **Settings → Secrets and variables → Actions → New repository secret**. Add these six secrets (never put the values in source files or chat):
   - `CF_ACCOUNT_ID` — Cloudflare account ID.
   - `D1_DATABASE_ID` — UUID of the existing production `lumivision-db` database, not its display name.
   - `CLOUDFLARE_API_TOKEN` — dedicated D1 Edit token.
   - `BACKUP_ENCRYPTION_KEY` — a separate, randomly generated secret of at least 32 characters. Store it in a password manager. Losing it makes backups unrecoverable.
   - `R2_ACCESS_KEY_ID` — the R2 S3 Access Key ID.
   - `R2_SECRET_ACCESS_KEY` — the R2 S3 Secret Access Key.
5. The `LUMIVISION encrypted D1 backups` GitHub Actions workflow is scheduled daily at 20:00 UTC (01:30 IST the following day). It can also be started manually from **GitHub → Actions**, but only run it during off-hours because a D1 export temporarily makes the database unavailable.
6. In Cloudflare, open **Workers & Pages → lumivision → Settings → Bindings → Add → R2 bucket**. Set:
   - Variable name: `BACKUPS`
   - R2 bucket: `lumivision-backups`
   Add it to the **production** environment and redeploy the Pages project. This separate Pages binding is read-only for the administrator inventory endpoint; it does not need the encryption key or API tokens.
7. After the first successful GitHub Actions run, sign in as the administrator, open **Phase 13 · Backup & Recovery**, and select **REFRESH BACKUP HISTORY**.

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

### Operational safeguards

- The workflow exports the full D1 database in D1-compatible SQL format. Cloudflare warns that the database is unavailable to serve queries while the export is running, so keep the scheduled run outside clinic hours and monitor the Action run.
- SQL is streamed directly through AES-256-GCM encryption; plaintext SQL is not written to the GitHub runner's disk. The temporary encrypted file is removed after upload.
- The upload is checked using R2 object size and SHA-256 metadata before old objects are pruned. Retention is 30 days and cleanup is limited to the `lumivision/` prefix in the private bucket.
- A successful workflow and an inventory row confirm upload, not successful recovery. Perform a test restore periodically.
- The website Pages project needs its own `BACKUPS` R2 binding to display the inventory. The GitHub workflow's R2 S3 credentials are separate and must be stored only as GitHub Actions secrets.
- Backups contain sensitive account and patient data. Keep the bucket private, restrict token access to the relevant resources, protect the encryption key, and never share decrypted dumps.
- A separate Cloudflare backup Worker is not required for this free-tier setup. If an older `lumivision-backup-worker` was already created, disable its Cron Trigger after the GitHub Actions backup has completed successfully to avoid overlapping exports.

### Automated isolated restore verification

The repository also includes a manual GitHub Actions workflow named **LUMIVISION isolated D1 restore test**. Run it from **GitHub → Actions** after at least one encrypted backup exists. It automatically selects the newest encrypted object in the private R2 bucket, decrypts it only on the ephemeral GitHub-hosted runner, creates a new D1 database named with the `lumivision-restore-test-` prefix in the APAC location, imports the SQL, and verifies the seven core tables plus at least one user record. It then removes the temporary database in an `always()` cleanup step and deletes the temporary local files.

This workflow does not use the production `D1_DATABASE_ID` and does not write to `lumivision-db`. The temporary restore database contains a short-lived copy of sensitive account and clinic data, so keep repository Actions access restricted. After every run, check Cloudflare D1 for any leftover database beginning `lumivision-restore-test-` in case the cleanup step reports a warning. A passing test confirms the backup can be decrypted and imported into a separate D1 database; it does not authorize a production restore.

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

## Phase 31 — appointment calendar, live slot management and reminders

The appointment workflow now includes a monthly/weekly/daily administrator calendar, live patient slot availability, clinic-controlled slot blocking, conflict-safe confirmation/rescheduling, email notifications and a separate scheduled WhatsApp reminder Worker.

### Appointment workflow

- Patients choose from the clinic's 09:00–16:00 hourly slots after selecting a date. The booking form checks live availability; the API checks again at submission.
- Requested and confirmed appointments reserve a slot. A unique partial D1 index protects active slots where existing records do not already contain conflicts. The API also checks slot conflicts when confirming or rescheduling.
- Administrators can block or reopen unbooked slots from the calendar. Blocked slots cannot be booked or used for rescheduling.
- The admin calendar supports monthly, weekly and daily views and shows appointments for the selected period.
- The patient account continues to show appointment status, date, time and booking history.
- New booking requests can email the configured ADMIN_EMAIL. When an administrator confirms an appointment, the patient receives an email if Resend is configured. Rescheduling sends an updated email; cancellation sends a cancellation email.
- WhatsApp confirmation is sent automatically after an admin confirms or reschedules an appointment only when the patient has an explicit whatsapp_notifications consent recorded as Granted and the appointment has a valid mobile number. No clinical findings, diagnoses or prescription details are sent.
- If the clinic has legacy duplicate active slots, the migration does not delete or alter appointments. The unique index is deferred; administrators must resolve the conflicts before all slot protection can be enforced at the database-index level.

### Scheduled WhatsApp reminders — separate Worker required

Cloudflare Pages does not run Cron Triggers as part of its Pages Functions. Deploy appointment-reminder-worker.js as a separate Cloudflare Worker to enable automated reminders.

1. In Cloudflare, create a Worker named lumivision-appointment-reminders and deploy the repository file appointment-reminder-worker.js as its entry point.
2. Add a D1 database binding to that Worker: variable name DB, database the same production lumivision-db used by the Pages project.
3. Add these Worker secrets (do not commit them to GitHub): WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN.
4. Add these Worker variables: WHATSAPP_GRAPH_VERSION (normally v26.0) and WHATSAPP_APPOINTMENT_REMINDER_TEMPLATE (exact approved Meta template name; default lumivision_appointment_reminder).
5. In Meta WhatsApp Manager, create and get approval for the template lumivision_appointment_reminder (or configure your approved template name). Its English body must accept four text parameters in this order: patient name, service, appointment date, appointment time. Use an appointment/utility template, not a marketing template.
6. Add a Cron Trigger to the Worker: */15 * * * * (every 15 minutes).
7. Open the Worker's /health endpoint after deployment. It should report database: true, whatsapp_configured: true, and template_configured: true.
8. Record each patient's WhatsApp notification consent as Granted in the patient consent workflow before automatic reminders are sent. The reminder Worker only queries confirmed appointments with granted consent and a valid Indian mobile number.
9. The Worker sends reminders approximately 24 hours and 2 hours before the appointment, using India Standard Time. It retries failed sends up to five attempts and records delivery acceptance/failure in the administrator notification history.

The Worker needs its own copies of the WhatsApp secrets; Pages project secrets are not automatically shared with a separate Worker. Do not paste access tokens into website code, GitHub, or chat.

### Pages project notification configuration

In the existing Pages project lumivision, configure the production environment variables/secrets:

- ADMIN_EMAIL — the clinic administrator's monitored email address.
- RESEND_API_KEY — Resend API key.
- RESEND_FROM_EMAIL — a verified sender address in Resend.
- WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN — Meta WhatsApp Cloud API credentials for immediate confirmation messages.
- WHATSAPP_APPOINTMENT_TEMPLATE — approved confirmation template name (default: lumivision_appointment_confirmation).
- WHATSAPP_GRAPH_VERSION — Graph API version (default: v26.0).
- APPOINTMENT_REMINDER_WORKER_URL — optional full HTTPS URL to the deployed reminder Worker's /health endpoint. The admin appointment health panel will check this endpoint.

The confirmation template must be approved in Meta and accept four text parameters: patient name, service, appointment date and appointment time. If email or WhatsApp configuration is missing, booking and appointment management still work; the relevant notification is reported as skipped rather than falsely reported as sent.

### Production acceptance checklist

Before announcing the feature as live, test in a non-production/test appointment account and then repeat a controlled smoke test on production:

- Request an available slot and verify it appears as Requested in the admin dashboard.
- Attempt a second booking for the same slot from another account; the API must reject it.
- Confirm the first appointment; verify its status and email/WhatsApp notification result.
- Attempt to confirm another request for the same slot; the API must reject it.
- Block a free slot; verify it disappears from patient availability. Unblock it and verify it becomes available again.
- Reschedule a confirmed appointment; verify the new slot is reserved and the patient receives an update where configured.
- Cancel an appointment; verify the slot is released and the patient email is sent where configured.
- Test the admin calendar in month, week and day views on desktop and mobile.
- Test reminder delivery with a controlled appointment time in the reminder window and an opted-in test WhatsApp number. Verify both 24-hour and 2-hour reminder log entries and retry behavior.
- Verify that an account without WhatsApp consent receives no WhatsApp messages.

Deployment boundary: merging code to GitHub does not create the separate Worker, bind the production D1 database, add secrets, approve Meta templates, or prove delivery. Complete the Cloudflare and Meta setup above and run the acceptance checklist before treating automated reminders as active.