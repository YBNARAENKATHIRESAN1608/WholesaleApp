# Member app

The phone app the shops use to browse the catalogue, build a cart, place orders and follow them.
It talks to the API (FastAPI) and signs in through Supabase. Run every command below from the
project folder (`D:\WholesaleApp`), in PowerShell.

The app holds no secrets. It only knows three public values: the Supabase address, the Supabase
public key and the API address. They live in `mobile/.env.local`, which stays on your computer and is
never committed.

## Run it on your phone with Expo Go

Your phone and your computer must be on the same Wi-Fi network. A guest network that keeps devices
apart from each other will not work.

1. Start the API so that the phone can reach it (leave this window open):

   ```powershell
   backend\.venv\Scripts\python -m uvicorn app.main:create_app --factory --app-dir backend --host 0.0.0.0 --port 8000
   ```

2. One time only (and again whenever the computer gets a new Wi-Fi address): write the app's settings
   file. It copies only the three public values and never shows them.

   ```powershell
   backend\.venv\Scripts\python backend\scripts\write_mobile_env.py
   ```

   It should print `Wrote mobile/.env.local (3 values, not shown)`. If it prints `REFUSED`, nothing
   was written; read the reason and ask for help. If the computer has a VPN or several network
   adapters and the address it picked is wrong, give the address yourself, for example
   `--api-url http://192.168.1.20:8000`.

3. Let Windows allow the connections. The first time the API and the app start, Windows Firewall asks
   whether to allow them. Choose "Allow access" and tick **Private networks**. If the question never
   appeared or you closed it, open PowerShell as administrator and run these two lines once:

   ```powershell
   netsh advfirewall firewall add rule name="Wholesale API 8000" dir=in action=allow protocol=TCP localport=8000 profile=private
   netsh advfirewall firewall add rule name="Wholesale Expo 8081" dir=in action=allow protocol=TCP localport=8081 profile=private
   ```

   Your Wi-Fi network must be set to "Private" in Windows (Settings, Network and internet, Wi-Fi,
   your network, Network profile type).

4. Check that the phone can see the API. In the phone's browser open
   `http://<your-computer-ip>:8000/health`. It must show a short "ok" answer. Find the computer's
   address with `ipconfig` (the "IPv4 Address" of the Wi-Fi adapter). If this page does not open, the
   app will not work either; fix the firewall or the network first.

5. In a second PowerShell window, start the app server:

   ```powershell
   npm --prefix mobile start
   ```

6. On the phone, open Expo Go and scan the QR code. Expo Go must show **SDK 58**, and the project
   uses SDK 58. Install or update Expo Go from the Play Store; the SDK 58 Android build is Expo Go
   58.0.7 or newer. An Expo Go that shows a different SDK says "incompatible". If Expo Go asks you to
   sign in, make a free Expo account and sign in with it on the phone and on the computer.

   When the app server starts it may print a yellow list of "expected version" packages. This is
   expected: those versions are younger than the project's 14-day safety rule and are taken after the
   dates in the approvals record (`.planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md`).
   It does not stop the app.

7. Sign in with a member username and password. The first time, the app asks for a new password.

## What does not work in Expo Go

- **Push notifications.** Android Expo Go cannot receive them, so the app does not even ask. Nothing
  looks broken; there is simply no push. Push needs the development build (see "Owner actions").
- **E-mail** is sent by the API, not by the phone. It works once the e-mail settings are filled in
  (see "Owner actions").
- Online payment **does** work in Expo Go: the payment page opens inside the app, so no development
  build is needed (see "Paying with Razorpay test keys"). Only paying with a UPI app needs a real phone.

## Owner actions

These are things only you can do (accounts and keys). Nothing here is needed to try the app.

1. **E-mail for new-order alerts and account acceptances.** Pick a sender (a Gmail app password or a
   free Brevo SMTP key). Put the `SMTP_*` values into `backend/.env` yourself (never paste them into
   a chat or a file that is committed). Set the alert e-mail in Admin, Settings. Then check it:

   ```powershell
   backend\.venv\Scripts\python backend\scripts\send_test_email.py --to <your address>
   ```

   Until then e-mail is silently skipped and the Requests screen says "E-mail is not set up yet".

2. **Push notifications (development build).** You need a free Expo account, a Firebase project key
   for Android push (uploaded to Expo), and then:

   ```powershell
   npx eas-cli@27.11.0 login
   cd mobile
   npx eas-cli@27.11.0 init
   npx eas-cli@27.11.0 build --profile development --platform android
   ```

   `init` adds the project id to the app. Install the APK the build produces on your phone. This
   development build is not needed for online payment. The version 27.11.0 is the approved
   one; it is run only through `npx` and is never added to the project.

