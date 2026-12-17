# BudgetBook

A private, offline-first personal finance app for iPhone (installed from Safari as a PWA), desktop and Android. Amounts default to Pakistani Rupees, shown as **Rs. 125,000.00**.

- **Double-entry ledger.** Every transaction is a set of lines that add up to zero. Only lines that land in an income or expense category count as income or spending, so transfers, credit card payments and loan principal can never be counted twice or as income.
- **Balances are derived, never stored.** They are always the sum of the ledger, so they cannot drift.
- **Local first.** Everything you enter is saved on the device (IndexedDB) and synced to Supabase when there is a connection. Conflicts are never resolved silently.
- **Private.** Row Level Security on every table, writes only through validated database functions, and no full account numbers, card numbers, CVVs or banking passwords are ever stored.

Architecture and the full plan: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Going live: [docs/RELEASE.md](docs/RELEASE.md). Security review: [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md). Real-iPhone checks: [docs/IPHONE-TEST-CHECKLIST.md](docs/IPHONE-TEST-CHECKLIST.md).

## Status

| Phase | Scope | State |
| --- | --- | --- |
| 1 | Architecture | Approved |
| 2 | Project setup, Supabase schema and security, auth, offline data layer and sync engine, PWA | Done |
| 3 | Dashboard, navigation, Quick Add, light and dark mode | Done |
| 4 | Bank accounts, cash wallets and credit cards | Done |
| 5 | Income, expenses, transfers, transaction history, custom categories, receipts | Done |
| 6 | Monthly budgets with alerts, recurring transactions, push reminders | Done |
| 7 | Reports and analytics with PDF, Excel and CSV exports | Done |
| 8 | Offline and sync hardening: conflicts resolved in the Sync Center, retry with backoff, sign in again without losing changes | Done |
| 9 | Security review, financial calculation tests, phone and iPad layout tests, backup and restore, app lock with Face ID, CSV statement import, release guide | **This release** |

## Tech stack

Next.js 16 (static export, client-rendered) · TypeScript · Tailwind CSS 4 · shadcn/ui · Lucide · Dexie (IndexedDB) · Supabase (Postgres, Auth, RLS, Storage) · Serwist service worker · Vitest · pgTAP · Playwright.

---

## Set up on Windows

You need about 20 minutes the first time.

### 1. Install the tools

1. **Git for Windows**: <https://git-scm.com/download/win>. Keep the default "Checkout as-is, commit Unix-style line endings" option if offered.
2. **Node.js 22 LTS or newer**: <https://nodejs.org>.
3. **pnpm**: open PowerShell and run
   ```powershell
   corepack enable
   corepack prepare pnpm@10.28.0 --activate
   ```
4. **Docker Desktop** with the **WSL 2** backend: <https://www.docker.com/products/docker-desktop/>. Start it once and wait until it says "Engine running". The local Supabase database runs inside Docker.
5. **VS Code** (recommended) with the ESLint and Tailwind CSS IntelliSense extensions.

### 2. Get the code and install

```powershell
git clone https://github.com/rashadqamar36/BudgetBook.git
cd BudgetBook
pnpm install
```

The Supabase CLI is installed as a project dependency, so `pnpm exec supabase ...` works without a separate install.

### 3. Start a local Supabase

```powershell
pnpm db:start
```

The first run downloads the Docker images (a few minutes). When it finishes it prints the local **API URL** and the **Publishable key** (older CLI versions call it the anon key). All migrations in `supabase/migrations` are applied automatically.

### 4. Configure the app

```powershell
copy .env.example .env.local
```

Open `.env.local` and paste the API URL and publishable key from step 3. Both values are public by design. **Never** put the `service_role` / secret key in this file or anywhere in the app.

### 5. Run it

```powershell
pnpm dev
```

Open <http://localhost:3000>, create an account with a username and 6-digit PIN, and you're in. Local emails, if any, appear in Mailpit at <http://127.0.0.1:54324>.

> The service worker is only active in production builds. To try offline mode locally run `pnpm build` then `pnpm start`, open <http://localhost:3000>, and use DevTools > Network > Offline.

### Useful scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Development server |
| `pnpm build` | Production build into `out/`, then builds the service worker |
| `pnpm start` | Serve the production build locally on port 3000 |
| `pnpm lint` / `pnpm typecheck` | ESLint and TypeScript checks |
| `pnpm test` | Unit tests: money, posting rules, dashboard figures, Quick Add validation, local database and sync engine |
| `pnpm db:test` | Database tests (pgTAP): ledger rules, RLS isolation, sync, idempotency, conflicts |
| `pnpm test:e2e` | End-to-end tests: offline sync, dashboard figures, and accounts and cards, each checked again after a round trip to the server (needs `pnpm build` and `pnpm db:start`; install browsers once with `pnpm exec playwright install chromium webkit`) |
| `pnpm db:reset` | Recreate the local database from the migrations |
| `pnpm pwa:assets` | Regenerate icons and iPhone splash screens from `assets/icon.svg` |

---

## Test on your iPhone (no Mac needed)

- **Preview deployments (recommended).** Every branch pushed to GitHub gets its own Vercel URL. Open it in Safari on the iPhone, tap **Share**, then **Add to Home Screen**.
- **Same Wi-Fi.** Service workers need HTTPS, so use `pnpm dev:https` (creates a local certificate) or a tunnel such as Cloudflare Tunnel, and open the HTTPS address on the phone.
- **Debugging.** Safari's Web Inspector needs a Mac. Instead, the WebKit tests in `pnpm test:e2e` run Safari's engine on Windows, and a real-device cloud service can be used for final checks.

Push reminders (Phase 6) need iOS 16.4 or later and the app added to the Home Screen.

