# Elite Booyah

Mobile-first Free Fire tournament app with Firebase Authentication, Firestore-backed matches and registrations, and an INR wallet with manually verified UPI deposits.

## Run locally

```bash
npm start
```

Open `http://localhost:3000`. To build and serve the production files:

```bash
npm run build
npm run start:prod
```

With blank Firebase settings the app runs in demo mode. Demo balances, schedules, team availability, sample ranks, and results are local preview data and are not real money or registrations.

## Configure Firebase and FamApp UPI

1. Create a Firebase project, register a web app, enable **Authentication → Email/Password**, create Firestore, and enable Firebase App Check with a reCAPTCHA v3 site key. Add the public web-app settings and site key to `firebase-config.js`.
2. Set `window.PAYMENT_CONFIG.upiId` to the UPI ID that is approved to receive your payments. This address is public. Do not put an app PIN, OTP, password, or banking credential in the app.
3. Install the Firebase CLI, select the project with `firebase use --add`, and install Cloud Function dependencies with `npm --prefix functions install`.
4. Deploy the backend, Firestore rules, and hosting:

   ```bash
   npm run build
   firebase deploy --only functions,firestore:rules,hosting
   ```

5. Create a Firebase Email/Password account for the tournament operator. Grant its UID the admin claim using Application Default Credentials (keep the service-account file outside this repository):

   ```bash
   GOOGLE_APPLICATION_CREDENTIALS="/absolute/path/to/admin-service-account.json" \
     npm --prefix functions run set-admin -- FIREBASE_AUTH_UID
   ```

   Sign out and back in to refresh the account claim. The Profile page then provides match scheduling and pending top-up approvals.

Cloud Functions run in `asia-south1` and require the Firebase Blaze plan. Players open a UPI payment link, pay using FamApp or another compatible UPI app, then submit the UPI transaction reference. The operator must independently verify each payment in their FamApp/bank account before approving it. Submitting a reference alone never credits coins. This is manual payment review, not a FamApp API integration or automatic bank verification.

## Wallet and match controls

**1 coin = ₹1.** Wallet and match amounts are stored in paise by the server, so coin balances and ₹ values stay aligned. Top-ups are limited to ₹100, ₹500, ₹1,000, ₹5,000, and ₹10,000. Existing demo balances are not migrated.

Only the server can approve a manual UPI top-up, credit the wallet, reserve a team, deduct entry fees, or create registrations. Firestore rules prevent clients from writing those records. Withdrawals and prize payouts are not enabled; they need additional business approval, identity/KYC controls, payout infrastructure, fraud handling, and legal review. Confirm that paid tournament entry and prizes are permitted in each intended jurisdiction before accepting live payments.

Match documents are created by the admin form. Match fields and team reservations are read-only to clients; callable Cloud Functions perform privileged writes. Match results/rankings are not yet published from an organizer workflow.
