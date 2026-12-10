# Phase 3: Member App, Cart, Checkout & Orders - Research

**Researched:** 2026-12-10
**Domain:** Expo/React Native retailer app + FastAPI cart/order/stock/notification backend + admin Orders and Requests screens
**Confidence:** MEDIUM-HIGH (backend and admin design HIGH, read from the repo; Expo toolchain pins HIGH from the registry; Expo Go store availability for SDK 58 and Android Expo Go sign-in are the two open external facts, see Open Questions 1 and 2)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Carried forward (locked by the owner earlier)**
- **Stack:** Expo + React Native + TypeScript. The look follows prototype v5 (`docs/prototypes/WholesaleApp_Prototype_v5.html`): orange-red gradient header with a white search bar, round category icons, ADD buttons, a floating green cart bar, a peach product detail screen, and a cream background.
- **Pricing:** prices exclude GST; GST is added per line. There is no delivery charge. Stock is reserved at order placement and restored on cancel.
- **Payment timeout:** 10 minutes. The setting exists already; the job is Phase 4.
- **Account requests (AUTH-08):**
  - The retailer chooses their own password.
  - E-mail is required; GSTIN is optional.
  - An acceptance e-mail is sent.
  - The admin can reject with a reason; the requester can re-apply.
  - Direct add by an admin stays.
  - Staff/admin accounts are created by an admin only.
- **Invoice number format** (Phase 4): `PREFIX/YY-YY/NNNN`.

**Member app**
- **D-01:** Expo SDK (latest stable at research time), Expo Router, TanStack Query and `@supabase/supabase-js`.
  - The session is stored through an `expo-secure-store` adapter (chunk values above the 2 KB SecureStore limit), per AUTH-06.
  - The username maps to `username@members.invalid`.
- **D-02:** Development and testing use **Expo Go** on the owner's Android phone wherever possible, so no Expo account is needed for UI work.
  - Push notifications (NTF-02) and store builds need an EAS project and Expo account. The owner will provide one later.
  - Build the server side and the token registration now, and make the client degrade gracefully when push is unavailable.
- **D-03:** The phone reaches the laptop backend over the LAN: uvicorn `--host 0.0.0.0` and `EXPO_PUBLIC_API_BASE_URL=http://<laptop-LAN-IP>:8000`.
  - Document the Windows Firewall allow prompt.
  - Only public values go in `mobile/.env`: the Supabase URL, the publishable key and the API base URL. Mirror the admin `write_admin_env.py` allow-list approach in a `write_mobile_env.py`.
- **D-04:** Forced first-login password change in the app, through the existing `POST /me/password`.

**Cart and orders (server-authoritative)**
- **D-05:** One cart per member, on the server.
  - Quantities must be ≥ MOQ and multiples of qty_step, and are refused above the available stock.
  - Totals come only from the server. Money is Decimal; GST is per line, rounded half-up to the paisa.
  - Reference example: 24 Premium Tea + 24 Basmati Rice = ₹4,680 + ₹234 = ₹4,914, using the seeded prices.
- **D-06:** Placing an order happens in one transaction:
  - lock the product rows `FOR UPDATE` in id order;
  - re-check active status, price, MOQ, step and stock;
  - decrement stock and write `stock_movements` rows (`order_placed`);
  - save the order and item snapshots, including the address snapshot and the buyer's state code;
  - clear the cart.

  Two members racing for the last units: exactly one succeeds. Cancel (member, while `placed`; or admin) restores stock with `order_cancelled` movements.
- **D-07:** Order number is `ORD/YY-YY/NNNNN`, a sequence per financial year (April–March, India time). It is unique.
- **D-08:** Orders placed in Phase 3 have `payment_method = online` and `payment_status = pending`. The payment screen shows the total and "Online payment will be enabled soon" until Phase 4.
  - Credit (PAY-04) is Phase 4.
  - The PAY-05 expiry job is Phase 4, so Phase 3 orders do not auto-expire yet.
- **D-09:** Status transitions are `placed → confirmed → packed → dispatched → delivered`, plus `→ cancelled` from placed or confirmed only.
  - Invalid transitions return 409.
  - Each transition writes an audit row and triggers a member push notification (if a token exists).
- **D-10:** Member isolation: another member's cart or order returns 404, never 403 (SEC-03).

**Notifications**
- **D-11:** New-order e-mail to `business_settings.alert_email`, through SMTP settings in backend `.env`. The owner's choice of a Gmail app password or Brevo is pending.
  - Until SMTP is configured, the sender is a no-op that logs "e-mail not configured" with no content, and the admin panel's new-orders counter still works.
  - Sending happens after commit and never blocks or fails the order.
- **D-12:** Push uses the Expo push service (free). `device_tokens` are registered after login and removed on logout. Sending is best-effort, after commit.

**Account requests (AUTH-08)**
- **D-13:** `POST /account-requests` is a new **public** route, added to `PUBLIC_ROUTES` deliberately.
  - Protections: strict per-IP rate limit (for example 5/hour), a body size cap, `extra="forbid"`, a honeypot field, and a global cap on pending requests (for example 100).
  - The backend creates the Supabase user through the Admin API with the chosen password, **banned**, plus a profile with `is_active=false` and a request record `status=pending`. The response returns an opaque random **status token** (hash stored server-side), which the app keeps in SecureStore.
  - `GET /account-requests/status` (public, token in the header) returns `pending | approved | rejected(+reason)` and nothing else.
  - **Accept:** unban, activate, then send the acceptance e-mail.
  - **Reject:** keep a reason, delete the auth user and free the username. The app shows the reason and offers "Apply again", with the form pre-filled from the device.
  - All admin actions are audited. Requests can never create admin accounts.
- **D-14:** The admin panel gets a **Requests** screen (list of pending/decided requests, accept, reject-with-reason) and a sidebar badge count. This needs a new migration (0004) for an `account_requests` table with the lockdown applied. Allowed under the autonomy rules: test-schema first, forward-only, check_supabase before and after.

**Admin panel**
- **D-15:** The **Orders** screen:
  - list with filters for status, member and date range;
  - detail with line items, totals and the address snapshot;
  - status buttons for the valid next states only;
  - CSV export with the same injection-safe writer as products;
  - a **new-orders counter** in the sidebar, polling about every 30 seconds.

### Claude's Discretion
- Exact component structure, navigation layout and state management in the app.
- Polling intervals, page sizes and empty and error copy (plain English, matching the Phase 2 tone).
- Package selection within the Expo ecosystem. New packages are allowed under the autonomy rules: exact pins, at least 14 days old, audit-clean, recorded in a 03-APPROVALS.md.

### Deferred Ideas (OUT OF SCOPE)
- **Owner action:** create a free Expo account for EAS push and dev builds (NTF-02 end-to-end; Android test build).
- **Owner action:** choose and set up an e-mail sender, either a Gmail app password or a free Brevo account, for NTF-01 and the acceptance e-mails.
- **Owner action:** test on their Android phone (Expo Go) with the laptop on the same Wi-Fi, allowing the firewall prompt.
- Out of scope by the phase boundary: Phase 4 (Razorpay payment, PAY-05 expiry job, invoices, promotions/banners, dashboard, audit-log viewer) and Phase 5 (deployment, store builds).
</user_constraints>

<phase_requirements>
## Phase Requirements

Note: CONTEXT.md D-11/D-12 swap the two notification IDs. `REQUIREMENTS.md` is the source of truth for traceability: **NTF-01 = member push on status change; NTF-02 = admin e-mail per new order plus the counter.** [VERIFIED: .planning/REQUIREMENTS.md lines 92-93: "**NTF-01**: A member gets a push notification (through the Expo push service) when their order status changes." / "**NTF-02**: The admin gets an email for each new order, and the admin dashboard shows a new-orders counter."]

| ID | Description | Research Support |
|----|-------------|------------------|
| AUTH-02 | Member logs in with username + password (`username@members.invalid`) | supabase-js `signInWithPassword` in RN, `toEmail` mapping, Standard Stack, Pattern 2 |
| AUTH-06 | Session survives app restarts, held in secure storage | SecureStore chunk adapter (Pattern 2), AppState auto-refresh |
| AUTH-08 | Account requests from the app, admin approval | Public route hardening, banned-user creation (`ban_duration` on create), status token, Requests screen (Patterns 8-9) |
| SEC-03 | Own cart/orders only, others return 404 | `member_id` scoping in every query, 404 helper, ownership test fixtures (Pattern 5, Validation) |
| SEC-04 | Prices, totals, GST, stock server-computed | Decimal money module, `extra="ignore"` bodies, snapshot at placement (Patterns 3-4) |
| STK-02 | Out-of-stock cannot be added/ordered | Cart PUT validation, `out_of_stock` / `insufficient_stock` 409s, no exact numbers to members |
| STK-03 | Atomic reservation under row lock; cancel restores | Order placement transaction, race tests (Pattern 4, Validation) |
| CART-01..04 | Server cart, qty rules, totals, address and notes | Cart endpoints, money rules, checkout body (Pattern 3) |
| ORD-01..06 | Place, history/detail, cancel, reorder, admin list/transitions/CSV | Orders service, transition table, admin Orders screen (Patterns 4-6, 10) |
| NTF-01 | Push to member on status change | Expo push sender, device tokens, Expo Go limits (Pattern 7) |
| NTF-02 | E-mail to admin on new order + counter | SMTP sender after commit, counters endpoint (Patterns 7, 10) |
| APP-01..03 | All PRD screens, v5 look, MOQ/step steppers with live line total | Expo Router layout, v5 tokens, stepper rules (Patterns 1, 11) |
</phase_requirements>

## Summary

Phase 3 is four pieces of work that can run mostly in parallel once a first contract plan fixes the API shapes: (1) backend cart, orders, stock reservation, account requests, device tokens and notification senders on the existing models plus one new migration 0004; (2) the new `mobile/` Expo app; (3) the admin Orders and Requests screens plus the Phase 2 carry-overs; (4) tests and the owner phone-test path. Almost everything server-side reuses Phase 2 building blocks (`audit.record`, `paginate`, `ApiError`, `ratelimit` classes, the `_lock_down` migration helper, the CSV-safe writer, the `AuthAdmin` seam and its fakes). No new Python package is needed (smtplib, hashlib, hmac, secrets, httpx are already available).

The Expo stack to pin is **SDK 58** (expo 58.0.26 with react-native 0.88.1 and react 19.3.0), chosen so every package is at least 14 days old. The two things most likely to hurt are external, not code: (a) the Expo Go app on the owner's Play Store only runs one SDK at a time, and when SDK 59 ships (canary 59 exists now) Expo Go will stop opening SDK 58 apps, so the owner needs a development build before then (Phase 4 needs one anyway for the Razorpay native module); (b) remote push cannot work in Expo Go on Android at all since SDK 53, so NTF-01 can only be proven end to end with an EAS development build, FCM V1 credentials and an Expo project id. The app must therefore guard every expo-notifications call with `isRunningInExpoGo()` (the library throws on Android in Expo Go).

Three decisions in CONTEXT.md need a deliberate reading, each flagged below with a recommendation: success criterion 3 says a client-sent price is "ignored", which conflicts with the project habit of `extra="forbid"` (recommend `extra="ignore"` on cart/order bodies only); "multiples of qty_step" vs the prototype's "moq + k x step" (recommend the prototype rule, identical for all seeded products); and the order-number counter (recommend one generic `number_counters` table that Phase 4 invoices reuse, because a Postgres SEQUENCE leaves gaps on rollback).

**Primary recommendation:** Plan 1 fixes the contract (Pydantic schemas, migration 0004, shared services: money, numbering, csvsafe, email check, notifier protocols, extended `AuthAdmin.create_user(..., banned=)`); then run backend (cart/orders), backend (requests/notifications/devices/home), admin (Orders/Requests + carry-overs) and mobile plans in parallel; finish with an owner phone-test checkpoint. Place orders as: lock cart row, lock products in id order, validate, atomic stock decrement plus ledger, counter upsert for the number, insert order and items, clear cart, commit, then notify in a background task with no DB session.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Login, session storage, auto-refresh | Browser/Client (RN app + SecureStore) | API (verifies JWT, `/me` gate) | Supabase issues tokens; the API is the only gate (deny-by-default) |
| Price, GST, totals, MOQ/step/stock validation | API / Backend | Client shows live line total for display only | SEC-04: client values are never trusted |
| Stock reservation, order numbers, cancel/restore | Database (row locks, counter row, CHECK >= 0) | API orchestrates the transaction | Atomicity must live in one DB transaction |
| Cart persistence | Database (carts, cart_items) | API | Survives logout and reinstall (CART-02) |
| Member isolation (404) | API (every query scoped by `member_id`) | Database FKs | SEC-03 |
| Public account request, status check | API (public routes with limiter and caps) | Supabase Auth (banned user) | Only two public routes besides health/webhook |
| Account accept/reject | API (admin-only) | Supabase Admin API (unban/delete) | Service key never leaves the server |
| Push + e-mail sending | API background task after commit | External: Expo push service, SMTP | Must never block or fail an order |
| Push token registration, notification tap, Expo Go guard | Browser/Client | API (`device_tokens`) | Token exists only on device |
| Authenticated product photos | API (`/media`, Bearer) | Client (expo-image with headers, disk cache) | Photos need the member token |
| Orders/Requests screens, counters polling | Browser/Client (admin SPA) | API admin routes | Reuses Phase 2 components |
| Order CSV export | API (injection-safe writer) | Admin triggers download | Same writer as products |

