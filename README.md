# Elite Booyah

Mobile-first Free Fire tournament app with Supabase Authentication and PostgreSQL. Match registration, wallet debits, UPI top-up approval, and ledger writes are enforced by database transactions and protected functions.

## Set up Supabase

1. Create a Supabase project and open **SQL Editor**. Run the complete `supabase/schema.sql` file to create the tables, row-level security policies, signup trigger, and protected database functions.
2. In **Authentication → Providers**, enable Email. Configure the project Site URL and allowed redirect URLs for your deployed app.
3. Copy the project URL and public anon/publishable key from **Project Settings → API** into `supabase-config.js`:

   ```js
   window.SUPABASE_CONFIG = {
     url: "https://YOUR_PROJECT.supabase.co",
     anonKey: "YOUR_PUBLIC_ANON_KEY"
   };
   ```

   These browser settings are public. Never put a `service_role` key, database password, or other secret in the app or chat.
4. Set `window.PAYMENT_CONFIG.upiId` in the same file to the approved receiving UPI ID. This is public payment information, not a PIN or password.
5. Create an account in the app and confirm the email if confirmation is enabled. Promote the tournament operator in the Supabase SQL Editor, replacing the email with that operator's account email:

   ```sql
   update public.profiles
   set role = 'admin'
   where id = (select id from auth.users where email = 'operator@example.com');
   ```

   Sign out and back in. The Profile page then provides match scheduling and manual top-up approvals.

## Run and deploy

With blank Supabase settings, the app stays in local demo mode; simulated balances, schedules, and registrations are not real. Run locally with:

```bash
npm start
```

For static production files:

```bash
npm run build
```

The included `netlify.toml` configures Netlify to publish `dist`. Connect the repository to Netlify and deploy the branch; the Netlify site URL must also be added to Supabase's Site URL and redirect URL settings.

## Wallet and match controls

**1 coin = ₹1.** Wallet values are stored in paise. Top-ups are ₹100, ₹500, ₹1,000, ₹5,000, or ₹10,000. Existing demo balances are not migrated.

Players pay through a UPI link and submit the transaction reference. The operator must independently verify the payment in FamApp or the receiving bank account before approving it. This is manual review, not an official FamApp API integration or automated payment verification. Submitting a reference alone never credits coins.

Row-level security blocks clients from writing wallet balances, registrations, payment requests, or matches. Database functions perform privileged writes atomically and check the caller's authenticated user/admin role. Withdrawals and prize payouts are disabled; review applicable business, identity, fraud, and legal requirements before accepting live payments. Match results and rankings are not yet published from an organizer workflow.
