# Setup Guide — Run WholesaleApp Locally (PC + Phone)

Step-by-step instructions to run the entire project (**Backend API**, **Admin Web Panel**, and **Member Mobile App**) on a Windows PC and an Android phone.

> **Security note:** Real `.env` files with API keys and passwords are intentionally kept off GitHub. You need your own free test accounts below (Supabase, Razorpay Test Mode, and a Gmail App Password).

---

## Prerequisites

- **Git**
- **Python 3.12**
- **Node.js 20+** (includes `npm`)
- **Android phone** with **Expo Go (SDK 58)** from the Play Store, connected to the **same Wi-Fi** as the PC

---

## Step 1 — Clone the Repository & Install Dependencies

Open **PowerShell** and run:

```powershell
git clone https://github.com/YBNARAENKATHIRESAN1608/WholesaleApp.git
cd WholesaleApp

# Backend Python dependencies
python -m venv backend\.venv
backend\.venv\Scripts\python -m pip install -r backend\requirements-dev.txt -c backend\constraints.txt

# Admin web panel & mobile app dependencies
npm --prefix admin install
npm --prefix mobile install
```

*(If the repository is private, ask the owner to add your GitHub username as a collaborator first.)*

---

## Step 2 — Create `backend\.env`

Copy `backend\.env.example` to `backend\.env`:

```powershell
Copy-Item backend\.env.example backend\.env
```

Fill in these free test values in `backend\.env` (**never commit this file**):