## Standard Stack

### Core (mobile) - exact pins, all at least 14 days old on 2026-12-10

Baseline: `expo@58.0.26` published 2026-11-17 [VERIFIED: registry, `npm view`/registry JSON fetched this session]. The versions below equal that release's `bundledNativeModules.json` where the bundled value was already 14 days old; otherwise the newest compatible patch that is. [VERIFIED: https://unpkg.com/expo@58.0.26/bundledNativeModules.json fetched and compared with registry publish times]

| Library | Pin | Published | Purpose |
|---------|-----|-----------|---------|
| expo | 58.0.26 | 2026-11-17 | SDK 58 runtime and CLI (engines `^22.13.0 \|\| ^24.3.0 \|\| ^26.0.0 \|\| >=27.0.0`; Node 24.12.0 is accepted) |
| react | 19.3.0 | 2026-09-09 | exact match for RN 0.88.1 and Expo's list (admin uses 19.3.1; do not copy that pin) |
| react-native | 0.88.1 | 2026-10-27 | SDK 58's React Native (0.89.0 published 2026-12-09, too new and not Expo-supported) |
| expo-router | 58.0.32 | 2026-11-17 | file-based routing, `Stack.Protected` auth guard |
| expo-linking | 58.0.17 | 2026-11-11 | router peer |
| expo-constants | 58.0.16 | 2026-11-11 | router peer, `hostUri`, `easConfig` |
| expo-status-bar | 58.0.5 | 2026-11-11 | light status bar over the orange header |
| expo-splash-screen | 58.0.14 | 2026-11-11 | hold the splash until the session is read |
| expo-font | 58.0.12 | 2026-11-11 | peer of @expo/vector-icons |
| @expo/vector-icons | 15.1.1 | 2026-02-23 | tab and button icons (Ionicons); no SVG package needed |
| expo-linear-gradient | 58.0.4 | 2026-11-11 | v5 header and peach detail gradients |
| expo-secure-store | 58.0.3 | 2026-11-11 | AUTH-06 session storage (Android Keystore) |
| expo-image | 58.0.18 | 2026-10-28 | photos with Authorization headers and disk cache |
| expo-notifications | 58.1.9 | 2026-11-11 | push token + tap handling (dev build only) |
| expo-device | 58.0.5 | 2026-10-01 | skip push registration on emulators |
| expo-crypto | 58.0.8 | 2026-11-11 | `randomUUID()` for idempotency keys |
| @expo/metro-runtime | 58.0.17 | 2026-11-03 | expo-router peer |
| react-native-screens | 4.30.1 | 2026-10-28 | router peer |
| react-native-safe-area-context | 5.11.1 | 2026-11-03 | insets for header/tab/cart bar (Android edge-to-edge) |
| @tanstack/react-query | 5.108.4 | 2026-11-23 | already owner-approved for admin (02-APPROVALS); same pin |
| @supabase/supabase-js | 2.119.2 | 2026-11-19 | already owner-approved for admin; same pin |

Not installed on purpose: react-native-reanimated, worklets, gesture-handler (expo-router peers are optional [VERIFIED: expo-router@58.0.32 `peerDependenciesMeta` lists all three as optional]), `@react-native-async-storage/async-storage` (SecureStore chunk adapter replaces it), `react-native-url-polyfill` (Expo's own WinterCG `URL` since SDK 52; Supabase's own current Expo example does not import it [CITED: raw.githubusercontent.com/supabase/supabase/master/examples/auth/expo-social-auth/lib/supabase.ts]), FlashList, NativeWind, any form library (plain controlled inputs; the forms are small).

### Supporting (mobile dev/test)

| Library | Pin | Published | When |
|---------|-----|-----------|------|
| typescript | 6.0.3 | 2026-04-16 | matches Expo's template `~6.0.3` (admin runs 7.0.2; do not unify, RN type tooling follows the template) [VERIFIED: expo-template-default@58.0.38 devDependencies] |
| @types/react | 19.3.3 | 2026-11-25 | template line `~19.3.0` |
| jest | 30.5.2 | 2026-09-18 | SDK 58 `jest-expo` requires Jest 30 [CITED: docs.expo.dev/develop/unit-testing] |
| jest-expo | 58.0.15 | 2026-11-17 | Jest preset for Expo |
| @react-native/jest-preset | 0.88.1 | 2026-10-27 | peer of jest-expo 58 |
| @testing-library/react-native | 14.1.0 | 2026-10-08 | component tests; v14+ required for Expo Router tests |
| @types/jest | 30.0.0 | 2025-06-16 | Jest types |
| oxlint | 1.95.0 | (admin pin) | already owner-approved; reuse as the mobile linter |

`jest-expo@58.0.15` depends on `test-renderer@1.3.0`; `react-test-renderer` is deprecated for React 19 and must NOT be added [CITED: docs.expo.dev/develop/unit-testing].

### Backend and admin additions

- **Python: none.** SMTP uses stdlib `smtplib`/`ssl`/`email.message`; Expo push uses the existing `httpx==0.29.0`; token hashing uses `hashlib`/`hmac`/`secrets`. `backend/approved-packages.txt` and `constraints.txt` stay unchanged. [VERIFIED: backend/requirements.txt read this session]
- **Admin: none.** Reuse the 21 approved pins (Orders/Requests screens, date inputs and counters need no library).

### Fallback pin set if the owner's Expo Go is still SDK 57 (see Open Question 1)

expo 57.0.34 (2026-11-23), react-native 0.86.3, react 19.2.3, expo-router 57.0.32, expo-linking 57.0.14, expo-constants 57.0.25, expo-status-bar 57.0.1, expo-linear-gradient 57.0.2, expo-secure-store 57.0.4, expo-image 57.0.5, expo-notifications 57.0.26, expo-device 57.0.2, expo-crypto 57.0.4, expo-splash-screen 57.0.12, expo-font 57.0.4, @expo/metro-runtime 57.0.19, react-native-screens 4.26.2, react-native-safe-area-context 5.7.0, jest-expo 57.0.6, @types/react ~19.2.2, typescript 6.0.3. [VERIFIED: bundledNativeModules of expo@57.0.34 and registry dates, this session. The jest 30 / RNTL 14 pair for SDK 57 was not checked.]

### Installation (executor; run in `mobile/`, never `expo install` without exact versions)

```bash
# .npmrc in mobile/: save-exact=true and ignore-scripts=true (same as admin/.npmrc)
npm install --save-exact --ignore-scripts expo@58.0.26 react@19.3.0 react-native@0.88.1 expo-router@58.0.32 \
  expo-linking@58.0.17 expo-constants@58.0.16 expo-status-bar@58.0.5 expo-splash-screen@58.0.14 expo-font@58.0.12 \
  @expo/vector-icons@15.1.1 expo-linear-gradient@58.0.4 expo-secure-store@58.0.3 expo-image@58.0.18 \
  expo-notifications@58.1.9 expo-device@58.0.5 expo-crypto@58.0.8 @expo/metro-runtime@58.0.17 \
  react-native-screens@4.30.1 react-native-safe-area-context@5.11.1 @tanstack/react-query@5.108.4 @supabase/supabase-js@2.119.2
npm install --save-dev --save-exact --ignore-scripts typescript@6.0.3 @types/react@19.3.3 jest@30.5.2 jest-expo@58.0.15 \
  @react-native/jest-preset@0.88.1 @testing-library/react-native@14.1.0 @types/jest@30.0.0 oxlint@1.95.0
npx expo install --check     # verifies alignment with the SDK list (tilde ranges accept the older patches above)
```

`npx expo install <pkg>` alone would resolve the newest patch in range, which is under 14 days old for several packages (expo-image 58.0.19, expo-secure-store 58.0.4, expo-router 58.0.35), so pass exact versions as above. [VERIFIED: registry dates]

**Version verification done this session:** a lockfile-only resolve (`npm install --package-lock-only --ignore-scripts`) of exactly this set, in a scratch directory outside the repo (nothing installed, nothing executed), gave 1,176 lock entries; every non-optional package's `engines.node` accepts Node 24.12.0; only two packages declare install scripts (see audit below).

## Package Legitimacy Audit

