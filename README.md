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