---

## Deploy

Recommended: **Vercel** for the app, **Supabase Cloud** (region: *South Asia (Mumbai)*) for the database.

### Supabase (production)

1. Create two projects at <https://supabase.com/dashboard>: `budgetbook-staging` and `budgetbook-prod`. Use region **ap-south-1 (Mumbai)**. Save the database passwords in a password manager.
2. Apply the migrations:
   ```powershell
   pnpm exec supabase login
   pnpm exec supabase link --project-ref <your-project-ref>
   pnpm exec supabase db push --remote
   ```
3. In **Authentication > URL Configuration**, set the Site URL to your Vercel domain and add `https://<your-domain>/auth/callback/` to the redirect URLs.
4. Sign-in is a username and a 6-digit PIN (each username maps to an internal `@users.budgetbook.invalid` address that never gets mail). In **Authentication > Sign In / Providers > Email**, turn **Confirm email** off, set the minimum password length to 6 with no required characters, and leave leaked-password protection off. Keep **Authentication > Rate Limits** for sign-ins at 30 per 5 minutes per IP or lower.
5. Run **Advisors > Security** and confirm there are no warnings.
6. Consider the paid plan before storing real data: it adds daily backups and stops the project from pausing after a week of inactivity.

### Vercel

1. Import the GitHub repository at <https://vercel.com/new>. `vercel.json` already sets the build command, the `out` folder and the security headers (HSTS, CSP, frame blocking).
2. Add the environment variables `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (Production uses the prod project, Preview uses staging).
3. Deploy. Every pull request gets a preview URL.

### Reminders (Web Push, optional)

Without these steps everything works except notifications: due bills still show in the app. On iPhone, push works only in the app added to the Home Screen (iOS 16.4 or later).

1. Make a VAPID key pair once (PowerShell, in the project folder):
   ```powershell
   pnpm dlx web-push generate-vapid-keys
   ```
2. Add the **public** key to Vercel as `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and redeploy. The public key is safe in the browser.
3. Store the secrets in Supabase only (never in Vercel or the repository). Make `CRON_SECRET` a long random string, for example from a password manager:
   ```powershell
   pnpm exec supabase secrets set VAPID_PUBLIC_KEY=<public> VAPID_PRIVATE_KEY=<private> VAPID_SUBJECT=mailto:<your-email> CRON_SECRET=<random>
   pnpm exec supabase functions deploy send-reminders
   ```
4. Schedule it every 30 minutes: in **Integrations**, enable **Cron** and **Vault**, then run in the SQL editor (the secret is read from Vault, so it is not stored in the job):
   ```sql
   select vault.create_secret('<the same CRON_SECRET>', 'reminders_cron_secret');
   select cron.schedule('send-reminders', '*/30 * * * *', $$
     select net.http_post(
       url := 'https://<project-ref>.supabase.co/functions/v1/send-reminders',
       headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')),
       body := '{}'::jsonb)
   $$);
   ```
5. In the app: **Settings > Reminders > Turn on notifications**. Each reminder is sent once; the lead time (on the day to 14 days before) is a setting.

The app has no server code, so any static host (Cloudflare Pages, Netlify) also works; copy the headers from `vercel.json`.

---

## Inviting people (one-time links)

New accounts need an invite link. Each link makes exactly one account and then stops working, so a link forwarded to someone else is useless. The database enforces this on every sign-up (`supabase/migrations/20261216000100_invite_links.sql`), so it cannot be skipped by calling the Supabase API directly.

- The owner is the first account ever made (or, on an existing project, the oldest account). Only the owner sees **Settings > Invite someone**.
- Make a link there, optionally with a name and how long it lasts (1 to 30 days), then Share or Copy it. The link is shown only once.
- The list shows each link as Waiting, Used (with the username it made), Expired or Cancelled. Tap X to cancel a waiting link.
- A link only controls who can make an account. Someone who is given another person's username and PIN can still sign in as them.
- End-to-end tests make links with the server-only `invite_create_admin` function, so they need `SUPABASE_SERVICE_ROLE_KEY` set (from `supabase status -o env`).

## Security

- Only the public URL and publishable key ever reach the browser. CI fails if a secret-key pattern appears in the source or build.
- Every table has Row Level Security. Clients can only **read** their own rows; all **writes** go through `sync_push`, a database function that checks ownership, validates the ledger rules, and is idempotent.
- Composite foreign keys make it impossible to link a row to another user's account, even through a bug.
- The database rejects unbalanced or mis-shaped entries (for example a transfer that touches an expense category, or a card payment booked as an expense).
- Every financial change is recorded in an insert-only audit log.
- Signing out removes the local copy from the device.
- Push reminders are sent by an Edge Function that only a scheduled job holding `CRON_SECRET` can call. The VAPID private key and the service-role key live in Supabase secrets, never in the app. Reminder texts never include account numbers.
- Never store banking passwords, PINs, CVVs or full account or card numbers. The forms have no fields for them.

## Project structure

```text
src/
  app/            routes (Next.js App Router, static export)
  components/     ui/ (shadcn/ui primitives) and shared/ (shell, sync badge, ...)
  domain/         pure TypeScript accounting rules: money, posting rules, ids
  data/
    local/        Dexie database and the local write path (row + outbox in one transaction)
    sync/         sync engine: push outbox, pull changes, conflicts
    remote/       Supabase client and the sync transport
  features/       auth, settings, sync center, profile, reports (screen and PDF/Excel/CSV exports)
  sw/             service worker source
supabase/
  migrations/     schema, ledger rules, RLS, views, sync functions
  tests/          pgTAP database tests
tests/e2e/        Playwright end-to-end tests
scripts/          service worker build, icon and splash generation
```
