# LUMIVISION Android app — Google Play release

This Android project is a Trusted Web Activity (TWA) shell for the official LUMIVISION website. It keeps the website and Cloudflare Pages Functions/D1 backend as the single source of truth. Patient and administrator authentication remain on the existing website; the Android app does not create a second patient database.

## App identity
- Display name: LUMIVISION
- Android application ID: `in.lumivision.app`
- Website origin: `https://lumivision.in`
- Minimum Android: API 23
- Target Android: API 36 (Google Play requirement for new apps from 31 August 2026)

## Required before Play Store publication
1. Deploy the PWA manifest, service worker and icon files to the production website.
2. Build a signed release AAB using a private upload key. Never commit the keystore or passwords.
3. Add the SHA-256 fingerprint of the Play App Signing certificate (and upload certificate where required) to `https://lumivision.in/.well-known/assetlinks.json`. The Digital Asset Links statement must use package name `in.lumivision.app` and relation `delegate_permission/common.handle_all_urls`.
4. Verify the TWA association with Google's Digital Asset Links verification tool. Without a valid association, Chrome displays browser UI rather than a verified full-screen TWA.
5. Test sign-up, sign-in, patient appointments, admin login, calendar, WhatsApp/call links, external links, offline fallback and Android back navigation on real devices.
6. Complete Play Console app content, privacy policy, Data safety, healthcare declarations where applicable, screenshots, icon, feature graphic and store listing. A website wrapper alone is not a guarantee of Play approval; the app must meet Play's functionality and user-experience policies.

## Signing
The workflow creates an unsigned AAB until all four GitHub Actions repository secrets are configured. To enable signing:
1. On a trusted computer, generate an upload key with: keytool -genkeypair -v -keystore lumivision-upload.jks -alias lumivision-upload -keyalg RSA -keysize 4096 -validity 10000 -storetype JKS.
2. Back up the keystore and passwords in a password manager. Never commit the keystore or send it in chat.
3. Convert the keystore to Base64 and add these repository secrets under GitHub → Settings → Secrets and variables → Actions: ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, and ANDROID_KEY_PASSWORD.
4. Run the Android workflow again. When all four secrets exist, the release AAB is signed; otherwise it remains an unsigned build artifact.
5. After creating the Play Console app and enrolling in Play App Signing, copy the App signing key certificate SHA-256 from Play Console → App integrity into the website's Digital Asset Links statement. The upload certificate fingerprint is not a substitute for the Play app-signing certificate on production installs.
6. Keep a secure offline backup of the upload keystore. Losing it can prevent future app updates unless you use the Play Console upload-key reset process.

## Privacy and caching
The service worker uses network-first navigation and deliberately does not cache API, account, appointment, admin or patient responses. The app requires an internet connection for secure account and appointment access; the offline page contains no patient data.
