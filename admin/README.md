# Admin panel

The web panel the shop owner and staff use to manage members, products, stock and business details.
It talks to the API (FastAPI) and signs in through Supabase. Run every command below from the
project folder (`D:\WholesaleApp`), in PowerShell.

## Run it on your computer

1. One time only: create the panel's settings file. This copies only the public Supabase address
   and the public key. It never copies a secret key and never shows any value.

   ```powershell
   backend\.venv\Scripts\python backend\scripts\write_admin_env.py
   ```

   It should print `Wrote admin/.env.local (3 values, not shown)` and
   `ADMIN_ORIGIN is http://localhost:5173: yes`. If it says `REFUSED`, nothing was written; read the
   reason and ask for help. The file `admin/.env.local` stays on your computer and is never committed.

2. Start the API (leave this window open):

   ```powershell
   backend\.venv\Scripts\python -m uvicorn app.main:create_app --factory --app-dir backend --port 8000
   ```

3. In a second PowerShell window, start the panel:

   ```powershell
   npm --prefix admin run dev
   ```

4. Open http://localhost:5173 in your browser and sign in with your admin username and password.
   The first time, you are asked to choose a new password.

## Checks

Run these before saying a change is done. Each one must finish without an error.

```powershell
npm --prefix admin run lint
npm --prefix admin run test
npm --prefix admin run build
npm --prefix admin run check:secrets
npm --prefix admin run check:approved
```

- `check:secrets` looks inside the built panel (`admin/dist`, so run `build` first) for anything that
  belongs to a server secret. It must print `no secrets found`.
- `check:approved` confirms that only the packages you approved are installed. It must print
  `approved: ok`.

## Adding a package

Do not add any npm package without the owner's approval first. Approved packages are listed in
`.planning/phases/02-catalogue-stock-admin-panel/02-APPROVALS.md`. Installs are set up to use exact
versions and to skip install scripts (`admin/.npmrc`).

## If the session ends while you are editing

The panel keeps your form open and asks you to sign in again, then saves once. Nothing you typed is
lost. "Log out without saving" gives the edits up.