1. **Supabase** (free project at [supabase.com](https://supabase.com)):
   - `SUPABASE_URL`, `SUPABASE_PROJECT_REF`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - `SUPABASE_JWKS_URL`, `SUPABASE_JWT_ISSUER`, `SUPABASE_JWT_AUDIENCE=authenticated`
   - `SUPABASE_DB_PASSWORD`
   - `DATABASE_URL` — use the **Session pooler** URL (port **`5432`**, not `6543`)
   - In Supabase Dashboard → **Authentication**, turn **off** public Sign-ups and Anonymous sign-ins.
2. **Razorpay Test Mode** (free account at [razorpay.com](https://razorpay.com), no KYC needed for Test Mode):
   - `RAZORPAY_KEY_ID` (starts with `rzp_test_`)
   - `RAZORPAY_KEY_SECRET`
   - `RAZORPAY_WEBHOOK_SECRET` (any long secret phrase you invent)
   - In Razorpay Dashboard → **Account & Settings → Payment Capture**, select **Automatic capture**.
3. **Gmail SMTP** (for order thank-you emails with GST invoice PDF attached):
   - Turn on **2-Step Verification** on a normal `@gmail.com` account.
   - Create a 16-letter App Password at `https://myaccount.google.com/apppasswords` (remove spaces when pasting).
   - Set:
     ```text
     SMTP_HOST=smtp.gmail.com
     SMTP_PORT=587
     SMTP_SECURITY=starttls
     SMTP_USERNAME=your-sender-email@gmail.com
     SMTP_PASSWORD=your16letterapppassword
     SMTP_FROM=your-sender-email@gmail.com
     ```
4. **App settings:**
   ```text
   ENV=development
   AUTH_MODE=supabase
   ADMIN_ORIGIN=http://localhost:5173
   ```

*(Optional: test Gmail once after saving `backend\.env`)*
```powershell
backend\.venv\Scripts\python backend\scripts\send_test_email.py --to your-email@gmail.com
```

---

## Step 3 — Set Up the Database & Demo Accounts

Run from the repository root (`WholesaleApp`):

```powershell
# Apply all database migrations (0001 to 0006)
backend\.venv\Scripts\python -m alembic -c backend\alembic.ini upgrade head

# Load demo categories, products, admin and ramesh accounts
backend\.venv\Scripts\python backend\scripts\seed.py

# Verify database security and setup
backend\.venv\Scripts\python backend\scripts\check_supabase.py
```

The generated initial passwords for `admin` and `ramesh` are written to:

```powershell
notepad $env:USERPROFILE\.wholesale-app\initial-passwords.txt
```

*(Both accounts must change their password on first sign-in.)*

---

## Step 4 — Generate Admin & Mobile Environment Files

These scripts copy **only** public values (Supabase URL, public key, and local API address) — no secrets:

```powershell
backend\.venv\Scripts\python backend\scripts\write_admin_env.py
backend\.venv\Scripts\python backend\scripts\write_mobile_env.py
```

*(Re-run `write_mobile_env.py` whenever the PC's Wi-Fi IP address changes.)*

---

## Step 5 — Run All 3 Servers (3 PowerShell Windows)

### Window 1 — Backend API
Use `--host 0.0.0.0` so your phone on the same Wi-Fi can reach it:

```powershell
backend\.venv\Scripts\python -m uvicorn app.main:create_app --factory --app-dir backend --host 0.0.0.0 --port 8000
```

Verify in a browser: `http://localhost:8000/health` → `{"status":"ok"}`.

### Window 2 — Admin Web Panel

```powershell
npm --prefix admin run dev
```

1. Open `http://localhost:5173` and sign in as `admin` (change password on first login).
2. Open **Settings** and enter shop details (legal name, GSTIN, address with 6-digit PIN, state, alert email) so GST invoices can print.
3. Open **Members → `ramesh`** and enter a test email address to receive thank-you + GST invoice PDF emails.

### Window 3 — Member Phone App

```powershell
npm --prefix mobile start
```

Scan the QR code with **Expo Go (SDK 58)** on your Android phone and sign in as `ramesh`.

> **If your phone cannot reach the PC:** Ensure your Wi-Fi profile is set to **Private** in Windows Settings, then allow ports `8000` and `8081` in an Administrator PowerShell:
> ```powershell
> netsh advfirewall firewall add rule name="Wholesale API 8000" dir=in action=allow protocol=TCP localport=8000 profile=private
> netsh advfirewall firewall add rule name="Wholesale Expo 8081" dir=in action=allow protocol=TCP localport=8081 profile=private
> ```
> Check from your phone's browser: `http://<PC-IPv4-address>:8000/health` should show `{"status":"ok"}`.

---

## Step 6 — What to Test

- **Admin Panel:** Dashboard, Products, Categories, Stock adjustments, CSV import/export, Members (credit switch + Email field), Account requests, Orders, GST invoice PDF download, Promotions (banners & featured), Audit log, Settings.
- **Phone App:** Home (banners, product of the day, featured), Notification bell, Browse/Search, Cart, Checkout (online or pay-later on credit), My orders with Re-order button, Invoice PDF share, Account request form.
- **Razorpay Test Payment:**
  - Test card: **`4100 2800 0000 1007`**, any future expiry, any 3-digit CVV.
  - On Razorpay's test simulation page, choose **Success** (marks order **Paid**, generates GST invoice, sends thank-you email with PDF attached) or **Failure** (shows **Payment failed** with **Try payment again**).
  - Closing checkout without paying leaves the order payable until the timeout expires.
  - *(Note: In Expo Go, close the Razorpay browser tab manually with X / Back after paying — the app syncs the payment status directly from Razorpay.)*

---

## Automated Checks (Optional)

```powershell
# Backend
backend\.venv\Scripts\python -m ruff check backend
backend\.venv\Scripts\python -m pytest backend\tests -q

# Admin
npm --prefix admin run lint
npm --prefix admin run test
npm --prefix admin run build
npm --prefix admin run check:secrets

# Mobile
npm --prefix mobile run typecheck
npm --prefix mobile run lint
npm --prefix mobile run test
```

---

## Notes — Deferred to Phase 5 (Not Part of Local Review)

- Production deployment (VPS, domain, HTTPS, backups, live Razorpay keys, real webhook URL).
- Android standalone/dev build with Expo account (required for remote push notifications; Expo Go does not support them).
- Final app name / package ID (`Wholesale` / `com.wholesaleapp.member` are placeholders).
