# Wholesale App backend

The server behind the member app and the admin panel. It is a FastAPI program that talks to
a Supabase-hosted Postgres database and uses Supabase Auth for logins. No API call works
without a valid login (except `/health`).

All commands below are for **PowerShell**, run from the repository root (the folder that
contains `backend`). The same commands work in Git Bash if you use forward slashes
(`backend/.venv/Scripts/python ...`). No command here needs `&&` or a `VAR=value` prefix.

## 1. Set up Python once

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\python -m pip install -r backend\requirements-dev.txt -c backend\constraints.txt
```

Only the packages listed in `backend\approved-packages.txt` may be installed. Ask before adding
any new one.

## 2. The settings file

`backend\.env` holds the real keys and the database address. It is already filled in on this PC.
The template is `backend\.env.example`. **Never commit `backend\.env`, never paste it into a
chat, never send it to anyone.** It is ignored by git on purpose.

On your development PC `backend\.env` must contain `ENV=development`. If `ENV` is missing the
backend assumes it is running for real (production) and switches off the API docs and the demo
seed. That is deliberate, so a forgotten setting can never weaken security.

**Database encryption.** The database connection is always encrypted: without an `sslmode` in
`DATABASE_URL` the backend uses `sslmode=require`, and production refuses `sslmode=disable`,
`allow` or `prefer`. `require` does not check the server's certificate. Checking it
(`verify-full`) needs Supabase's own CA file, because the Supabase pooler's certificate is not
signed by a CA that Windows or Linux trust by default (tested on this PC: `verify-full` with the
system store fails). To turn it on, download the CA file from the Supabase dashboard (Database
settings, SSL configuration) and add `?sslmode=verify-full&sslrootcert=<path to the file>` to
`DATABASE_URL`. This is planned for the VPS set-up in Phase 5.

## 3. Create the tables (migrate)

```powershell
backend\.venv\Scripts\python -m alembic -c backend\alembic.ini upgrade head
backend\.venv\Scripts\python backend\scripts\db_status.py --expect-head
```

The second command prints one line such as `schema=public current=0002 head=0002 ...` and
fails if the database is behind. Migrations only ever move forward. Going backwards on the real
`public` schema is refused by design (only throwaway schemas named `test_...` can be
downgraded), so a slip cannot wipe the live tables. Never edit a migration that has already
been applied; add a new one instead.

**Upgrading the live database.** Run `check_supabase.py` (section 7) before and after the
upgrade, and both runs must end with `ALL CHECKS PASSED`:

```powershell
backend\.venv\Scripts\python backend\scripts\check_supabase.py --allow-pending-upgrade
backend\.venv\Scripts\python -m alembic -c backend\alembic.ini upgrade head
backend\.venv\Scripts\python backend\scripts\check_supabase.py
```

Only the "before" run uses `--allow-pending-upgrade`. With that flag, a live schema behind the
code is an `INFO db_lockdown: ... upgrade pending` line instead of a failure. The "after" run
has no flag, so a skipped or half-done upgrade fails.

**Migration 0006 (`member_notifications`) is pending on the live database.** It is tested on
throwaway `test_` schemas only. The orchestrator applies it live only after the owner's OK, with
`check_supabase.py --allow-pending-upgrade` before, `alembic upgrade head`, and `check_supabase.py`
after (the three commands above). Until then `check_supabase.py` reports the live database as
behind head, which is expected.

All 17 tables are locked against Supabase's public REST API: row level security is on, there
are no policies and no access is granted to the `anon`, `authenticated` or `service_role`
roles. Only this backend (which connects as the table owner) can read or write them.
The lock-down check (`backend\app\core\dbsecurity.py`, run by the tests and by
`check_supabase.py`) also refuses any view, materialized view or foreign table, any
column-level grant, any function the API roles can execute, and any default privileges (from
any role, for the schema or for all schemas) that would hand new objects to them. The only
exception is Supabase's own `supabase_admin` role: its default privileges in `public` cannot be
changed by our database user, so `check_supabase.py` skips them (anything it creates is still
caught by the object checks).

## 4. Load the demo data (seed)

```powershell
backend\.venv\Scripts\python backend\scripts\seed.py
```

This adds the 11 categories, the 16 demo products, the shop settings and two accounts:
`ramesh` (a demo member) and `admin`. Both must change their password at first sign-in.
Running it again is safe: it only adds what is missing and never changes a password.

**Where the passwords go.** Each generated password is written to a file outside the project:

```powershell
notepad $env:USERPROFILE\.wholesale-app\initial-passwords.txt
```

(In File Explorer: `%USERPROFILE%\.wholesale-app\initial-passwords.txt`.) The program never
prints a password on screen. The file has one line per event: date and time, a label, the
account e-mail and, for PENDING lines only, the password.

- `PENDING` is written **before** the account is created, so a crash cannot leave an account
  with a password nobody knows. A PENDING line is only valid once a later `CREATED`, `LINKED`
  or `RESET` line for the same e-mail confirms it.
- `CREATED` means the account and its profile were saved.
- `LINKED` means the account already existed from an interrupted run and its profile was
  added now.
- `RESET` means a lost password was replaced (see below).

Save both passwords in your password manager, then delete the file.

**If a run stopped half-way** (you see a PENDING line but no later CREATED or LINKED line for
that e-mail): run the seed again. It links any account that was already created. When the
re-run adds a `LINKED` line, the newest PENDING password for that e-mail is the valid one.

**If a password is lost:**

```powershell
backend\.venv\Scripts\python backend\scripts\seed.py --reset-password ramesh
```

This first marks the account "must change password" (saved before anything else), then records
a new PENDING password, sets it on the account and adds a RESET line. If setting the password
fails, the account keeps its old password and only has to choose a new one at next sign-in. (From Phase 2 the admin panel's member reset does the
same for members.) Both seed commands refuse to run when `ENV=production`.

You can choose the passwords yourself by setting `SEED_ADMIN_PASSWORD` and
`SEED_MEMBER_TEMP_PASSWORD` in `backend\.env`; nothing is then written for them.

## 5. Run the API

```powershell
backend\.venv\Scripts\python -m uvicorn app.main:create_app --factory --app-dir backend --port 8000
```

Open `http://localhost:8000/health` in a browser. It shows `{"status":"ok"}`. Every API
address that needs a login (for example `/me`) answers `401` without a valid login. Stop the server with Ctrl+C.