3. **Confirm the placeholders.** The app name is "Wholesale" and the Android package id is
   `com.wholesaleapp.member`. Both can still change until the first store upload. Please also confirm
   the real name and logo when you have them.

## How the app differs from prototype v5

Small changes, on purpose:

1. Buttons, the cart bar and the grey text use slightly darker colours, and the Delivered and
   Cancelled chips are a little darker, because the v5 colours are too faint to read in sunlight. The
   orange gradient, the logo and the cream background are unchanged.
2. The tab "Categories" is called "Browse" so that five tab names fit on a small phone.
3. All text is at least 14px (v5 used 10.5 to 12.5px).
4. There is no favourites heart, no bell and no demo-login box. "Pay later on credit" appears at
   checkout only for members the owner has switched credit on for.
5. The "Delivering to" caption is not drawn on the header, because small white text on the orange
   gradient cannot be made readable.
6. Online payment is two steps: place the order, then pay on the next screen. Without Razorpay keys on
   the server the screen says "Online payment is not set up yet" and the order stays saved.

## Paying with Razorpay test keys

Nobody is charged: this uses Razorpay's Test mode. First set it up on the computer by following
"Razorpay (test mode)" in `backend\README.md` (account, test keys in `backend\.env`, automatic
capture, webhook, business details in Settings), then restart the API. Online payment works in Expo
Go; the payment page opens inside the app.

On the phone:

1. **Pay an online order.** Add products, go to checkout, keep "Pay online" and press "Place order".
   On the next screen press "Pay ... now". Use the test card **4100 2800 0000 1007**, any 3-digit CVV
   and any expiry date in the future. Razorpay's test bank page asks for a one-time password: type any
   number with **4 or more digits** (a shorter one makes the payment fail on purpose, which is a good
   way to see the failed screen). When it works the app shows "Order placed" and the order says
   Paid.
2. **Close without paying.** Place another online order, open the payment page and close it. The
   order shows "Payment pending" and a deadline. Do not pay it: after the payment timeout set in the
   admin panel Settings, the order is cancelled by itself and its stock goes back.
3. **Pay on credit.** In the admin panel open Members, open `ramesh`, and turn on "Allow pay later
   on credit". On the phone choose "Pay later on credit" at checkout. The order gets its invoice
   when you confirm it in the admin panel; mark it "Mark paid (offline)" when the money has come.
4. **Download an invoice.** Open a paid order (or a confirmed credit order) and press "Download
   invoice". The phone's share sheet opens with the PDF. The rupee sign must print correctly. The
   same invoice can be downloaded from the order in the admin panel.
5. **Do not pay twice.** If the screen says "Checking your payment", wait. If a payment is taken
   but the order was already cancelled, it shows under "Payments to review" in the admin panel
   until you mark it refunded.

Paying with a UPI app (Google Pay, PhonePe) hands over to that app and needs a real phone with the
app installed; it cannot be tried in a simulator. Cards and net banking work anywhere.

If the app says "Online payment is not set up yet", the keys are missing or the API was not
restarted after they were added.

## Checks

Run these before saying a change is done. Each one must finish without an error.

```powershell
npm --prefix mobile run typecheck
npm --prefix mobile run lint
npm --prefix mobile run test
npm --prefix mobile run bundle
npm --prefix mobile run check:secrets
npm --prefix mobile run check:approved
npm --prefix mobile run doctor:deps
```

- `check:secrets` looks inside the exported app (`mobile/dist`, so run `bundle` first) for anything
  that belongs to a server secret. It must print `no secrets found`.
- `check:approved` confirms that only the approved packages are installed. It must print
  `approved: ok`. The three packages added for payments (`expo-web-browser`, `expo-file-system`,
  `expo-sharing`) are on that list, at exact versions.
- `doctor:deps` compares the installed packages with the SDK 58 list that ships inside the installed
  `expo` package, so it does not ask for newer versions than the 14-day rule allows. It must print
  `Dependencies are up to date`. The newer versions Expo's online list names, and the date each one
  becomes allowed, are in the approvals record.
- `npm --prefix mobile audit --audit-level=high` must show 0 high and 0 critical findings. The old
  exception (`decode-uri-component` through `query-string` and `expo-router`) is closed by SDK 58.
  Moderate findings are accepted only in dev tooling (`glob`, `minimatch`), as listed in the approvals
  record.

## Adding a package

Do not add any npm package without the owner's approval first. Approved packages are listed in
`.planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md` and, for the SDK 58 upgrade, in
`.planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md`. Installs use exact versions and
skip install scripts (`mobile/.npmrc`).

---

Last checked: 2026-12-18, all checks passed, SDK 58. Still to do by the owner: run `write_mobile_env.py` once (step 2 above).