Seam output (`gsd-tools query package-legitimacy check --ecosystem npm ...`): no package is SLOP. 24 of 26 are `SUS`, but every reason is `too-new` (the seam looks at the package's *latest* publish date, which for the Expo monorepo is days ago) or `unknown-downloads` (download lookup returned null). Both are artifacts: the pins are older releases, all packages have a public source repo (`github.com/expo/expo`, facebook/react-native, etc.), and the three first-party Expo names plus react-query/supabase-js/typescript/oxlint were already owner-approved or come from Expo's own template and `bundledNativeModules.json` (authoritative source for names). `expo-device` and `@expo/vector-icons` returned `OK`.

| Package group | Registry | Source | Weekly downloads (seam) | Verdict | Disposition |
|---------------|----------|--------|-------------------------|---------|-------------|
| expo, expo-router, expo-image, expo-notifications, expo-secure-store, expo-linear-gradient, expo-crypto, expo-linking, expo-constants, expo-status-bar, expo-splash-screen, expo-font, @expo/metro-runtime | npm | github.com/expo/expo | 5.7M to 19.7M | SUS (too-new, artifact) | Approved with ONE consolidated `checkpoint:human-verify` (the 03-APPROVALS.md record), not 13 separate ones |
| expo-device, @expo/vector-icons | npm | github.com/expo/expo | 8.0M to 8.3M | OK | Approved |
| react-native, react-native-screens, react-native-safe-area-context, react | npm | facebook/react-native, software-mansion, th3rdwave | 16.8M to 23.4M (others null) | SUS (too-new / unknown-downloads, artifact) | Approved (same checkpoint) |
| @tanstack/react-query, @supabase/supabase-js, typescript, oxlint | npm | already in 02-APPROVALS.md | n/a | already owner-approved (same pins except typescript 6.0.3 and react) | typescript 6.0.3 and react 19.3.0 are new versions of known names: record in 03-APPROVALS.md |
| jest, jest-expo, @react-native/jest-preset, @testing-library/react-native, @types/react, @types/jest | npm | github.com/jestjs, expo, facebook, callstack, DefinitelyTyped | null | SUS (unknown-downloads, artifact) | Approved (same checkpoint) |

**Packages removed due to SLOP verdict:** none.
**Packages flagged SUS:** all of the above, for the artifact reasons given. The planner adds one `checkpoint:human-verify` task that writes `03-APPROVALS.md` (the autonomy rules already authorise new packages at exact pins, 14+ days, audit-clean) before the first `npm install`.

**Install scripts (lockfile scan of the resolved tree):** only `@parcel/watcher@2.6.0` (script `node scripts/build-from-source.js`; used by Jest's haste map; prebuilt `@parcel/watcher-win32-x64` is in the lock, so the from-source script is unnecessary) and `fsevents@2.3.3` (optional, macOS only). Both need named exceptions in a mobile copy of `admin/scripts/check-approved.mjs`, with `--ignore-scripts` kept on. [VERIFIED: package-lock scan; registry `@parcel/watcher/2.6.0` scripts]

**npm audit (lockfile only):** 0 critical, 0 high, **22 moderate**, all in dev/test/CLI tooling that never ships in the app bundle: `glob` (GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g) and `minimatch` (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4) reached through Jest 30's runner chain and `@expo/fingerprint`. The offered "fixes" are downgrades (`expo@52.0.49`, `jest-expo@56.0.0`), so they are not fixes. Record as an accepted risk in 03-APPROVALS.md (tooling processes only local project files). Nothing flagged in react-native, expo runtime modules, supabase-js or react-query. [VERIFIED: `npm audit --package-lock-only --json`, this session; re-run on the real lockfile after install]

## Architecture Patterns

### System Architecture Diagram

```
 Retailer phone (Expo Go now, dev build later)
 ┌───────────────────────────────────────────────────────────┐
 │ expo-router: (auth) login / change-password / request-*   │
 │              (app) tabs: Home Categories Cart Orders Acct │
 │ AuthProvider ── supabase-js ── SecureStore chunk adapter  │
 │ api client (Bearer from getSession) ── TanStack Query     │
 │ expo-image (Bearer headers, disk cache)                   │
 └───────┬───────────────────────┬───────────────────────────┘
         │ HTTPS password grant  │ HTTP(S) JSON, LAN in dev
         v                       v
 Supabase Auth            FastAPI (one uvicorn worker)
 (JWT, bans, admin API)   ├─ public: GET /health, POST /webhooks/razorpay,
         ^                │          POST /account-requests, GET /account-requests/status
         │ service key    ├─ protected (get_current_user -> require_member for cart/orders)
         │ (server only)  │    /home /categories /products /media /cart /orders /me /me/device
         └────────────────┤─ admin_only (require_admin)
                          │    /admin/orders /admin/counters /admin/account-requests ...
                          │
        place order (one transaction)                after commit (background task, own session)
        1 lock cart row                              ┌─ EmailSender (SMTP or no-op) -> alert_email
        2 lock products FOR UPDATE ORDER BY id  ───> ├─ PushSender (Expo push API via httpx)
        3 validate + atomic decrement + ledger       └─ remove tokens on DeviceNotRegistered
        4 counter upsert -> order no.
        5 insert order + items, clear cart, audit
                          v
                 Supabase Postgres (RLS on, no policies; backend is table owner)
                 carts cart_items orders order_items stock_movements device_tokens
                 account_requests(0004) number_counters(0004) audit_log profiles products
 Admin SPA (React): Orders list/detail/status/CSV, Requests, sidebar counters polled every 30 s
```

### Recommended Project Structure

```
mobile/
  app.json  eas.json  package.json  tsconfig.json  jest.config.js  .npmrc  .env.example
  app/_layout.tsx                      # providers, splash, Stack.Protected groups
  app/(auth)/login.tsx change-password.tsx request-account.tsx request-status.tsx
  app/(app)/(tabs)/_layout.tsx index.tsx categories.tsx cart.tsx orders.tsx account.tsx
  app/(app)/category/[id].tsx products.tsx product/[id].tsx checkout.tsx
  app/(app)/payment/[orderId].tsx confirmation/[orderId].tsx order/[id].tsx
  src/api/ (client.ts, types.ts, hooks)   src/auth/ (AuthProvider, secureStorage.ts, supabase.ts)
  src/components/ (GradientHeader, ProductRow, Stepper, FloatingCartBar, StatusChip, ...)
  src/lib/ (money.ts, dates.ts, qty.ts, gstStates.ts)  src/theme/ (tokens.ts)
  src/notifications/ (register.ts, expoGo.ts)
  scripts/ check-approved.mjs check-secrets.mjs
backend/app/
  routers/ cart.py orders.py account_requests.py devices.py home.py admin_orders.py admin_requests.py
  services/ money.py numbering.py cart.py orders.py order_states.py account_requests.py
            notifications.py csvsafe.py emailcheck.py timeutil.py
  models/commerce.py (+AccountRequest, NumberCounter)   alembic/versions/0004_*.py
backend/scripts/ write_mobile_env.py  fix_demo_gstin.py  send_test_email.py
admin/src/pages/orders/ requests/   (api.ts, list, detail pages, tests)
```

### Pattern 1: Expo Router layout with a three-state guard

`Stack.Protected` is the documented way to guard groups; the guard change redirects automatically and `SplashScreen.preventAutoHideAsync()` keeps the splash up until the session is known. [CITED: docs.expo.dev/router/advanced/authentication]

Root layout: `QueryClientProvider` > `AuthProvider` > `<Stack>` with three protected groups: `(auth)` when `status === "signed-out"` (login, request-account, request-status), a `change-password` screen when `status === "needs-password-change"`, and `(app)` when `status === "member"`. Tabs (Home, Categories, Cart, Orders, Account) match the prototype's five tabs [VERIFIED: prototype line 558 `tb=[['home','Home','home'],['categories','Categories','grid'],['cart','Cart','cart'],['orders','Orders','receipt'],['account','Account','user']]`]. Product list, product detail, checkout, payment, confirmation and order detail are stack screens above the tabs.

### Pattern 2: Session storage, auth client and session end

- Supabase client options: `storage: <chunk adapter>`, `autoRefreshToken: true`, `persistSession: true`, `detectSessionInUrl: false` (Supabase's own Expo example) [CITED: supabase/supabase examples/auth/expo-social-auth/lib/supabase.ts]. Env names: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_API_BASE_URL`. Reference them statically (`process.env.EXPO_PUBLIC_X`); dynamic `process.env[name]` is not inlined. [CITED: docs.expo.dev/guides/environment-variables]
- **Chunk adapter** (D-01): Supabase's session JSON is larger than one 2 KB value; their own example only logs a warning at 2048 bytes. The Expo docs say "Historically, some iOS releases refused values above roughly 2048 bytes" and Expo enforces nothing, so chunking is a safe guard, not a requirement on Android. [CITED: docs.expo.dev/versions/latest/sdk/securestore] Keys may contain only alphanumerics, `.`, `-`, `_` (so `sb-<ref>-auth-token.0` is valid). Design: write `${key}.0..k-1` chunks of 1,500 characters first, then `${key}.n` last, then delete leftover higher chunks; `getItem` returns `null` if the count or any chunk is missing (treated as signed out); `removeItem` deletes count and every chunk. Use `keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY`. Android: values live in SharedPreferences encrypted with Keystore and are not kept across uninstall; the library excludes them from Auto Backup by default. [CITED: same page]
- **AppState auto-refresh:** register once at module level: on `active` call `supabase.auth.startAutoRefresh()`, otherwise `stopAutoRefresh()`. [CITED: supabase.com/docs/reference/javascript/auth-startautorefresh] Also feed React Query: `focusManager.setFocused(status === "active")`. [CITED: tanstack.com/query/v5/docs/framework/react/react-native]
- **One `endSession(notice?)` function** is the only way out of the signed-in state (AR-09 for the app): `supabase.auth.signOut({ scope: "local" })`, `queryClient.clear()`, `Image.clearDiskCache()` and `Image.clearMemoryCache()` (expo-image), best-effort device-token removal **before** signing out, then state `signed-out`. Call it from: the explicit button, the `SIGNED_OUT` auth event (refresh failure, revocation), a 401 that survives one refresh, `403 account_inactive`, and when `/me` returns a non-member role. The admin panel's AuthProvider has the same hole today (see Pitfall 11).
- API client: attach `Authorization: Bearer <access_token>` from `supabase.auth.getSession()` (auto-refreshes near expiry); on 401 call `refreshSession()` once, retry once, else `endSession`. On `403 password_change_required` route to the change-password screen. Map 429 to "Too many requests, try again in a minute" and retry reads with backoff.
- Login error mapping: Supabase has the error code `user_banned` [CITED: supabase.com/docs/guides/auth/debugging/error-codes]; a pending request and a deactivated member both look like that. Show one neutral message ("This account is not active yet. If you applied, check your request status; otherwise call the shop.") and, only when the device holds a status token, call the status endpoint.

### Pattern 3: Server cart and money (SEC-04)

Endpoints (all under `protected` and a new `require_member` dependency that chains on `get_current_user`, so the must-change walker still passes and an admin token cannot place orders): `GET /cart`, `PUT /cart/items/{product_id}` body `{quantity}` (absolute, idempotent), `DELETE /cart/items/{product_id}`, `DELETE /cart`, `POST /cart/reorder/{order_id}`.

- **Quantity rule:** valid iff `quantity >= moq` and `(quantity - moq) % qty_step == 0` and `quantity <= MAX_QTY (1_000_000)`. This is exactly what the prototype stepper can reach. [VERIFIED: prototype lines 703-705: `n=ph.qty+(+d.dir)*p.step; ph.qty=Math.max(p.moq,n)` and `n=c[p.id]+(+d.dir)*p.step; if(n<p.moq)... "Minimum order is"`]. For every seeded product `qty_step == moq` [VERIFIED: seed/data.py:53 `"qty_step": moq,  # the prototype sells in whole packs: step equals the minimum`], so "multiples of qty_step" and this rule coincide; they differ only for admin-created products where MOQ is not a multiple of the step (Open Question 3).
- **Visibility and stock:** the product must be in `member_visible_products()` (else 404 `not_found`); `stock_status == out_of_stock` (stock < moq) refuses with 409 `out_of_stock`; quantity above stock refuses with 409 `insufficient_stock`. Never return the exact stock (D-07 of Phase 2). The cart check is advisory; the real reservation is at placement.
- **Upsert atomically:** `INSERT INTO carts(member_id) ... ON CONFLICT (member_id) DO NOTHING`, then `INSERT INTO cart_items ... ON CONFLICT (cart_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity` (unique constraint `uq_cart_items_cart_product` exists). [VERIFIED: models/commerce.py:41 `UniqueConstraint("cart_id", "product_id", name="uq_cart_items_cart_product")`; `Cart.member_id` unique at line 34]
- **Money module** (`services/money.py`): `Decimal` only; `line_subtotal = price * quantity`; `line_gst = (line_subtotal * gst_rate / Decimal(100)).quantize(Decimal("0.01"), ROUND_HALF_UP)`; `total = subtotal + gst`; order totals are sums of the stored per-line values. Every amount is serialised as a two-decimal string. **Verified:** with the seeded prices, 24 x 100.00 at 5% gives 2400.00 + 120.00 and 24 x 95.00 at 5% gives 2280.00 + 114.00, so subtotal 4680.00, GST 234.00, total 4914.00. [VERIFIED: seed/data.py:61 `_product("TEA-250", "Premium Tea", "250 g", "tea", "🍵", "100.00", "125.00", "5", 12, ...)` and :68 `_product("RIC-BAS", "Basmati Rice", "1 kg", "rice-grains", "🍚", "95.00", "120.00", "5", 12, ...)`; arithmetic run with Python Decimal this session]
- **Client-sent money is ignored (success criterion 3):** use `model_config = ConfigDict(extra="ignore")` on the cart and order request bodies only, with a comment citing SEC-04, and test that a body containing `price` or `total` is accepted and has no effect. With `extra="forbid"` such a request would fail with 422 instead of being "ignored" (the literal wording of the criterion). Public `POST /account-requests` keeps `extra="forbid"` (D-13).
- **GET /cart response:** lines with name, sku, unit, pack_size, icon, thumb_url, price, gst_rate, moq, qty_step, quantity, line_subtotal, line_gst, line_total, `stock_status`, `issues: []` (`unavailable | out_of_stock | below_minimum | off_step | insufficient_stock`), plus `subtotal`, `gst_total`, `total`, `item_count`. Totals use current prices; the app disables "Place order" while any issue exists, and placement re-validates anyway.
- **Mobile live line total (APP-03):** display-only integer-paise arithmetic (BigInt), identical rounding (half-up), unit-tested against the same 4914 vector. Format money with a pure string formatter for lakh grouping (`₹1,23,456.50`), not `Intl.NumberFormat("en-IN")`: Hermes `Intl` data depends on the device [ASSUMED], and the admin helper is string-in/string-out for the same reason. [VERIFIED: admin/src/lib/format.ts "Money is a string from the API. The browser never does arithmetic on it"]. Dates: format from the ISO string with a fixed +05:30 offset (India has no DST), as `admin_csv.py` does with `IST = timezone(timedelta(hours=5, minutes=30))`.

### Pattern 4: Place order in one transaction (D-06, STK-03)

Order of locks (one global order, so no deadlock): **cart row, then products by id, then the counter row; cancel and admin transitions lock the order row, then products by id.** `_lock_active_admins` already uses `select(...).order_by(Profile.id).with_for_update().execution_options(populate_existing=True)` as the precedent. [VERIFIED: services/accounts.py:265-274]

Steps inside `orders.place_order(db, principal, body, idempotency_key)` (one function, commits once):
1. `SET LOCAL lock_timeout = '5s'`; map `OperationalError` lock timeout to 503 `busy_try_again`.
2. Lock the member's cart row `FOR UPDATE` (serialises double taps; the second request finds an empty cart). If an order with this `(member_id, idempotency_key)` exists, return it (replay, 200) before anything else.
3. Load cart items; empty cart is 409 `cart_empty`.
4. `SELECT ... FROM products WHERE id IN (...) ORDER BY id FOR UPDATE` with `populate_existing=True` (fresh values after any lock wait under READ COMMITTED).
5. Per line, in code: product visible to members (`is_active`, category and parent active), `quantity >= moq`, step rule, `stock_qty >= quantity`. Collect **all** problems and return 409 `cart_invalid` with `items:[{product_id, reason}]` (no exact stock) so the app can show them in one go.
6. `UPDATE products SET stock_qty = stock_qty - :q` (guarded by the existing `ck_products_stock_non_negative` CHECK as last line of defence) and add a `StockMovement(reason="order_placed", change=-q, stock_after=new, order_id=..., actor_id=member)`. [VERIFIED: models/commerce.py:185-186 `"reason IN ('seed', 'admin_set', 'order_placed', 'order_cancelled', "`]
7. Order number: `INSERT INTO number_counters (kind, financial_year, last_seq) VALUES ('order', :fy, 1) ON CONFLICT (kind, financial_year) DO UPDATE SET last_seq = number_counters.last_seq + 1 RETURNING last_seq`. The row lock is held until commit, concurrent placements queue on it, and a rollback also rolls the counter back, so order numbers have no gaps. A Postgres SEQUENCE is the wrong tool: `nextval` is not transactional (gaps on rollback), one sequence per financial year needs DDL, and Phase 4's gap-free invoice numbers (INV-03) need the same table. Format `f"ORD/{fy_start % 100:02d}-{(fy_start + 1) % 100:02d}/{seq:05d}"`; financial year from `placed_at` in IST: April or later is the start year. [VERIFIED: models/commerce.py:76 `order_no: Mapped[str] = mapped_column(Text, unique=True, nullable=False)`; REQUIREMENTS INV-03 "sequential with no gaps within each Indian financial year"]. Use the fixed IST offset, not `zoneinfo` (Windows has no tz database without an extra package).
8. Insert `Order` (`payment_method="online"`, `payment_status="pending"`, `status="placed"`, totals, `delivery_address` from the request or the profile, `buyer_state_code = profile.state_code`, `notes`, `idempotency_key`) and `OrderItem` snapshots (sku, product_name, unit, hsn_code, unit_price, quantity, gst_rate, line amounts). [VERIFIED: models/commerce.py:63-66 `"payment_method IN ('online', 'credit')"` and `"payment_status IN ('pending', 'paid', 'failed', 'refunded')"`]
9. Delete cart items, `audit.record(db, member_id, "order.place", "order", str(order.id), {...})`, `db.commit()`.
10. Router: build a plain dataclass `NewOrderEvent` (order no, business name, total, item count, alert e-mail read inside the request) and `background_tasks.add_task(notifier.order_placed, event)`. No `Session` crosses into the task.

`stock_reserve_at='confirmation'` exists as a setting value but the settings screen does not edit it (only `alert_email` and the other listed fields are editable [VERIFIED: routers/admin_settings.py `_EDITABLE`/field list]); Phase 3 implements `placement` only and documents it.

**Cancel and restore:** `cancel_order(db, actor, order_id, *, as_admin)`: lock the order row (scoped to the member unless admin; others get 404), check the transition table, lock the items' products in id order, `stock_qty += quantity`, `StockMovement(reason="order_cancelled", change=+q)`, set `status="cancelled"`, `cancelled_at`, audit, commit. A second cancel returns 409 `invalid_transition` (the order row lock serialises the two).

**Transition table (one place, `order_states.py`):** `placed -> {confirmed, cancelled}`, `confirmed -> {packed, cancelled}`, `packed -> {dispatched}`, `dispatched -> {delivered}`, `delivered -> {}`, `cancelled -> {}`. Members may only cancel from `placed`. The admin order response carries `allowed_next` so the UI never duplicates the table. Timeline: add nullable `confirmed_at`, `packed_at`, `dispatched_at`, `delivered_at` columns in 0004 (each status is entered once, forward only), instead of an events table.

**Idempotency:** `Idempotency-Key` header (UUID from `expo-crypto`), stored in a new nullable `orders.idempotency_key` with a unique index on `(member_id, idempotency_key) WHERE idempotency_key IS NOT NULL`. A lost response followed by a retry returns the original order instead of "cart empty".

### Pattern 5: Member isolation, listing and reorder

Every order query includes `Order.member_id == principal.user_id`; a miss is `ApiError(404, "Not found", "not_found")` for both "does not exist" and "belongs to someone else". The cart has no id in any URL, so isolation is by construction. `GET /orders` newest first with `member_page_params` (20 per page, max 100 [VERIFIED: core/pagination.py:18-19,46 `MAX_PAGE_SIZE = 100`, `member_page_params = make_page_params(20)`]). `POST /cart/reorder/{order_id}` copies each item into the cart as `max(existing, ordered)` quantity, skips items that are no longer visible or that now violate MOQ/step, and returns `{added, skipped:[{name, reason}]}`.

### Pattern 6: Admin Orders API

`GET /admin/orders` (filters: `status`, `member_id`, `q` on order number/username/business, `placed_from`/`placed_to` as dates in IST converted to `[from 00:00 IST, to+1 00:00 IST)`, sort allow-list via `parse_sort`, `page_params`), `GET /admin/orders/{id}` (items, totals, address snapshot, member summary, `allowed_next`), `POST /admin/orders/{id}/status` `{status}`, `GET /admin/orders/export.csv` (must be registered before `/{order_id}`, as `main.py` already notes for products), `GET /admin/counters` returning `{placed_orders, pending_requests}`. CSV: move `_safe`/`DANGEROUS_PREFIXES` out of `csv_products.py` into `services/csvsafe.py` and use it for address, notes, names, order number. [VERIFIED: services/csv_products.py:56-57,92-96]

### Pattern 7: Notifications (NTF-01, NTF-02)

Three protocols on `app.state` (same seam pattern as `auth_admin`, with fakes in tests): `EmailSender`, `PushSender`, wrapped by a `Notifier`. `create_app(..., notifier=None)` builds the real ones from settings; with no SMTP settings the e-mail sender is a no-op that logs one line (`"e-mail not configured"`, no subject, address or body).

- **E-mail:** stdlib `smtplib.SMTP(host, port, timeout=10)` + `starttls(context=ssl.create_default_context())` + `login` + `send_message(EmailMessage)`; or `SMTP_SSL` on 465. Settings: `SMTP_HOST`, `SMTP_PORT=587`, `SMTP_SECURITY` (`starttls|ssl`), `SMTP_USERNAME`, `SMTP_PASSWORD` (`SecretStr`), `SMTP_FROM`. Gmail: `smtp.gmail.com` 587 or 465, needs 2-Step Verification and a 16-character app password; about 500 messages a day for personal accounts. Brevo: `smtp-relay.brevo.com` 587/2525/465 with an SMTP key (not an API key); free plan 300 emails/day. Both are far above this app's volume. [CITED: nylas/nodemailer guides for Gmail; brevo.com free-smtp-server page. Third-party summaries; confirm limits in the owner's account.] Header-injection: build messages only with `EmailMessage` (it raises on newlines in header values) and strip control characters from business names before they go in a subject. Never e-mail a password; the acceptance e-mail contains the username and a sign-in instruction only.
- **Push:** `POST https://exp.host/--/api/v2/push/send`, headers `Content-Type: application/json`, `Accept: application/json`; body is one message or an array of **at most 100**; limit 600 notifications/second/project; each ticket is `ok` (with an id) or `error` with `details.error`; `DeviceNotRegistered` means stop sending to that token. Receipts (`/push/getReceipts`, up to 1,000 ids) should be read about 15 minutes later and are cleared after 24 hours. [CITED: docs.expo.dev/push-notifications/sending-notifications]. **Phase 3 handles ticket-level `DeviceNotRegistered` (delete the token row, using a fresh short-lived session from `app.state.sessionmaker`) and defers receipt polling to Phase 4, where the first scheduled job runner (PAY-05) appears.** Message: title "Order update", body "ORD/26-27/00001 is confirmed", `data: {orderId, type: "order_status"}`, `channelId: "orders"`.
- **After commit, never on the request session:** FastAPI `BackgroundTasks` run after the response; pass plain data. Wrap each task in `try/except Exception` that logs only the exception class. Test with `httpx.MockTransport` (Expo) and a fake SMTP class.
- **Tokens:** `PUT /me/device` `{token, platform}` upserts on `expo_push_token` (unique) and moves ownership to the caller (a shared phone changes hands); `POST /me/device/remove` `{token}` (POST rather than DELETE-with-body). Validate `^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{10,}\]$`; never log a token. `deactivate_account` should also delete the member's `device_tokens` (an involuntary session end cannot call the API, so otherwise the phone keeps receiving that member's order pushes). [VERIFIED: models/engagement.py:76 `"platform IN ('android', 'ios')"`, :84 `expo_push_token ... unique=True`]
- **Client:** register only when not in Expo Go and on a physical device; create the Android channel `orders` **before** asking for a token (Android 13+ shows no permission prompt until a channel exists); `getExpoPushTokenAsync` needs an EAS `projectId` (from `app.json` `extra.eas.projectId`) and rejects with `ERR_NOTIFICATIONS_NO_EXPERIENCE_ID` without one; wrap in try/catch. From SDK 58 foreground notifications show by default unless `setNotificationHandler` says otherwise. [CITED: docs.expo.dev/versions/v58.0.0/sdk/notifications; expo.dev/changelog/sdk-58]

**Expo Go guard (D-02):** import `isRunningInExpoGo` from `expo` and skip all push code when true. expo-notifications' own `warnOfExpoGoPushUsage()` throws on Android in Expo Go and is called by `addPushTokenListener`. [VERIFIED: fetched source `unpkg.com/expo-notifications@58.1.9/src/warnOfExpoGoPushUsage.ts`: `if (Platform.OS === 'android') { throw new Error(message); }`; `TokenEmitter.ts` calls it inside `addPushTokenListener`]. Load the module lazily (`await import("expo-notifications")`) only after the guard passes. Remote push is unavailable in Expo Go on Android from SDK 53; local notifications still work. [CITED: docs.expo.dev/push-notifications/faq; docs.expo.dev/versions/v58.0.0/sdk/notifications]

### Pattern 8: Account request - submit (public, hardened)

Route `POST /account-requests`, dependencies in this order: rate limiter first, then `get_db`. FastAPI solves sub-dependencies before body parameters, so a limiter declared first runs before anything else. [VERIFIED: backend/.venv/Lib/site-packages/fastapi/dependencies/utils.py:704-726 (sub-dependants solved) precede :798-806 (`request_body_to_args`)]. `max_body_size=16 * 1024` as a route option (already used by `admin_csv.py:53`; [VERIFIED: fastapi/routing.py:1081,1103-1104]).

1. Limiter: new `KeyedRateLimiter` modelled on `PasswordRateLimiter` (moving window, `limits` library already installed), setting `RATE_LIMIT_ACCOUNT_REQUEST=5/hour` validated like `RATE_LIMIT_PASSWORD`, key = `request.client.host`, fail closed with 503 if the store fails. [VERIFIED: core/ratelimit.py:142-152, 168-179; core/config.py:165-174]. Known limit inherited from Phase 1: keys use the socket peer address, so behind Caddy everyone shares one bucket until Phase 5 sets trusted-proxy headers (T-01-31); the pending cap below is the backstop.
2. Body model (`extra="forbid"`): reuse `_AccountFields` rules (strip, lengths, phone, state code, GSTIN with checksum) plus `username`, `email`, `password` (10 to 72 bytes, same rule as `PasswordChangeIn`), and honeypot `website: str = ""`. If `website` is non-empty return the same 201 shape with a random token and create nothing (do not tip off bots), log one line.
3. Global cap: if `count(account_requests WHERE status='pending') >= ACCOUNT_REQUEST_MAX_PENDING (100)` return 503 `requests_closed` with plain-English copy ("Please call the shop"). Accepted risk: an attacker with many IPs can fill the queue; the owner rejects them and can add an age-out later.
4. Username: `USERNAME_RE`, then `pg_advisory_xact_lock(hashtext('user:<name>'))` (same trick as `create_account`), then 409 `username_taken` if a profile exists or a pending request holds the name. [VERIFIED: services/accounts.py:136-140]. This reveals which usernames exist; accepted (rate limit, retailers' usernames are not secrets).
5. Create the Supabase user **already banned in one call**: the Admin create-user handler accepts `ban_duration` (`"none"` or any Go duration) and applies the ban in the same transaction. [CITED: github.com/supabase/auth internal/api/admin.go `adminUserCreate`: `BanDuration string 'json:"ban_duration"'`, `if params.BanDuration != "none" { duration, err = time.ParseDuration(...)`; invalid value gives 400]. Extend the protocol: `create_user(email, password, *, banned: bool = False)`; Supabase adapter sends `ban_duration: BAN_FOREVER` (`"876000h"`) [VERIFIED: services/auth_admin.py:198 `BAN_FOREVER = "876000h"  # about 100 years; Supabase has no "permanent" ban`]; the local adapter stores `banned: True` (its `verify_password` already refuses banned users, :162). Orphan handling reuses `_adopt_orphan` but must also call `set_banned(True)`.
6. DB (one commit): `Profile(id=user_id, username, role="member", is_active=False, must_change_password=False, business fields, state from code)` and `AccountRequest(status="pending", username, user_id, email, ..., token_hash=sha256(token))`. On any DB failure after the auth user exists, `delete_user` (compensate), as `create_account` does. [VERIFIED: services/accounts.py:177-185]
7. Status token: `secrets.token_urlsafe(32)` (256 bits), only the SHA-256 hex is stored (unique column), the plain token is returned once. A 256-bit random token needs no slow hash. Look up by hash equality, then `hmac.compare_digest` the two digests (defence in depth). Response: `{status: "pending", token}`.

`GET /account-requests/status` reads header `X-Status-Token` (not `Authorization`, so it never looks like a JWT to the walkers or proxies). A tiny first dependency returns **401** `invalid_status_token` for a missing or unknown token (declared before `get_db`, so the DB-less walker app also sees 401). Body: `{status, reason}` only, where `reason` is set only for `rejected`. No username, e-mail or id in the answer.

**Interaction with `check_supabase.signup_disabled`:** unchanged and must stay on. `POST /auth/v1/admin/users` with the service key works whatever `disable_signup` is (Phase 2 already creates members that way), while a public `/auth/v1/signup` stays closed. [VERIFIED: scripts/check_supabase.py:133-135 `if self._auth_settings().get("disable_signup") is not True`]. Optional new check `pending_requests_banned`: every pending request's auth user has `banned_until` set.

### Pattern 9: Account request - accept and reject (admin)

`GET /admin/account-requests?status=pending|approved|rejected&page=`, `POST /admin/account-requests/{id}/approve`, `POST /admin/account-requests/{id}/reject` `{reason?: ≤500 chars}`; all behind `require_admin`, all audited.
- **Approve:** lock the request row; 409 `not_pending` unless pending; `auth_admin.set_banned(user_id, False)` **first** (failure returns 502 and changes nothing, like `activate_account` [VERIFIED: accounts.py:363-366]); then `profile.is_active = True`, request `approved` with `decided_by/decided_at`; audit; commit; then e-mail the requester in a background task. Return `email_queued: bool` so the admin sees when no sender is configured.
- **Reject:** lock the request row; `auth_admin.delete_user(user_id)` first (a 404 is a no-op, so a retry after a half failure is safe); delete the profile row; request `rejected` with `reject_reason`; audit; commit. The partial unique index on pending usernames frees the name immediately. The app shows the reason and "Apply again" with the device-saved form (never the password).
- **Guard against bypass:** the pending profile exists with `is_active=false`, so without a guard the Members screen would list it as "Deactivated" and "Reactivate" would approve it while the request row stays pending. Exclude pending-request profiles from `GET /admin/members` (or flag them) and make `activate/update/reset-password/deactivate` return 409 `pending_request` for them. [VERIFIED: services/accounts.py:352-375 `activate_account` has no such guard]
- Requests can never create admin accounts: the request model has no `role`; the profile is created with the literal `"member"`.

### Pattern 10: Admin additions (reuse Phase 2 components)

- **Routing:** add `orders` (list), `orders/:orderId` (detail), `requests` to `router.tsx` children, and nav items. The shell's `NAV_ITEMS` needs an optional `badge`; add icons `receipt` and `inbox` to the in-house `PATHS` map (no icon package). [VERIFIED: components/AppShell.tsx:19-25 and components/Icon.tsx:3-36]
- **Orders list:** copy the `MembersListPage` pattern (address-bar state, `keepPreviousData`, `DataTable`, `FilterBar`, `Pagination`, `EmptyState`). `FilterBar` has no date control: add two `<input type="date">` fields next to it using the existing `.field`/`.input` classes (or an optional `dates` prop). Member filter: a select fed by `GET /admin/members?role=member&page_size=100`. [VERIFIED: pages/members/MembersListPage.tsx; components/FilterBar.tsx]
- **Detail:** line table, totals via `formatMoney` (string only), address snapshot, status chip via `Badge`, buttons from `allowed_next`, cancel through `useConfirm` (destructive; copy: "The stock goes back to the shelf").
- **Counters:** one `useQuery(["counters"], ..., { refetchInterval: 30_000, refetchIntervalInBackground: false })` in `AppShell`, rendering `<span className="nav-badge">` with an accessible name ("3 new orders"). Export the interval constant and assert it in a test instead of faking timers.
- **Requests:** table (business, contact, phone, e-mail, requested at, status), Approve (ConfirmDialog) and Reject (dialog with reason textarea 500 max).

### Pattern 11: The v5 look in React Native

- **Tokens** (from prototype `:root`): bg `#fbf5ef`, card `#fff`, ink `#232a31`, mute `#7b8591`, line `#e8ebf0`, primary `#f26a1b`, primary-dark `#d9570f`, primary-light `#fff0e6`, green `#1ba672`, ok `#15803d`, bad `#dc2626`, warn `#b45309`, radius 14. [VERIFIED: prototype line 9 `:root{--bg:#fbf5ef;--card:#fff;--ink:#232a31;--mute:#7b8591;--line:#e8ebf0;--pri:#f26a1b;--pri-d:#d9570f;--pri-l:#fff0e6;--acc:#1ba672;...--r:14px}`]
- **Header:** `linear-gradient(160deg,#ff9a3c 0%,#f26a1b 55%,#e2491a 100%)`, padding 12/16/20, bottom radii 30, white search bar radius 16 with shadow [VERIFIED: prototype lines 239, 244]. In `expo-linear-gradient`: `colors={["#ff9a3c","#f26a1b","#e2491a"]} locations={[0,0.55,1]} start={{x:0.33,y:0}} end={{x:0.67,y:1}}` (approximation of 160deg), `paddingTop: insets.top`, `<StatusBar style="light" />`. Peach detail: `["#fff4ea","#ffe3cf"]` [VERIFIED: prototype lines 259, 264, 280]. Floating cart bar: green `#1ba672`, radius 16, left/right 14 [VERIFIED: prototype line 277].
- **Fonts:** no font files; RN's default system font. Only the icon font from `@expo/vector-icons` loads.
- **Cart bar placement:** render `FloatingCartBar` inside each tab screen (screens sit above an opaque tab bar, so `bottom: 12` is correct) and add `insets.bottom` on stack screens with no tab bar. This avoids depending on a tab-bar-height hook.
- **Accessibility (measured):** the v5 colours fail WCAG AA for small text: white on `#f26a1b` is 3.06:1, white on the green bar 3.11:1, muted `#7b8591` on cream 3.46:1, white on the gradient's light end 2.11:1 (computed this session). Passing replacements: button background `#c2410c` (white 5.18:1), cart bar `#117a55` (white 5.33:1), muted text `#5f6b76` (5.04:1 on cream), chip text colours from v5 already pass (4.2 to 5.9). Keep the brand orange for the gradient, icons and large decorative areas. This is a deliberate small deviation from v5 to be shown to the owner. Also: `accessibilityRole="button"`, `accessibilityLabel` with the product name on ADD and stepper buttons, `accessibilityValue` for the quantity, `accessibilityLiveRegion="polite"` on the cart total, 48 dp touch targets (`hitSlop`), no fixed heights on text containers, test at 130% font scale.
- **Lists and images:** FlatList (not FlashList) with `useInfiniteQuery` (page size 20, `getNextPageParam` from `page * page_size < total`), memoised rows, `getItemLayout` for the fixed-height product row, `initialNumToRender` 10, `windowSize` 7; categories as `numColumns={3}`. Search: 300 ms debounce, `placeholderData: keepPreviousData`.
- **Authenticated images:** `<Image source={{ uri: API + thumb_url, headers: { Authorization: "Bearer " + token } }} cachePolicy="disk" />`. Facts: the cache key is the `uri` unless `cacheKey` is given; the disk cache ignores `Cache-Control`/`Expires`; Android (Glide) keeps up to 250 MB and "Cached images do not expire"; iOS keeps an unused image one week. [CITED: docs.expo.dev/versions/v58.0.0/sdk/image]. Consequences: (1) photo URLs are immutable per image id, so a URI cache key is safe; (2) a cached photo needs no token, so token rotation does not refetch; (3) after sign-out the photos stay on the phone unless the app clears them: call `Image.clearDiskCache()` and `clearMemoryCache()` in `endSession` (IN-03 for the app); (4) the server header `Cache-Control: private, max-age=86400` [VERIFIED: routers/media.py:28] only matters to the admin browser, where it should become `private, no-store` because the admin already caches Blobs in React Query for the session (`staleTime: Infinity` in `AuthImage` [VERIFIED: components/AuthImage.tsx]). Fall back to the product emoji tile when `thumb_url` is null or the load fails. Keep the headers object memoised; refresh the token via a ref updated on `TOKEN_REFRESHED`.
- **Safe areas:** Android edge-to-edge means the header must add `insets.top` and bottom bars `insets.bottom`; `SafeAreaProvider` is supplied by expo-router. [ASSUMED for SDK 58 specifics; standard since edge-to-edge became mandatory]

### Pattern 12: Home endpoint contract (roadmap cross-phase thread)

`GET /home` returns `{"banners": [], "product_of_the_day": null, "featured": [], "categories": [CategoryNode...]}` now; Phase 4 fills the first three. Declare the Pydantic model with the final field names today so the app never changes shape.

### Anti-Patterns to Avoid

- **Trusting a client total or price** anywhere, including "just for display" fields in request bodies.
- **Reading stock, then updating** without the row lock (lost update); or locking products in input order (deadlock).
- **Sending e-mail or push before commit, or inside the request transaction.**
- **Passing the request's `Session` into a background task.**
- **A Postgres SEQUENCE for order or invoice numbers** (gaps on rollback).
- **Calling any expo-notifications API in Expo Go** (throws on Android).
- **Dynamic `process.env[...]`** for `EXPO_PUBLIC_*` (not inlined).
- **A new public route without a limiter, a body cap and a walker entry.**
- **Putting the Supabase service key, SMTP password or Expo access token anywhere under `mobile/`.**

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Atomic stock and numbering | Python-side read-modify-write, an in-memory counter | Row locks, `UPDATE ... SET stock_qty = stock_qty - q`, `INSERT ... ON CONFLICT DO UPDATE` counter | Races, restarts, multiple workers later |
| Money rounding | float math, JS Number | `Decimal` + `quantize(ROUND_HALF_UP)` (server), BigInt paise (display) | GST per line must match to the paisa |
| CSV injection defence | A second escaper for orders | Extract and reuse `_safe` from `csv_products.py` | One tested implementation |
| Rate limiting | A dict of timestamps | `limits.MovingWindowRateLimiter` as in `PasswordRateLimiter` | Already installed, tested, fail-closed |
| E-mail address validation | A new regex | Extract `_email_valid` and the provider-typo check from `admin_settings.py` into `services/emailcheck.py` | Same rules in settings and requests |
| GSTIN check digit | A new algorithm | `gstin_checksum_ok` in `services/gst_states.py` (mirrored by `gstinChecksumOk` in admin) | Already tested [VERIFIED: gst_states.py:58-74] |
| Pagination, sort, search escaping | Ad-hoc `LIMIT` | `core/pagination.py` (`paginate`, `parse_sort`, `like_escape`) | Allow-listed sort, stable order |
| Audit rows | Custom log table writes | `audit.record(...)` | Secret-key scrub built in |
| Session storage encryption | Own AES on top of AsyncStorage | `expo-secure-store` + chunk adapter | Keystore-backed, fewer packages |
| Token hashing for status tokens | bcrypt/argon2 | `secrets.token_urlsafe(32)` + SHA-256 | 256-bit random input needs no slow hash |
| Expo push transport | A FCM client | Expo push HTTP API via `httpx` | Free, one endpoint, handles APNs/FCM |
| Mobile test runner glue | Custom Babel/Jest setup | `jest-expo` preset | Maintained by Expo |

**Key insight:** every risky piece of this phase (locks, rounding, limiter, CSV safety, audit, lockdown) already has a tested Phase 1 or 2 implementation; the plans should extract and call them, not rewrite them.

## Runtime State Inventory

Not a rename phase, but two data-bearing carry-overs touch live state.

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | Live demo member `ramesh` has GSTIN `33ABCDE1234F1Z5`, whose check digit is wrong (correct final character is `7`: `33ABCDE1234F1Z7`) [VERIFIED: seed/data.py:86; check digit computed with `gstin_checksum_ok`/`gstin_check_char` this session: `False`, expected `7`]. The seed only inserts, never updates [VERIFIED: seed/__init__.py docstring "``seed`` only ever inserts"] | Fix `DEMO_MEMBER` for new databases and fixtures, AND one data fix for the live row (guarded script or edit in the admin panel). Without it, enabling the checksum makes every admin edit of `ramesh` fail with 422 |
| Live service config | Supabase: `disable_signup` must stay true; new users are created banned via Admin API | `check_supabase.py` before and after; no dashboard change |
| OS-registered state | None | None |
| Secrets/env vars | New backend `.env` names: `SMTP_*`, `RATE_LIMIT_ACCOUNT_REQUEST`, `ACCOUNT_REQUEST_MAX_PENDING`, optional `EXPO_ACCESS_TOKEN`; new `mobile/.env.local` with three public values | Add to `backend/.env.example` (names only) |
| Build artifacts | None yet (`mobile/` does not exist) | None |

## Common Pitfalls

### Pitfall 1: Expo Go version and sign-in
**What goes wrong:** the phone's Expo Go opens only one SDK; SDK 58 Expo Go was "coming in the next few weeks" on 2026-10-21 and the Play listing was not confirmable here; SDK 59 canary already exists, so the store Expo Go will move again soon. [CITED: expo.dev/blog/how-to-upgrade-to-sdk-58 "comes to the App Store and Google Play in the next few weeks, and it supports only SDK 58"]. Separately, since 2026-09-03 Expo Go requires sign-in to the same Expo account in the CLI and app, **on physical iOS devices only for now**; Android is unaffected "currently" but the changelog says it "will be extended to the Android version in the future". [CITED: docs.expo.dev/troubleshooting/expo-go-sign-in-required; expo.dev/changelog/expo-go-57-login]
**How to avoid:** Wave 0 task: confirm the SDK shown by Expo Go on the owner's phone (`npx expo start`, scan; a mismatch shows "incompatible"); if it is 57, use the fallback pins. Plan the move to a dev build before SDK 59 lands. If Android sign-in is introduced, a free Expo account is enough (Owner Action).
**Warning signs:** "Project is incompatible with this version of Expo Go".

### Pitfall 2: Remote push in Expo Go
**What goes wrong:** `getDevicePushTokenAsync`/`addPushTokenListener` throw on Android in Expo Go. **How to avoid:** `isRunningInExpoGo()` guard and lazy import (Pattern 7); never put push registration in code that runs at module load.

### Pitfall 3: Overselling and deadlocks
**What goes wrong:** two members both pass a stock check; or two orders lock the same two products in opposite order. **How to avoid:** cart-row lock, `ORDER BY id FOR UPDATE`, atomic decrement, DB CHECK `stock_qty >= 0`, `lock_timeout`. **Warning signs:** a test that passes only with `time.sleep`.

### Pitfall 4: Public route breaks the walkers
**What goes wrong:** `find_open_routes` expects 401 for everything except `GET /health`; `routes_missing(authenticate, ...)` and `routes_open_to_must_change` also assume only two public routes, and `test_public_routes_are_exactly_health_and_the_razorpay_webhook` pins the set. [VERIFIED: tests/test_deny_by_default.py:69-88, 228-229, 255-278]. A public POST in the DB-less walker app answers 503 (`get_db` runs before body validation), not 422. **How to avoid:** add the two routes to `PUBLIC_ROUTES` in `main.py` AND change the tests deliberately: a `PUBLIC_UNAUTHENTICATED_STATUS` map (`GET /health` 200, webhook 401, `GET /account-requests/status` 401, `POST /account-requests` 503), update the pinned set test, and add two new walkers: every public route depends on its rate limiter (via `flattened_calls`), and no public route depends on `authenticate`. Add a canary proving the walker catches a public route without a limiter.

### Pitfall 5: New tables and the lock-down
**What goes wrong:** a table without RLS or with default grants fails `lockdown_violations` and `check_supabase`. **How to avoid:** copy `_lock_down` into 0004 (do not import from 0002; applied migrations are never edited) and call it for `account_requests` and `number_counters`. Update `test_schema.py` deliberately: `EXPECTED_TABLES` (+2), `test_models_match_the_17_tables`, `MIGRATION_0002_TABLES`, and replace `test_revision_0003_follows_0002_and_is_head` with a 0004 head test. [VERIFIED: tests/test_schema.py:17-37, 353-354, 401-405]. Every table keeps a uuid `id` and timestamps (a schema test iterates `EXPECTED_TABLES`).

### Pitfall 6: Race tests that pollute or flake
**What goes wrong:** `db_session` wraps everything in one rolled-back transaction on one connection, so concurrency cannot happen there; committed rows from a race test leak into later tests; the shared `db_engine` fixture allows only 2 connections. **How to avoid:** a module-scoped dedicated schema (`dbutil.new_schema_name()` + `create_schema` + `migrate`, dropped at teardown) and its own engine with `pool_size=4`. [VERIFIED: tests/conftest.py:74 `engine = make_engine(test_database_url, db_schema, pool_size=2, max_overflow=0)`; tests/dbutil.py helpers]. See Code Examples for the deterministic lock-wait proof.

### Pitfall 7: "Ignored" versus "rejected" client prices
See Pattern 3: `extra="ignore"` on cart/order bodies only; test both a stray `price` and a stray `total`.

### Pitfall 8: Pending-request profiles leak into the admin Members flow
See Pattern 9 guard. Also exclude them from any "members" dropdown in the Orders filter.

### Pitfall 9: GSTIN checksum turns on at the wrong time
Enabling `gstin_checksum_ok` inside `accounts.normalise_gstin` (used by create, update and the request model) breaks fixtures `33ABCDE1234F1Z5` in `tests/test_admin_members.py:38,630` and `admin/src/pages/members/MemberFormPage.test.tsx:177`. Change them to `...Z7` in the same commit, and update the admin member form to use `gstinChecksumOk` with the existing wording ("This GSTIN's last character doesn't match - please check for a typo."). [VERIFIED: grep results; routers/admin_settings.py message constants]

### Pitfall 10: Rate limit shared by 50 members
The app-wide limit is 120/minute per socket address; behind Caddy in production every member shares one address until Phase 5. A busy hour of 50 retailers will trip it. The app must debounce stepper writes (about 400 ms), batch nothing sensitive, show a friendly 429 message and back off; raise `RATE_LIMIT_DEFAULT` or fix the proxy headers in Phase 5. [VERIFIED: core/ratelimit.py docstring lines 9-10, config.py:106]

### Pitfall 11: Query cache not cleared on every session end (AR-09/IN-02)
The admin provider clears the cache only in `signOut` and `reauthLogout`; the `SIGNED_OUT` listener (lines 123-130) and the "expired, no dirty form" branch (lines 155-168) skip it. [VERIFIED: admin/src/auth/AuthProvider.tsx lines 123-130 `if (event === "SIGNED_OUT") { setState(... status: "signed-out" ...) }` and 163-164 `await supabase.auth.signOut({ scope: "local" }); setState({ status: "signed-out", ...sessionEnded })`]. Fix: call `queryClient.clear()` in both. Test: capture the `onAuthStateChange` callback from `fakeAuth.onAuthStateChange.mock.calls[0][0]`, seed the cache, fire `SIGNED_OUT`, assert empty (the Vitest fake supports this). Mirror the same single-function design in the mobile provider.

### Pitfall 12: Header injection and PII in logs
Business names go into e-mail subjects: use `EmailMessage` and strip control characters. Log only exception classes for SMTP and push failures; never log recipients, bodies, tokens, passwords or e-mail addresses (D-11).

### Pitfall 13: Windows firewall and LAN
Inbound allow rules are needed for the API (8000) and Metro (8081); the Wi-Fi network profile must be Private or the rule must cover Public; a guest network with client isolation blocks the phone. The laptop's LAN IP changes with DHCP, which breaks a hard-coded `EXPO_PUBLIC_API_BASE_URL`; in development fall back to the Metro host from `Constants.expoConfig.hostUri`. [ASSUMED for the firewall rule syntax; CITED: docs.expo.dev/troubleshooting/development-server-connection says a firewall or proxy can block the phone and a tunnel is the workaround]

### Pitfall 14: `Intl` and `en-IN` in Hermes, and `.env` edits
Format money and dates with pure functions (Pattern 3). `.env` changes need an app reload, not a Metro restart. [CITED: docs.expo.dev/guides/environment-variables]

## Code Examples

### Chunked SecureStore adapter (supabase-js `storage`)

```ts
// Source: design above; expo-secure-store API: getItemAsync/setItemAsync/deleteItemAsync [CITED: docs.expo.dev SecureStore]
import * as SecureStore from "expo-secure-store";
const CHUNK = 1500;
const opts = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

async function removeAll(key: string) {
  const n = Number((await SecureStore.getItemAsync(`${key}.n`)) ?? 0);
  await Promise.all([...Array(n).keys()].map((i) => SecureStore.deleteItemAsync(`${key}.${i}`)));
  await SecureStore.deleteItemAsync(`${key}.n`);
}
export const chunkedSecureStorage = {
  async getItem(key: string) {
    const n = Number((await SecureStore.getItemAsync(`${key}.n`, opts)) ?? 0);
    if (!n) return null;
    const parts = await Promise.all([...Array(n).keys()].map((i) => SecureStore.getItemAsync(`${key}.${i}`, opts)));
    return parts.some((p) => p === null) ? null : parts.join("");
  },
  async setItem(key: string, value: string) {
    const old = Number((await SecureStore.getItemAsync(`${key}.n`, opts)) ?? 0);
    const parts = value.match(new RegExp(`.{1,${CHUNK}}`, "gs")) ?? [""];
    for (let i = 0; i < parts.length; i++) await SecureStore.setItemAsync(`${key}.${i}`, parts[i], opts);
    await SecureStore.setItemAsync(`${key}.n`, String(parts.length), opts); // count last
    for (let i = parts.length; i < old; i++) await SecureStore.deleteItemAsync(`${key}.${i}`);
  },
  removeItem: removeAll,
};
```

### Supabase client and AppState (module level, once)

```ts
// Source: supabase examples/auth/expo-social-auth + auth-startautorefresh docs [CITED]
export const supabase = createClient(process.env.EXPO_PUBLIC_SUPABASE_URL!, process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!, {
  auth: { storage: chunkedSecureStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
});
AppState.addEventListener("change", (s) => {
  focusManager.setFocused(s === "active");
  if (s === "active") supabase.auth.startAutoRefresh(); else supabase.auth.stopAutoRefresh();
});
```

### Order number counter (inside the placement transaction)

```python
# Source: design above. SQLAlchemy 2.1 postgresql.insert upsert; counter row lock held to commit.
from sqlalchemy.dialects.postgresql import insert
stmt = insert(NumberCounter).values(kind="order", financial_year=fy, last_seq=1)
stmt = stmt.on_conflict_do_update(
    index_elements=["kind", "financial_year"],
    set_={"last_seq": NumberCounter.last_seq + 1},
).returning(NumberCounter.last_seq)
seq = db.execute(stmt).scalar_one()
order_no = f"ORD/{fy_start % 100:02d}-{(fy_start + 1) % 100:02d}/{seq:05d}"   # ORD/26-27/00001
```

### Per-line GST (server)

```python
from decimal import Decimal, ROUND_HALF_UP
CENT = Decimal("0.01")
def line_amounts(price: Decimal, qty: int, gst_rate: Decimal):
    sub = (price * qty).quantize(CENT)
    gst = (sub * gst_rate / Decimal(100)).quantize(CENT, rounding=ROUND_HALF_UP)
    return sub, gst, sub + gst            # 24 x 100.00 @ 5 -> 2400.00, 120.00, 2520.00
```

### Deterministic lock-wait proof (backend test, dedicated schema)

```python
# Holder session takes the product lock; placement must BLOCK, then see the new stock.
def test_placement_waits_for_the_row_lock_then_rechecks_stock(race_engine, world):
    holder = Session(race_engine); holder.execute(select(Product).where(Product.id == world.tea).with_for_update())
    result = {}
    t = threading.Thread(target=lambda: result.update(run_place_order(race_engine, world.ramesh)))
    t.start()
    deadline = time.monotonic() + 15
    while not _some_backend_waits_on_lock(race_engine) and time.monotonic() < deadline:
        time.sleep(0.05)                                    # bounded poll, not a fixed sleep
    assert _some_backend_waits_on_lock(race_engine)         # pg_stat_activity wait_event_type = 'Lock'
    holder.execute(update(Product).where(Product.id == world.tea).values(stock_qty=0)); holder.commit()
    t.join(15)
    assert result["status"] == 409 and result["code"] == "cart_invalid"
```
Plus a Barrier-started two-thread test (two members, stock for exactly one cart): exactly one `201`, one `409`, `stock_qty == 0`, one order, one `order_placed` movement, repeated 3 times.

### Expo Go guard

```ts
import { isRunningInExpoGo } from "expo";
import * as Device from "expo-device";
export async function registerForPush(api: Api) {
  if (isRunningInExpoGo() || !Device.isDevice) return "unavailable";   // degrade gracefully (D-02)
  const Notifications = await import("expo-notifications");
  await Notifications.setNotificationChannelAsync("orders", { name: "Orders", importance: Notifications.AndroidImportance.HIGH });
  const { status } = await Notifications.requestPermissionsAsync(); if (status !== "granted") return "denied";
  const projectId = Constants.expoConfig?.extra?.eas?.projectId; if (!projectId) return "unavailable";
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  await api.put("/me/device", { token: data, platform: Platform.OS });   // 'android' | 'ios'
  return "registered";
}
```

### `write_mobile_env.py` (mirror of `write_admin_env.py`)

Reuse `is_public_key` (move it to a shared module so both scripts import it), refuse a service key, a non-https Supabase URL or any line break, write `mobile/.env.local` with exactly three keys (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_API_BASE_URL=http://<lan-ip>:8000`), print "Wrote mobile/.env.local (3 values, not shown)". LAN IP: `socket.socket(AF_INET, SOCK_DGRAM).connect(("10.255.255.255", 1)); getsockname()[0]` (no packet is sent for a UDP connect) [ASSUMED standard technique], with `--api-url` override because VPN and Hyper-V adapters can fool it. Test like `test_write_admin_env.py` (refuses service key, writes only allow-listed values, no value printed). `.env.local` is already gitignored by the root `.env.*` rule [VERIFIED: .gitignore lines `.env`, `.env.*`, `!.env.example`].

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Remote push testable in Expo Go | Dev build + FCM V1 + EAS projectId required on Android | SDK 53 | NTF-01 needs the owner's EAS/Firebase setup |
| `react-test-renderer` for RN tests | `@testing-library/react-native` 14 on `test-renderer` | React 19 | Do not add react-test-renderer |
| Supabase-recommended AES key in SecureStore + AsyncStorage | Chunked SecureStore (this project's choice, D-01) | n/a | One fewer package; Supabase's own docs still show the AsyncStorage variant |
| `react-native-url-polyfill` | Expo's built-in WinterCG `URL` | SDK 52 | Skip the package [ASSUMED version boundary; Supabase example no longer imports it] |
| Expo Router native tabs under `unstable-` | `expo-router/native-tabs` | SDK 58 | Not used here; JS tabs are enough |
| Login optional in Expo Go | Required on physical iOS (Android announced as future) | 2026-09-03 | Owner Action fallback |

**Deprecated/outdated:** `react-test-renderer`; `InteractionManager` (removed in RN 0.88, use `requestIdleCallback`); deep imports from `react-native/Libraries/*` (type errors in 0.88). [CITED: expo.dev/blog/how-to-upgrade-to-sdk-58]

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The store Expo Go on the owner's phone supports SDK 58 | Standard Stack, Pitfall 1 | App will not open; switch to SDK 57 fallback pins (no code change) |
| A2 | Android Expo Go still does not require sign-in | Pitfall 1 | Owner needs a free Expo account earlier than planned |
| A3 | Quantity rule is `(qty - moq) % step == 0` (prototype) rather than `qty % step == 0` | Pattern 3 | Differs only for products whose MOQ is not a multiple of the step; none are seeded |
| A4 | `extra="ignore"` (not forbid) is the right reading of "a price changed in a captured request is ignored" | Pattern 3 | If the owner prefers rejection, flip one config line and the test |
| A5 | Timeline via four `*_at` columns is enough (no events table) | Pattern 4 | A later "who changed it" view would need the audit log (already written) |
| A6 | Windows `netsh advfirewall` rule syntax and Private-profile behaviour | Pitfall 13, Owner Actions | The GUI "Allow access" prompt is the documented fallback |
| A7 | Hermes `Intl` en-IN output varies by device | Pattern 3 | Pure formatters are harmless if Intl was fine |
| A8 | EAS development builds use the debug variant, which allows cleartext LAN HTTP | Owner Actions | Dev build could not reach `http://<ip>:8000`; set cleartext via `expo-build-properties` in the development profile only |
| A9 | EAS free tier build quota is enough for a few dev builds | Owner Actions | Owner waits in a queue or builds locally |
| A10 | `expo export --no-bytecode` output scanned for secrets covers the bundle | Validation | A secret in native config would not appear in JS; there is none by design |
| A11 | Edge-to-edge insets behave as described for SDK 58 | Pattern 11 | Header/bars overlap on some phones; fix with insets |
| A12 | Gmail app password and Brevo free limits are as third-party guides state | Pattern 7 | Owner picks the other provider; code is provider-agnostic |

## Open Questions (RESOLVED)

All eight questions were resolved by the orchestrator under the owner-approved autonomy rules on 2026-12-10 (03-CONTEXT.md D-16..D-24); each item ends with its RESOLVED line.

1. **Which SDK does the owner's Expo Go support?**
   - Known: SDK 58 is `latest` on npm and listed as "SDK 58 (latest)" on expo.dev/go; Play/App Store release was "next few weeks" as of 2026-10-21.
   - Unclear: whether the Play Store version is 58 today.
   - Recommendation: Wave 0 check; default to SDK 58, switch to the 57 fallback pins if it fails. Move to a dev build before SDK 59.
   - RESOLVED: D-16 — target Expo SDK 57 with the fallback pins (SDK 58 Expo Go was not yet in the Play Store); the SDK upgrade with the dev build is a Phase 4 task.
2. **Does Android Expo Go now require an Expo login?** Docs say Android is unaffected "currently". Recommendation: proceed without; ask the owner for a free account only if the app refuses to open.
   - RESOLVED: D-17 — all push code is guarded with isRunningInExpoGo() and a lazy import; an Android Expo Go login, if it is ever required, becomes an owner action (free Expo account), not a blocker.
3. **Quantity rule when MOQ is not a multiple of the step.** Recommendation: the prototype rule (A3); optionally add an admin product-form warning in a later phase.
   - RESOLVED: D-20 — a valid quantity is moq + k x qty_step (k >= 0), never above the available stock.
4. **Android package id and app name.** Needed in `app.json` now and not changeable after the first store upload. Recommendation: provisional `in.wholesale.retailer`-style id chosen by the owner before Phase 5; use a placeholder in Phase 3 and list it in Owner Actions.
   - RESOLVED: D-24 — placeholder name "Wholesale" and Android package id `com.wholesaleapp.member`; the owner chooses the real name and logo later.
5. **Order timeline source:** columns (recommended) versus an events table.
   - RESOLVED: D-21 — `confirmed_at`, `packed_at`, `dispatched_at`, `delivered_at` columns on `orders` (plus the existing `cancelled_at`), numbers from a `number_counters` table, `orders.idempotency_key`; all in migration 0004.
6. **Live `ramesh` GSTIN fix:** guarded script (recommended, audited, refuses unless the old value matches) versus manual admin edit.
   - RESOLVED: D-23 — a guarded, idempotent one-off script with an audit row, run once between check_supabase runs.
7. **Who is the e-mail "From"?** Gmail forces the Gmail address; Brevo needs a verified sender. Owner decision.
   - RESOLVED: D-24 — the From address is the SMTP account's own address, set in backend/.env when the owner provides it.
8. **`profiles.email`:** not stored anywhere after approval (the acceptance e-mail uses the request row). Optional nullable column in 0004 if future order e-mails to retailers are wanted; not required for Phase 3.
   - RESOLVED: D-24 — a nullable `profiles.email` column in 0004, filled from the request, so the acceptance e-mail can be sent.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js | mobile and admin tooling | yes | 24.12.0 (all resolved engines accept it) | none needed |
| npm | installs | yes | 11.7.0 | none needed |
| Python | backend, scripts | yes | 3.12.10 (venv) | none needed |
| FastAPI/SQLAlchemy/httpx/pytest/ruff | backend | yes | 0.165.0 / 2.1.9 / 0.29.0 / 9.2.0 / 0.17.6 | none needed |
| Supabase project + Postgres | tests, migrations, auth | yes (Phase 1-2 live) | n/a | none |
| `adb`, Android SDK | emulator/dev-build debugging | no | n/a | Expo Go on the owner's phone; cloud builds via EAS |
| Java | (not needed for Expo Go) | present | n/a | n/a |
| `eas-cli` | dev build (Owner Action) | no | n/a | `npx eas-cli@27.11.0` (newest release older than 14 days; 28.2.0 is 5 days old) |
| Android phone with Expo Go | UAT | owner has it | unknown SDK | see Open Question 1 |
| SMTP account (Gmail app password or Brevo) | NTF-02, acceptance e-mails | not yet | n/a | no-op sender; counter still works |
| Expo account, EAS project id, Firebase FCM V1 key | NTF-01 end to end | not yet | n/a | server side + fakes now; client degrades |
| `mobile/` directory | everything mobile | does not exist | n/a | created in this phase |

**Missing with no fallback:** none for building and automated testing. **Missing with fallback:** SMTP (no-op), push credentials (graceful degrade), adb (not required).

## Validation Architecture

(`workflow.nyquist_validation` is false in `.planning/config.json`; this section is included because the request asked for it.)

### Test Framework

| Property | Value |
|----------|-------|
| Backend | pytest 9.2.0, `backend/tests`, schemas isolated per run (`--require-db`) [VERIFIED: pyproject + conftest] |
| Admin | Vitest 5.1.1 + Testing Library (existing) |
| Mobile | jest 30.5.2 + jest-expo 58.0.15 + @testing-library/react-native 14.1.0 (new). Recommendation: **include it, but small** (about 25 tests): pure logic (money, qty, dates, chunk adapter, GSTIN), the AuthProvider branches (every session-end path clears the cache), the API client 401/403 handling, the stepper and cart bar, the login/request forms, plus one render smoke test per screen. Reason: the executor cannot drive a phone while the owner sleeps, and the riskiest client logic (secure storage, session end) is invisible to backend tests. Skip pixel/snapshot tests and Expo Router navigation tests. |
| Quick backend run | `backend\.venv\Scripts\python -m pytest backend\tests -q -x -k "cart or orders or requests or notifications"` |
| Full backend | `backend\.venv\Scripts\python -m pytest backend\tests -q --require-db` and `backend\.venv\Scripts\python -m ruff check backend --no-cache` |
| Admin | `npm --prefix admin run lint`, `npm --prefix admin test`, `npm --prefix admin run build`, `npm --prefix admin run check:secrets`, `npm --prefix admin run check:approved` |
| Mobile | `npm --prefix mobile run typecheck` (tsc --noEmit), `npm --prefix mobile run lint` (oxlint), `npm --prefix mobile test`, `npx --prefix mobile expo install --check`, `npm --prefix mobile run bundle` (= `expo export --platform android --no-bytecode`), `npm --prefix mobile run check:secrets`, `npm --prefix mobile run check:approved` |
| Live | `backend\.venv\Scripts\python backend\scripts\check_supabase.py` before and after migration 0004 |

### Phase Requirements → Test Map (per success criterion)

| # | Criterion | Behavior | Type | Automated command | File |
|---|-----------|----------|------|-------------------|------|
| 1 | Login, forced change, stay signed in, secure storage | chunk adapter round-trip (10 KB, non-ASCII, missing chunk), auth state machine, forced change route, existing `/me/password` flow | jest + pytest | `npm --prefix mobile test -- secureStorage AuthProvider` ; `pytest backend\tests\test_password_change.py -q` | Wave 0 (new mobile tests) |
| 2 | All screens, v5 look, steppers, out-of-stock cannot be added | per-screen render smoke, stepper MOQ/step/line total, ADD disabled for `out_of_stock`, tokens file equals prototype values | jest + export | `npm --prefix mobile test -- screens stepper theme` ; `npm --prefix mobile run bundle` | Wave 0 |
| 3 | Server cart, 4,914, client price ignored, MOQ/step refused | reference vector, below-MOQ and off-step 422/409, stray `price`/`total` ignored, cart survives a new token, no `stock_qty` in responses | pytest | `pytest backend\tests\test_cart.py -q` | Wave 0 `test_cart.py` |
| 4 | Place, race, cancel, reorder, 404 | placement snapshot and ledger, `cart_invalid` listing, idempotent replay, counter numbering per FY and no gaps after rollback, two-thread race, lock-wait proof, cancel restores stock, reorder skips, other member's order/cancel/reorder is 404 | pytest | `pytest backend\tests\test_orders.py backend\tests\test_orders_race.py -q` | Wave 0 |
| 5 | Admin orders, transitions, push, e-mail, counter | list filters (status/member/date IST bounds), detail `allowed_next`, invalid transition 409 for every pair, CSV injection cells, push called with right text after commit and not on rollback, e-mail no-op logs no content, failure of a sender never fails the order; admin screens; counter badge | pytest + vitest | `pytest backend\tests\test_admin_orders.py backend\tests\test_notifications.py -q` ; `npm --prefix admin test -- orders requests AppShell` | Wave 0 |
| 6 | Account requests | public limits (429 on the 6th/hour), honeypot creates nothing, body cap 413, pending cap 503, auth user created banned (spy), profile inactive, token stored hashed and compared, status answers only status/reason, approve unbans/activates/queues e-mail, reject deletes auth user and profile and frees the name, re-apply works, Members screen cannot reactivate a pending request, admin role impossible, walkers updated | pytest + vitest + jest | `pytest backend\tests\test_account_requests.py backend\tests\test_deny_by_default.py -q` ; `npm --prefix admin test -- requests` ; `npm --prefix mobile test -- request` | Wave 0 |
| carry | AR-09/IN-02, IN-03, GSTIN | `SIGNED_OUT` clears the admin query cache; `/media` sends `no-store`; checksum enforced in create/update; seed GSTIN valid | vitest + pytest | `npm --prefix admin test -- AuthProvider` ; `pytest backend\tests\test_media.py backend\tests\test_admin_members.py backend\tests\test_seed.py -q` | existing files edited |

### Sampling Rate
- **Per task commit:** the relevant quick command above.
- **Per wave merge:** full backend + admin lint/test/build + mobile typecheck/lint/test.
- **Phase gate:** everything above green, `check_supabase.py` passes (also after 0004 on the live project), `npm audit` baseline recorded, then the owner phone checklist.

### Wave 0 Gaps
- [ ] `backend/tests/test_cart.py`, `test_orders.py`, `test_orders_race.py` (dedicated schema fixture, `race_engine` with `pool_size=4`), `test_admin_orders.py`, `test_account_requests.py`, `test_notifications.py` (MockTransport + fake SMTP), `test_devices.py`, `test_home.py`, `test_write_mobile_env.py`, `test_money.py`
- [ ] shared ownership fixtures (`make_member`, `member_headers`, `make_order`) in `conftest.py` for reuse in Phase 4
- [ ] edits to `test_deny_by_default.py`, `test_schema.py`, `test_admin_members.py`, `test_media.py`, `test_seed.py`
- [ ] `mobile/` scaffold, `jest.config.js` (`preset: "jest-expo"`, plus the `transformIgnorePatterns` from the Expo docs including `standard-navigation`), `.npmrc`, `check-approved.mjs`, `check-secrets.mjs`
- [ ] admin tests for Orders, Requests, counters, AuthProvider cache clearing

## Security Domain

Config: `security_enforcement` true, ASVS level 1, block on high. [VERIFIED: .planning/config.json]

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | Supabase password sign-in; banned-until-approved accounts; password 10-72 bytes; `user_banned` handled |
| V3 Session Management | yes | SecureStore, refresh on foreground only, `endSession` clears everything, other sessions revoked on password change (existing) |
| V4 Access Control | yes | `require_member`, `member_id` scoping with 404, `require_admin` on `/admin/*`, walkers |
| V5 Input Validation | yes | Pydantic models (`forbid` on public, `ignore` on cart/order), allow-listed sort, LIKE escaping, honeypot, body caps |
| V6 Cryptography | yes | `secrets.token_urlsafe(32)` + SHA-256 for status tokens, `hmac.compare_digest`; no custom crypto |
| V7 Logging/Errors | yes | classes only; no tokens, passwords, e-mails, bodies |
| V8 Data protection | yes | `account_requests` holds e-mail/phone: RLS lock-down, never in public responses |
| V13 API | yes | per-IP limits, fail-closed storage, `max_body_size` |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Overselling the last units | Tampering | Row locks, atomic decrement, DB CHECK |
| Price/total tampering in a captured request | Tampering | Server recomputation; body extras ignored |
| IDOR on orders | Info disclosure | `member_id` filter, uniform 404 |
| Public request spam / queue fill | DoS | 5/hour/IP, 100 pending cap, 16 KB body, honeypot; accepted: distributed fill |
| Username enumeration via `username_taken` | Info disclosure | accepted (rate limited) |
| Status-token theft/guessing | Spoofing | 256-bit random, hash-only storage, answers only status/reason |
| Pending request used to log in or order | Elevation | account banned at Supabase and `is_active=false`; members screen guard |
| E-mail header injection / secret leakage | Tampering | `EmailMessage`, sanitised subjects, no content logging |
| Push to a stranger after phone changes hands | Info disclosure | token upsert moves ownership; logout and deactivate delete tokens |
| CSV formula injection in order export | Tampering | shared `csvsafe` writer |
| Duplicate submit / replay | Tampering | `Idempotency-Key` + cart-row lock |
| Lock starvation | DoS | `lock_timeout` 5 s, short transactions |
| Secrets in the app bundle | Info disclosure | allow-list env script, `check-secrets` on the export |
| Cached photos on a shared phone | Info disclosure | `clearDiskCache` on session end |

## Owner Actions

1. **Phone test (can be done as soon as the plans execute):** install Expo Go from Google Play; note which SDK it supports. Put the phone and laptop on the same Wi-Fi (not a guest network); set that network to Private in Windows. In PowerShell from `D:\WholesaleApp`:
   - `backend\.venv\Scripts\python backend\scripts\write_mobile_env.py` (once; prints "3 values, not shown")
   - `backend\.venv\Scripts\python -m uvicorn app.main:create_app --factory --app-dir backend --host 0.0.0.0 --port 8000` and click **Allow** on the Windows Firewall prompt (Private networks). If there was no prompt, in an administrator PowerShell: `netsh advfirewall firewall add rule name="Wholesale API" dir=in action=allow protocol=TCP localport=8000 profile=private` and the same for 8081 (Metro). [ASSUMED syntax]
   - `npm --prefix mobile start`, scan the QR code with Expo Go. First check `http://<laptop-ip>:8000/health` in the phone's browser.
   - Sign in as `ramesh` (temporary password from the seed passwords file), set a new password, add 24 Premium Tea + 24 Basmati Rice and confirm the cart shows ₹4,680.00 + ₹234.00 GST = ₹4,914.00, place the order, watch it appear in the admin panel with the counter, move it to Confirmed, cancel another order and confirm stock returns, then use "Request an account" with a new username and approve it on the Requests screen.
2. **E-mail sender (NTF-02 and acceptance e-mails):** choose Gmail (turn on 2-Step Verification, create an app password for "Mail", use your Gmail address as `SMTP_USERNAME` and `SMTP_FROM`) or Brevo (free account, create an SMTP key, verify a sender address). Put the values in `backend/.env` yourself (never in chat or the repo) and set the alert e-mail in Admin > Settings. Then run the planned `send_test_email.py`.
3. **Expo account and push (NTF-01 end to end):** create a free Expo account; run `npx eas-cli@27.11.0 login`, `eas init` (creates the project id), create a Firebase project and upload its FCM V1 service-account key to Expo, then `eas build --profile development --platform android` and install the APK on the phone. Until then the app skips push cleanly. This dev build is also needed in Phase 4 (Razorpay native module) and before Expo Go moves to SDK 59.
4. **Decisions needed eventually:** Android package id and app name (Open Question 4), confirmation that the small colour changes for readability are acceptable, and whether to keep the "multiples of step" wording or the prototype rule (Open Question 3).

## Project Constraints (from CLAUDE.md)

- **Stack is fixed:** React Native + Expo + TypeScript for the app; React (Vite) + TypeScript admin built from scratch; FastAPI + SQLAlchemy + Alembic + Pydantic; PostgreSQL; Supabase Auth; Razorpay. Do not propose Django, Flutter or an admin kit.
- **Budget:** development and hosting tooling must be free (₹0); acceptable paid costs are payment fees, Apple Developer, Google Play and a domain. This research uses only free tiers (Expo Go, EAS free quota, Expo push, Gmail/Brevo free).
- **Security:** deny-by-default authorisation, server-authoritative prices and payment status, ownership checks on every member query, no secrets in the app.
- **Locale:** India: INR, GST, IST (fixed +05:30).
- **Hosting:** one Contabo VPS, unmanaged (Phase 5); single uvicorn worker assumption stays.
- **Workflow:** work starts through a GSD command (`/gsd-execute-phase`); no direct repo edits outside it. This research made no code changes and installed nothing into the repo.
- **User context (memory):** the owner has no coding experience; explain in simple English; ask numbered plain-text questions.

## Sources

### Primary (HIGH confidence)
- Repository files read this session: `backend/app/main.py`, `core/{auth,ratelimit,body,config,db,errors,pagination,dbsecurity}.py`, `services/{accounts,auth_admin,audit,stock,catalogue,gst_states,profiles}.py`, `models/{commerce,engagement,catalogue,profile,base}.py`, `routers/{me,catalogue,media,admin_members,admin_settings,admin_csv,webhooks}.py`, `alembic/versions/0002*,0003*`, `seed/data.py`, `scripts/{write_admin_env,check_supabase}.py`, `tests/{conftest,dbutil,fakes,test_deny_by_default,test_schema,test_member_catalogue}.py`, `admin/src/{router,auth/AuthProvider,components/*,lib/*,pages/members/*}`, `admin/package.json`, `admin/scripts/*`, `.planning/{PROJECT,REQUIREMENTS,ROADMAP,config}`, Phase 2 SECURITY/REVIEW/APPROVALS, prototype v5 CSS and JS.
- npm registry JSON and `unpkg.com/expo@58.0.26/bundledNativeModules.json`, `expo-template-default@58.0.38` (versions, dates, peer deps, engines, install scripts).
- Lockfile-only resolve and `npm audit --package-lock-only` in a scratch directory.
- Source of `expo-notifications@58.1.9` (`warnOfExpoGoPushUsage.ts`, `TokenEmitter.ts`, `getExpoPushTokenAsync.ts`).
- github.com/supabase/auth `internal/api/admin.go` (create user with `ban_duration`).

### Secondary (MEDIUM confidence, official docs fetched)
- https://expo.dev/changelog/sdk-58 and https://expo.dev/blog/how-to-upgrade-to-sdk-58 (Expo Go timing, Node 22.13/24.3, router changes)
- https://expo.dev/changelog/expo-go-57-login and https://docs.expo.dev/troubleshooting/expo-go-sign-in-required
- https://docs.expo.dev/push-notifications/sending-notifications, /push-notifications/faq, /versions/v58.0.0/sdk/notifications
- https://docs.expo.dev/versions/latest/sdk/securestore, /versions/v58.0.0/sdk/image, /versions/latest/sdk/constants
- https://docs.expo.dev/router/advanced/authentication, /develop/unit-testing, /more/expo-cli, /guides/environment-variables
- https://supabase.com/docs/reference/javascript/auth-startautorefresh, /guides/auth/debugging/error-codes, github.com/supabase/supabase examples/auth/expo-social-auth/lib/supabase.ts
- https://tanstack.com/query/v5/docs/framework/react/react-native

### Tertiary (LOW confidence, tagged ASSUMED where used)
- Third-party Gmail and Brevo limit summaries (nylas, serversmtp, brevo.com pages); Windows `netsh` syntax; Hermes `Intl` behaviour; EAS free-tier quota; debug-variant cleartext behaviour.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH for versions, dates, engines and install scripts (registry and lockfile); MEDIUM for Expo Go store availability.
- Architecture: HIGH for backend/admin (derived from the repo's own patterns and verified code); MEDIUM for RN layout details.
- Pitfalls: HIGH for the ones tied to repo code (walkers, schema tests, AuthProvider, GSTIN); MEDIUM for Windows/LAN items.

**Research date:** 2026-12-10
**Valid until:** 2026-12-17 for the pins (Expo publishes patches several times a week and SDK 59 is in canary); 30 days for the backend/admin design.