### Changing a password: `POST /me/password` (contract for the apps)

Request body (JSON), sent with the member's `Authorization: Bearer <access token>`:

```json
{"current_password": "<the password they signed in with>", "new_password": "<10 to 72 bytes>"}
```

The current password is checked first with a real sign-in for the caller's own account, so a
stolen access token alone can never change a password. Then the password is replaced, the
"must change password" flag is cleared, and every **other** session of the account is signed
out (their refresh tokens are revoked). The session that made the change keeps working.
Access tokens that were already handed out elsewhere stay valid until they expire (Supabase
access tokens are self-contained and live at most the project's JWT expiry, 1 hour by default).

| Status | `code` | Meaning for the app |
|---|---|---|
| 204 | (no body) | Changed. Keep the current session. |
| 401 | `not_authenticated` / `invalid_token` | Sign in again. |
| 403 | `account_inactive` | The account is disabled. |
| 403 | `invalid_current_password` | The current password is wrong. Ask again. |
| 422 | `validation_error` | A field is missing, or a password is too short or too long. |
| 422 | `password_unchanged` | The new password is the same as the current one. |
| 422 | `weak_password` | Supabase's password policy refused the new password. |
| 429 | `rate_limited` | Too many attempts (5 per minute per user by default). Wait. |
| 502 | `password_update_failed` | The auth service failed. Nothing changed; try later. |

Every other route answers `403 password_change_required` until a member who was given a
temporary password has changed it.

### In-app notifications (member inbox)

Members only (an admin gets `403`, no token gets `401`, and a member who must still change a
temporary password gets `403 password_change_required`). Every query is the caller's own rows. The
default rate limit applies; there is no public route.

| Route | Answer |
|---|---|
| `GET /me/notifications?limit=&before=` | `{"items": [...], "unread_count": 3, "next_before": "<id>" or null}`, newest first. `limit` is 1 to 50 (default 20). `before` is the id of the last row already shown; an id that is not the caller's gives `404`. |
| `GET /me/notifications/unread-count` | `{"unread_count": 3}` for the bell badge. |
| `POST /me/notifications/read` | Body `{"ids": ["<id>", ...]}` (1 to 100 ids) marks those rows read; `{}` marks all of the caller's rows read. Answers `{"unread_count": n}`. Any id that is not the caller's, or does not exist, answers `404` and changes nothing. An empty `ids` list, more than 100 ids, or an unknown field answers `422`. |

Each item is `{id, kind, title, body, order_id, created_at, read_at}`; `kind` is `order_status`,
`payment` or `account`, and `read_at` is `null` while unread.

A row is written, in the same database commit as the event, when: the shop confirms, packs,
dispatches, delivers or cancels the member's order; an unpaid online order expires; a payment is
received (Razorpay, or recorded by the shop); a refund is recorded (by the shop, or a full refund
from the Razorpay webhook); or the shop switches "Pay later on credit" on or off for the member.
No row is written for the member's own cancel, a failed Razorpay attempt, a late or duplicate
payment, a partial refund, a replayed webhook, or a credit switch that changes nothing.

### Rate limits

`RATE_LIMIT_DEFAULT` (for example `120/minute`) and `RATE_LIMIT_PASSWORD` (one rate, for
example `5/minute`) are checked at startup: a typo stops the API from starting. If the
rate-limit storage itself fails, every route answers `503 rate_limit_unavailable` (fail
closed: no unthrottled password guessing) except `GET /health`, which still answers 200 so the
process is not restarted for it.

The counters live in the API process's memory (`RATE_LIMIT_STORAGE_URI=memory://`), so run the
API as a **single** uvicorn worker (the default; do not add `--workers`). With several workers
every client would get the limits once per worker. A shared store is a Phase 5 task. The
password limit is counted per client address and user.

## 6. Run the tests

```powershell
backend\.venv\Scripts\python -m pytest backend\tests -q
```

Database tests create a throwaway schema named `test_<number>_<hex>` in the same database,
run in it and delete it afterwards. They never touch the real `public` tables. Use `--no-db`
to run only the offline tests, or `--require-db` to make a missing database a failure instead
of a skip.

## 7. Check the live Supabase project

```powershell
backend\.venv\Scripts\python backend\scripts\check_supabase.py
```

It prints one `PASS` or `FAIL` line per check and ends with `ALL CHECKS PASSED`. It confirms
that sign-ups and anonymous sign-ins are off, the keys and the Admin API work, a real login
token is accepted (and a damaged one refused), the REST API shows no table data, every table is
locked down and the demo data is present. It never prints a key or a password. If `ramesh` has
changed his first password, the last check prints an `INFO` line instead of failing.

It also FAILS when the live database is behind the newest migration in the code, because the
API then breaks with server errors. The only exception is the run just before a live upgrade,
which passes `--allow-pending-upgrade` (see section 3). The flag must be typed in full.

## 8. Offline mode (no internet, no Supabase)

For work without Supabase, set `AUTH_MODE=local` and `ENV=development` in `backend\.env`
(local mode is refused in production). Then:

```powershell
backend\.venv\Scripts\python backend\scripts\local_auth.py gen-keys
backend\.venv\Scripts\python backend\scripts\local_auth.py mint ramesh
```

`gen-keys` creates a local signing key and key set (it refuses to overwrite them without
`--force`). `mint` asks for the account's password and prints a bearer token for the local API.

## Razorpay (test mode)

Online payment works with Razorpay's **Test mode**: no real money moves, and nothing here costs
anything. Until the keys are in place, the Pay button in the app says "Online payment is not set up
yet" and the order stays saved, so nothing breaks.

1. **Make a free Razorpay account** at razorpay.com and stay in **Test mode** (the switch at the top
   of the dashboard). You do not need to finish the business verification for test mode.
2. **Copy the test keys.** In the dashboard open Account & Settings, then API Keys, and generate a
   test key. You get a **key id** (it starts with `rzp_test_`) and a **key secret** (shown once).
3. **Put them in `backend\.env`**, and nowhere else:

   ```text
   RAZORPAY_KEY_ID=<the key id>
   RAZORPAY_KEY_SECRET=<the key secret>
   RAZORPAY_WEBHOOK_SECRET=<a secret you make up in step 5>
   ```

   Never paste the secret into a chat, a README, the app or the admin panel. `backend\.env` is ignored
   by git on purpose. Restart the API after changing it.
4. **Switch on automatic capture.** In the dashboard open Account & Settings, then Payment
   Capture, and choose automatic capture. Razorpay then takes the money as soon as the bank
   approves it, and the order shows as paid without anyone clicking anything.
5. **Create the webhook.** In the dashboard open Account & Settings, then Webhooks, add a new
   webhook, and fill in:
   - **URL:** your public address plus `/webhooks/razorpay` (see the next step).
   - **Secret:** type a long secret of your own, then put the same text in `RAZORPAY_WEBHOOK_SECRET`.
   - **Events:** `payment.captured`, `order.paid`, `payment.failed` and `refund.processed`.
6. **Give the webhook a public address.** Razorpay's servers must be able to reach your API, and
   your PC is not on the internet. For tests on this PC use a free tunnel that forwards to port 8000
   (for example the free Cloudflare Tunnel `cloudflared tunnel --url http://localhost:8000`, or
   ngrok), and use the address it prints as the webhook URL. The tunnel address changes each time
   you start it, so update the webhook when it does. On the real server (Phase 5) the VPS address
   takes its place. Without a webhook the app still finds out about a payment when the member
   comes back from the payment page, but the webhook is what makes it certain.
7. **Business details for invoices.** In the admin panel open Settings and fill in the legal
   name, the GSTIN, the address and the state. Paying works without them, but an invoice cannot
   be printed until all four are filled in; the PDF then says "Add your business details in
   Settings to print invoices", and the Dashboard shows a warning.

How it behaves, so nothing surprises you:

- **Test card:** `4100 2800 0000 1007` with any CVV and any future expiry. Razorpay's test bank
  page asks for a one-time password: type any number of 4 or more digits (shorter ones make the
  payment fail on purpose).
- **Payment timeout:** how long a member has to pay an online order is a setting (Settings in the
  admin panel, "payment timeout", 10 minutes to 24 hours). An online order that is still unpaid
  after that is **cancelled automatically** and its stock goes back on the shelf. A payment that
  arrives after the cancel is shown under "Payments to review" until you mark it refunded.
- **Refunds** are never sent to Razorpay from this app. Refund the customer in the Razorpay
  dashboard, then press "Mark refunded" on the order in the admin panel so the books match.
- **Orders on credit** need the "Allow pay later on credit" switch turned on for that member
  (Members, open the member). They are invoiced when you confirm the order, and you press "Mark
  paid (offline)" on the order when the money arrives.
- `PAYMENT_SESSION_MINUTES`, `RATE_LIMIT_PAYMENT_PAGE`, `EXPIRY_SWEEP_SECONDS` and `INVOICE_ROOT`
  are optional and explained in `backend\.env.example`.
