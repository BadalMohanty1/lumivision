# LUMIVISION Native Android App

The Android project is a native Android application for LUMIVISION Eye & Vision Care. It connects to the existing production website API at `https://lumivision.in/api` and uses the existing Cloudflare Pages Functions and D1 database as the single source of truth. The Android app does not create a second patient database.

## App identity
- Display name: LUMIVISION
- Android application ID: `in.lumivision.app`
- Website/API origin: `https://lumivision.in`
- Minimum Android: API 23
- Target Android: API 36
- Current native feature build: version 2.2.0 / version code 5 (the latest CI build may contain a newer development revision)

## Native modules implemented on the development branch

### Patient app
- Patient registration, patient sign-in and separate administrator sign-in.
- Session persistence encrypted with Android Keystore.
- Patient dashboard and profile name/phone updates.
- Password change and secure reset-link request.
- Eye check-up booking, date selection and live time-slot availability using the existing API.
- Patient appointment history.
- Patient clinical records and prescription viewer.
- Invoice history and LUMIVISION Rewards membership/points history.
- Native eyewear catalogue with search, category filter, wishlist, shopping bag and order history.
- COD order placement through the existing `/api/orders` endpoint.
- Clinic service information, phone/WhatsApp contact, map directions, newsletter subscription and customer support chat.
- Privacy, terms, shipping and returns links to the published website.
- The AI assistant currently opens the existing website assistant; it is not yet a fully native AI module.

### Clinic administrator
- Separate admin-only dashboard and role-checked workspace.
- Appointment list, status changes, rescheduling, confirmation email action and blocked clinic slots.
- Patient directory, patient timeline and encrypted clinical-record entry.
- Patient consent recording.
- Optical product create/edit/deactivate.
- Supplier management and stock movement ledger.
- Optical order status and fulfilment management.
- Invoice creation and payment recording.
- Analytics, appointment health, notification history/send, customer support inbox, follow-up list, audit log, security events and backup history.

## Existing backend and data protection
- Do not create or migrate to a new patient database.
- Do not modify production D1 schema from the Android app.
- Existing API session cookie is stored encrypted by Android Keystore.
- API requests include the production Origin header expected by the existing same-origin write guard.
- Clinical records continue to be encrypted and decrypted by the existing server-side `PATIENT_RECORDS_KEY`; the mobile app does not receive that key.
- Admin-only screens are shown only to an authenticated user whose server-returned role is `admin`. The API remains the authorization boundary.
- The native build branch must not be merged/deployed without user approval and acceptance testing.

## Known feature-parity work still pending
- Native Razorpay SDK integration and server-verified online payment flow. COD ordering is available; the native app must not mark an online payment as paid without server verification. The existing website checkout remains available for online payment.
- Native product-image upload and full-resolution catalogue image display.
- Full month/week visual appointment calendar.
- Native rendering/export of invoice and prescription PDFs.
- Native account-deletion flow and related in-app privacy controls (the existing website remains available for account deletion).
- A fully native AI assistant; the current entry opens the website assistant.
- End-to-end regression tests on real Android devices for every patient/admin workflow and all permission boundaries.

## CI build
GitHub Actions workflow: `.github/workflows/android-app.yml`.
It builds a signed APK artifact `lumivision-android-apk` and an AAB artifact `lumivision-android-aab` when the signing secrets are configured.

Never commit or expose the Android keystore, passwords or signing secrets. Keep a secure backup of the release keystore. A development artifact is not a production release until device testing and release approval are complete.
