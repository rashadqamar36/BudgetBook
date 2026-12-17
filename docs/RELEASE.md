# Going live

These are the steps only you can do, because they use your Supabase and Vercel accounts. Do them on staging first, check it on your iPhone, then repeat on production. Everything runs from PowerShell on Windows. No Mac is needed.

Allow about an hour the first time.

## 1. Before you start

- [ ] All checks are green on the pull requests, and you have merged them in order: #1, #2, and so on up to the Phase 9 PR.
- [ ] You have a password manager open. You will save two database passwords and a few keys.

## 2. Supabase: staging, then production

Follow **Deploy > Supabase** in the [README](../README.md#supabase-production) for each project: create it in **Mumbai (ap-south-1)**, then `supabase link` and `supabase db push --remote`. Migrations only move forward. `db push` applies the ones the project does not have yet, in order.

Then, in the Supabase dashboard of each project:

- [ ] **Authentication > URL Configuration:** set the Site URL to the app's address. Add `https://<address>/auth/callback/` to the redirect URLs. For staging, also add `https://*-<your-vercel-team>.vercel.app/auth/callback/` so preview URLs work.
- [ ] **Authentication > Sign In / Providers > Email:** turn **Confirm email** off. BudgetBook signs in with a username and a 6-digit PIN, and the username's internal address can never receive mail.
- [ ] Same section: **Minimum password length** 6, **Password requirements** "No required characters", and **leaked password protection** off (it would reject almost every 6-digit PIN).
- [ ] **Authentication > Rate Limits:** keep "sign-ups and sign-ins" at 30 per 5 minutes per IP or lower. This is what slows down anyone guessing PINs.
- [ ] **Storage:** check that the `receipts` bucket exists and is **private**. The migrations create it.
- [ ] **Advisors > Security Advisor:** run it and confirm there are no errors. Warnings about the `pg_net` or `pg_cron` extensions living in `public` can be ignored if you did not turn reminders on.
- [ ] **Production only:** choose the plan. The paid plan adds daily backups and stops the project from pausing after a week without use. Your in-app backups (step 6) are the extra copy either way.

Optional: push reminders. Follow **Reminders** in the README for each project.

## 3. Vercel

Follow **Deploy > Vercel** in the README. Use the staging keys for **Preview** and the production keys for **Production**. Only these variables go into Vercel:

| Variable | Where it comes from |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase > Project Settings > API |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Same page. The **publishable** (or anon) key, never the secret or service-role key. |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Only if you set up reminders. The public half only. |

To use your own domain, add it in **Vercel > Project > Settings > Domains**, then update the Site URL and redirect URL in Supabase to match.

## 4. Check the deployed site (5 minutes, from your PC)

- [ ] Open the address. You get the sign-in page over HTTPS with no browser warnings.
- [ ] Paste the address into <https://securityheaders.com>. It should score A or A+.
- [ ] Create an account with a username and PIN. You land on the dashboard straight away, with no email.
- [ ] Add a bank account with an opening balance, one expense, one transfer and one card payment. The dashboard figures match what you entered, and the transfer and card payment do not show up as income or spending.
- [ ] Open the same account in a second browser. The same transactions are there after a few seconds.

## 5. Check it on your iPhone

Go through [IPHONE-TEST-CHECKLIST.md](IPHONE-TEST-CHECKLIST.md). Do this on staging before production, and once more on production with a test account.

## 6. The backup and restore drill

Do this once on production before you rely on the app, and again every few months.

1. In your real account: **Settings > Backup and restore > Download backup**. Save the file somewhere safe, such as iCloud Drive or a USB stick.
2. Note the figures in **Reports > Balances**: net worth, and each account's balance.
3. Sign out. Create a new account with a different username.
4. **Settings > Backup and restore > Restore a backup**, and choose the file. It shows how many accounts and transactions it will add. Tap **Restore**.
5. **Reports > Balances** in the new account must match the figures from step 2 exactly. If one figure differs, stop and tell me, and do not delete anything.
6. When the figures match, remove the test account in **Supabase > Authentication > Users** (open the user, then **Delete user**). Its data goes with it.

The automated version of this drill runs in CI on every change (`tests/e2e/backup-restore.spec.ts`).

## 7. If something goes wrong

- **The app is broken after a deploy.** In **Vercel > Deployments**, open the last good deployment and choose **Promote to Production**. Data is not affected: it lives in Supabase.
- **A migration failed.** `db push` runs each migration in a transaction, so a failed one changes nothing. Send me the error text.
- **Data looks wrong.** Do not delete anything. Download a backup first, then tell me what you see. Every change is in the audit log with the device it came from.
- **Unsynced changes on a phone.** They stay in the outbox on that phone until it syncs. Signing in again after "Sign in again" keeps them. Signing out on purpose removes them, and the app warns you first.

## 8. Releasing a later version

1. Merge the pull request.
2. If it has a new file in `supabase/migrations`, run `supabase db push --remote` on staging, check it, then run it on production.
3. Vercel deploys the app by itself. Open the app on the iPhone: the new version loads the next time it starts.
