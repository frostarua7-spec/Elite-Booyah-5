# Elite Booyah

Mobile-first Free Fire tournament app with Firebase Authentication, Firestore-backed matches and registrations, a server-authoritative INR wallet, and Razorpay checkout.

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

## Configure Firebase and Razorpay

1. Create a Firebase project, register a web app, enable **Authentication → Email/Password**, create Firestore, and enable Firebase App Check with a reCAPTCHA v3 site key. Add the public web-app settings and site key to `firebase-config.js`.
2. Install the Firebase CLI, select the project with `firebase use --add`, and install the Cloud Function dependencies with `npm --prefix functions install`.
3. Use a Razorpay merchant account approved for the intended tournament and payment activity. Start with Razorpay **Test Mode**. Set the server-only credentials through Firebase Secret Manager prompts:

   ```bash
   firebase functions:secrets:set RAZORPAY_KEY_ID
   firebase functions:secrets:set RAZORPAY_KEY_SECRET
   firebase functions:secrets:set RAZORPAY_WEBHOOK_SECRET
   ```

4. Deploy the backend, Firestore rules, and hosting:

   ```bash
   npm run build
   firebase deploy --only functions,firestore:rules,hosting
   ```

5. In Razorpay, register the deployed `razorpayWebhook` function URL for the `payment.captured` event, using the same webhook secret set above. Confirm UPI is enabled for the merchant account.
6. Create a Firebase Email/Password account for the tournament operator. Grant its UID the admin claim using Application Default Credentials (keep the service-account file outside this repository):

   ```bash
   GOOGLE_APPLICATION_CREDENTIALS="/absolute/path/to/admin-service-account.json" \
     npm --prefix functions run set-admin -- FIREBASE_AUTH_UID
   ```

   Sign out and back in to refresh the account claim. The Profile page then provides the match-scheduling form.

Cloud Functions run in `asia-south1` and require the Firebase Blaze plan. Test the full payment flow in Razorpay Test Mode before enabling live credentials. Never put Razorpay secrets or service-account credentials in `firebase-config.js`, browser code, Git, or chat.

## Wallet and match controls

Razorpay top-ups are limited to ₹100, ₹500, ₹1,000, ₹5,000, and ₹10,000. The server verifies payment signatures and captured payment details, credits the INR wallet once, and records an immutable transaction. Joining a match checks the wallet balance and reserves the selected team in a Firestore transaction; the browser cannot write wallet balances, team reservations, or registrations directly. Existing demo balances are not migrated.

Withdrawals and prize payouts are intentionally not enabled. They need additional business approval, identity/KYC controls, payout infrastructure, fraud handling, and legal review. Confirm that paid tournament entry and prizes are permitted in each intended jurisdiction and approved by the payment provider before accepting live payments.

Firestore match documents are created by the admin form. Match fields and team reservations are read-only to clients; callable Cloud Functions perform privileged writes. Match results/rankings are not yet published from an organizer workflow.
