# Security review (Phase 9)

Reviewed against section 7, "Security strategy", of the approved architecture. Each control has the evidence that checks it. Automated evidence runs in CI on every pull request. Anything marked **You** is a setting in your Supabase or Vercel dashboard that the code cannot set for you; the steps are in [RELEASE.md](RELEASE.md).

## Findings fixed in this phase

| Finding | Risk | Fix | Proof |
| --- | --- | --- | --- |
| The public (`anon`) role still had grants on `reminder_log`, on every sequence, and on the four reporting views. RLS blocked every row, but the grants were not needed. | Low. Defence in depth only. | Revoked. Default privileges now give new tables, sequences and functions to nobody, so a future migration cannot reopen this by accident. | `supabase/migrations/20261201000100_security_hardening.sql`, `supabase/tests/database/security.test.sql` |
| `jspdf` and `fflate` had published vulnerabilities (PDF and Excel export). | Medium. Exports only, no user-supplied input reaches them. | Upgraded to jspdf 4.2.1, jspdf-autotable 5.0.9 and fflate 0.8.3. | `pnpm audit --prod --audit-level=high`, now a CI step |
| The iPad sidebar layout could make the page scroll sideways. | Usability. | Grid column is now `minmax(0, 1fr)`. | `tests/e2e/responsive-pwa.spec.ts` |

## Controls

| Area (section 7) | Control | Evidence | State |
| --- | --- | --- | --- |
| Secrets | Only the Supabase URL and the publishable key reach the browser. The service-role key, VAPID private key and `CRON_SECRET` live in Supabase secrets only. | `scripts/check-no-secrets.mjs` runs on `src` and the built `out` folder in CI. `.env.local` is git-ignored. | Done |
| Authentication | Email and password, at least 10 characters with lower case, upper case and digits. PKCE flow. | `supabase/config.jsonc` (local). | Done locally. **You:** turn on email confirmation and leaked-password protection in production. |
| Two-factor sign-in | Optional TOTP through Supabase MFA. | Not built in the app yet. | Not done. The app lock covers the "someone has my unlocked phone" case. TOTP can come in a later release. |
| Authorization | RLS on every table with `user_id = (select auth.uid())`. Composite foreign keys keep child rows with the same user. Clients have no direct write on any table. Writes go only through `security definer` functions with a fixed `search_path`. | `security.test.sql` checks all of it, including the exact list of functions a signed-in user may call. `ledger_sync_rls.test.sql` proves two users cannot see or change each other's rows. | Done |
| Input validation | The same rules run three times: in the form, in the domain layer (`src/domain/posting-rules.ts`), and in Postgres (`validate_entry`, check constraints, length limits, bounded integer amounts). | `ledger_sync_rls.test.sql`, `src/domain/__tests__`, the 300-ledger invariant test. | Done |
| Data minimisation | Account and card numbers: last 4 digits only. No CVV, expiry, PIN or banking password fields anywhere. | `security.test.sql` fails if a column named like `cvv`, `pin` or `password` ever appears. The forms have no such fields. | Done |
| Attachments | Private `receipts` bucket, path per user, MIME allow-list (JPEG, PNG, HEIC, PDF), 10 MB limit. Receipts are downloaded with the signed-in session and shown from memory, so no shareable link is ever made. | `security.test.sql` checks the bucket and its policies. | Done (stricter than the planned short-lived signed URLs) |
| App lock | Optional 4 to 6 digit PIN. Stored only on the device, as a PBKDF2-SHA256 hash with 210,000 iterations and a random 16-byte salt, and checked in constant time. Never synced. Trivial PINs such as 1234 and 0000 are refused. Locks on every start, after the chosen time away and after the chosen idle time. While locked, the app's screens are not rendered at all. After 5 wrong PINs the session on the device ends and the account password is needed. | `src/features/lock/__tests__/pin.test.ts`, `tests/e2e/app-lock.spec.ts` | Done |
| Biometric unlock | A passkey made on the device (WebAuthn platform authenticator, user verification required). Unlock only counts when the device reports that it verified the person. The passkey holds no name or email and is never sent to the server. As planned, this is a local gate on top of the signed-in session. | `tests/e2e/app-lock.spec.ts` (virtual authenticator) | Done. Check on a real iPhone, see [IPHONE-TEST-CHECKLIST.md](IPHONE-TEST-CHECKLIST.md). |
| Data on the device | IndexedDB, protected by iOS encryption while the phone is locked. Signing out wipes it. Nothing financial goes into `localStorage` or service-worker caches. | `tests/e2e/responsive-pwa.spec.ts` checks the cached files are only the app's screens. | Done. Signing out also clears the app lock, so set the PIN again after you sign back in. |
| Web hardening | HSTS, strict CSP (scripts from self only, connections only to Supabase), `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, a narrow Permissions-Policy. No third-party scripts or analytics. | `vercel.json` | Done. **You:** after the first deploy, check the headers with <https://securityheaders.com>. |
| CSV import | The file is read on the device and never uploaded. Control characters are stripped, text is cut to the column limits and kept as plain text. Every row goes through the same validated write path, and the database refuses a row imported twice. Exports neutralise cells that start with `=`, `+`, `-` or `@`. | `src/features/import/__tests__/import.test.ts`, `sync_conflicts.test.sql` (duplicate row refused), `tests/e2e/import-csv.spec.ts`, the export tests in `src/features/reports` | Done |
| Backup and restore | The JSON backup carries a SHA-256 checksum, so a damaged or edited file is refused. A backup restores only into an account with no data, through the same validated functions, so it cannot bypass the accounting rules. | `src/features/backup/__tests__/backup.test.ts`, `tests/e2e/backup-restore.spec.ts` (the Phase 9 gate: identical balances in a fresh account and on a second device) | Done. **You:** Supabase daily backups need the paid plan. |
| Audit | Insert-only `audit_log` of every financial change, with the device id. | `sync_conflicts.test.sql` | Done |
| Dependencies | Lockfile committed. `pnpm audit` blocks high and critical issues in CI. Dependabot opens weekly update PRs. | `.github/workflows/ci.yml`, `.github/dependabot.yml` | Done |
| Out of scope | No bank connections or screen-scraping. Manual entry and CSV import only. | None needed. | As agreed |

## What a review cannot prove from the code

- **Production settings.** Email confirmation, leaked-password protection, the Site URL and redirect URLs, and the Supabase Security Advisor. These are on the release checklist.
- **A real iPhone.** WebKit runs in CI, but Face ID, the Home Screen app, push and offline use on a real device are on the iPhone checklist.
- **Your phone itself.** The app lock does not replace a device passcode. Keep a passcode on the iPhone, because iOS encryption depends on it.
