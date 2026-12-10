---
phase: 03-member-app-cart-checkout-orders
reviewed: 2026-12-10T10:15:14Z
depth: standard
files_reviewed: 144
files_reviewed_list:
  - admin/src/auth/AuthProvider.test.tsx
  - admin/src/auth/AuthProvider.tsx
  - admin/src/auth/LoginPage.test.tsx
  - admin/src/components/AppShell.test.tsx
  - admin/src/components/AppShell.tsx
  - admin/src/components/Icon.tsx
  - admin/src/lib/counters.ts
  - admin/src/lib/gstStates.ts
  - admin/src/pages/members/MemberFormPage.test.tsx
  - admin/src/pages/members/MemberFormPage.tsx
  - admin/src/pages/orders/OrderDetailPage.test.tsx
  - admin/src/pages/orders/OrderDetailPage.tsx
  - admin/src/pages/orders/OrderStatus.tsx
  - admin/src/pages/orders/OrdersListPage.test.tsx
  - admin/src/pages/orders/OrdersListPage.tsx
  - admin/src/pages/orders/api.ts
  - admin/src/pages/requests/RejectRequestDialog.tsx
  - admin/src/pages/requests/RequestDetailPage.test.tsx
  - admin/src/pages/requests/RequestDetailPage.tsx
  - admin/src/pages/requests/RequestStatus.tsx
  - admin/src/pages/requests/RequestsListPage.test.tsx
  - admin/src/pages/requests/RequestsListPage.tsx
  - admin/src/pages/requests/api.ts
  - admin/src/router.tsx
  - admin/src/test/orderFixtures.ts
  - admin/src/test/requestFixtures.ts
  - admin/src/theme.css
  - backend/.env.example
  - backend/alembic/versions/0004_orders_requests_counters.py
  - backend/app/core/auth.py
  - backend/app/core/config.py
  - backend/app/core/ratelimit.py
  - backend/app/main.py
  - backend/app/models/commerce.py
  - backend/app/models/profile.py
  - backend/app/routers/account_requests.py
  - backend/app/routers/admin_account_requests.py
  - backend/app/routers/admin_orders.py
  - backend/app/routers/admin_settings.py
  - backend/app/routers/cart.py
  - backend/app/routers/devices.py
  - backend/app/routers/home.py
  - backend/app/routers/media.py
  - backend/app/routers/orders.py
  - backend/app/seed/data.py
  - backend/app/services/account_requests.py
  - backend/app/services/accounts.py
  - backend/app/services/auth_admin.py
  - backend/app/services/cart.py
  - backend/app/services/csv_products.py
  - backend/app/services/csvsafe.py
  - backend/app/services/emailcheck.py
  - backend/app/services/money.py
  - backend/app/services/notifications.py
  - backend/app/services/numbering.py
  - backend/app/services/order_states.py
  - backend/app/services/orders.py
  - backend/app/services/orders_csv.py
  - backend/scripts/check_supabase.py
  - backend/scripts/fix_demo_gstin.py
  - backend/scripts/send_test_email.py
  - backend/scripts/write_mobile_env.py
  - backend/tests/conftest.py
  - backend/tests/fakes.py
  - backend/tests/test_account_requests.py
  - backend/tests/test_admin_account_requests.py
  - backend/tests/test_admin_images.py
  - backend/tests/test_admin_members.py
  - backend/tests/test_admin_orders.py
  - backend/tests/test_auth_admin.py
  - backend/tests/test_cart.py
  - backend/tests/test_check_supabase.py
  - backend/tests/test_deny_by_default.py
  - backend/tests/test_devices.py
  - backend/tests/test_fix_demo_gstin.py
  - backend/tests/test_home.py
  - backend/tests/test_media.py
  - backend/tests/test_notifications.py
  - backend/tests/test_orders.py
  - backend/tests/test_orders_race.py
  - backend/tests/test_schema.py
  - backend/tests/test_write_mobile_env.py
  - mobile/.env.example
  - mobile/.gitignore
  - mobile/.npmrc
  - mobile/README.md
  - mobile/app.json
  - mobile/app/(app)/(tabs)/_layout.tsx
  - mobile/app/(app)/(tabs)/account.tsx
  - mobile/app/(app)/(tabs)/cart.tsx
  - mobile/app/(app)/(tabs)/categories.tsx
  - mobile/app/(app)/(tabs)/index.tsx
  - mobile/app/(app)/(tabs)/orders.tsx
  - mobile/app/(app)/_layout.tsx
  - mobile/app/(app)/category/[id].tsx
  - mobile/app/(app)/checkout.tsx
  - mobile/app/(app)/confirmation/[orderId].tsx
  - mobile/app/(app)/order/[id].tsx
  - mobile/app/(app)/payment/[orderId].tsx
  - mobile/app/(app)/product/[id].tsx
  - mobile/app/(app)/products.tsx
  - mobile/app/(auth)/_layout.tsx
  - mobile/app/(auth)/login.tsx
  - mobile/app/(auth)/request-account.tsx
  - mobile/app/(auth)/request-status.tsx
  - mobile/app/+not-found.tsx
  - mobile/app/_layout.tsx
  - mobile/app/change-password.tsx
  - mobile/eas.json
  - mobile/package.json
  - mobile/scripts/check-approved.mjs
  - mobile/scripts/check-secrets.mjs
  - mobile/src/api/cart.ts
  - mobile/src/api/catalogue.ts
  - mobile/src/api/orders.ts
  - mobile/src/api/requests.ts
  - mobile/src/auth/AuthProvider.tsx
  - mobile/src/auth/requests.test.tsx
  - mobile/src/auth/screens.test.tsx
  - mobile/src/auth/session.test.tsx
  - mobile/src/components/ConfirmSheet.tsx
  - mobile/src/components/OfflineBanner.tsx
  - mobile/src/components/SelectField.tsx
  - mobile/src/components/Toast.tsx
  - mobile/src/components/cart.tsx
  - mobile/src/components/catalogue.test.tsx
  - mobile/src/components/catalogue.tsx
  - mobile/src/components/checkout.test.tsx
  - mobile/src/components/orders.test.tsx
  - mobile/src/components/status.tsx
  - mobile/src/components/ui.test.tsx
  - mobile/src/components/ui.tsx
  - mobile/src/lib/api.ts
  - mobile/src/lib/format.ts
  - mobile/src/lib/gstStates.ts
  - mobile/src/lib/lib.test.ts
  - mobile/src/lib/online.ts
  - mobile/src/lib/qty.ts
  - mobile/src/lib/secureStorage.ts
  - mobile/src/lib/supabase.ts
  - mobile/src/notifications/register.test.ts
  - mobile/src/notifications/register.ts
  - mobile/src/theme/tokens.ts
  - mobile/tsconfig.json
findings:
  critical: 0
  warning: 7
  info: 13
  total: 20
  necessity: 1
status: issues_found
---

# Phase 3: Code Review Report

**Reviewed:** 2026-12-10T10:15:14Z
**Depth:** standard, with cross-file tracing where money, stock, isolation or auth are involved
**Files Reviewed:** 144
**Status:** issues_found

## Summary

**Scope.** The review covered the Phase 3 diff (`master...HEAD`, lockfiles excluded) for the backend, the admin panel and the new `mobile/` app. It read the required material first: 03-CONTEXT (D-01 to D-24), the 03-UI-SPEC sections that matter here, 03-APPROVALS, every 03-*-SUMMARY (deviations and known gaps), and 01/02-SECURITY (accepted risks AR-01 to AR-09, carry-forwards T-01-31 and AR-04).

**How the code was read.**
- Source files were read in full.
- Test files were read only for reliability: the race test uses real threads on a schema of its own with bounded polling, which is sound.
- `ruff check app scripts tests` passes.
- The DB-backed suites were not re-run, because the hard rules allow no live database writes.

**What holds up after tracing:**
- **Money.** It is Decimal end to end. GST is rounded half-up per line on the line subtotal (`money.py:18-20`). The reference cart works out exactly: 24 × 100.00 + 24 × 95.00 = 4,680.00, and GST at 5 % is 120.00 + 114.00 = 234.00, total 4,914.00. Cart and order bodies use `extra="ignore"` and read only quantity, address and notes.
- **Placement locks.** Placement locks the cart row, then the products in id order (`ORDER BY id FOR UPDATE`), then the counter row. Cancel locks the order row, then the products in id order. Every other product writer (CSV import, stock adjust, product edit) locks single rows or locks in id order. No lock cycle was found. `lock_timeout` maps to 503 `busy_try_again`.
- **Order numbers.** The `number_counters` upsert is transactional, so numbering is gap-free. A refused placement rolls the counter back.
- **Idempotency.** The idempotency lookup runs under the cart lock and is backed by the partial unique index `(member_id, idempotency_key)`. The app creates one key per Checkout visit and reuses it on every retry, so a lost response cannot create a second order.
- **Member isolation.** Every cart, order, reorder, cancel and device-remove query is scoped to `principal.user_id`, and a foreign id answers 404.
- **Admin order changes.** Status transitions come from one table. The admin path writes `order.status` audit rows, and the cancel path writes `order.cancel` audit rows.
- **Public account-request routes.** The rate limiter runs before body validation errors, the body is capped, the model uses `extra="forbid"`, there is a honeypot and a pending cap, the role is a literal `member`, the Supabase user is created banned, and a failed request deletes that user again.
- **Members guard.** It holds: pending profiles are hidden from the member list and detail, and refused with 409 in `_lock_target`.
- **Notifications.** They run after commit through `run_safely`. Only class names are logged. The SMTP subject is stripped of control and line-separator characters, and `EmailMessage` refuses CR/LF in headers.
- **Mobile app.** Session end goes through one `endSession`, which wipes the cache, both image caches and local tokens. Only `EXPO_PUBLIC_*` values are used, and `check-secrets` decodes JWT role claims. Push is guarded in Expo Go with a lazy loader. The notification order id is checked against a regex before it is put in a path. The request form never stores passwords.
- **Admin screens.** They render text through React only. `tel:` and `mailto:` links are built from cleaned values. The orders CSV passes every free-text cell through `csvsafe.safe`.
- **`fix_demo_gstin.py`.** It is guarded (username and exact old value), idempotent, and writes an audit row.

**No BLOCKERs were found.** The main concerns are:
1. **(WR-01)** Cart writes are not serialised against placement, so a cart edit made during "Place order" can be silently lost.
2. **(WR-02)** Push tokens survive a revoked session or a password reset. That is the lost-phone case, and the phone keeps getting that member's order pushes.
3. **(WR-03, WR-04)** Account-request submission is not idempotent, and a Supabase password-policy refusal is shown as a server fault. Either can leave a real applicant stuck.
4. **(WR-05)** `check_supabase` can print ALL CHECKS PASSED while the live schema is behind head.

## Warnings

### WR-01: Cart writes are not serialised with order placement, so a concurrent edit is silently lost

**File:** `backend/app/services/cart.py:35-41, 44-64, 79-90, 102-153`; `backend/app/services/orders.py:109-132, 230`; `mobile/app/(app)/(tabs)/cart.tsx:174, 221`
**Issue:**
- **The cart lock covers only `place_order`.** It locks the cart row `FOR UPDATE` (orders.py:112-117), and the docstring says the cart row serialises competing requests. But `set_quantity`, `remove_line`, `clear_cart` and `reorder_into_cart` never take that lock. `get_or_create_cart` uses `INSERT … ON CONFLICT DO NOTHING`, and that statement takes no row lock on an existing row.
- **How a change is lost.**
  1. `place_order` reads the lines (orders.py:128-132).
  2. A PUT or reorder from another screen or device commits a changed quantity or a new line.
  3. `DELETE FROM cart_items WHERE cart_id = …` (orders.py:230) then deletes the new or updated rows, under READ COMMITTED re-evaluation.

  The member's later change disappears: a product added a moment earlier is neither ordered nor left in the cart.
- **The app does not prevent it.** The Cart screen blocks "Continue to checkout" only while quantity drafts are pending (cart.tsx:174, 221). A Remove or Undo-removal still in flight is not counted (`removing` is not part of `waiting`). So a removed line can still be ordered, and an undo can land after the order.

**Why it matters:** It loses cart data without telling the member, and the order can differ from what the member last set. The money is still server-computed, so this is not a pricing bug, but it breaks "correct bulk orders".
**Fix:** Serialise every cart write on the cart row, and delete only what was ordered:
```python
# cart.py: one helper used by set_quantity, remove_line, clear_cart, reorder_into_cart
def _lock_cart(db: Session, member_id: UUID) -> Cart:
    get_or_create_cart(db, member_id)
    return db.execute(
        select(Cart).where(Cart.member_id == member_id).with_for_update()
    ).scalar_one()

# orders.py step 4: delete exactly the lines that were priced
db.execute(delete(CartItem).where(
    CartItem.cart_id == cart_row.id,
    tuple_(CartItem.product_id, CartItem.quantity).in_(list(quantities.items())),
))
```
In `cart.tsx`, also disable Continue while `Object.keys(removing).length > 0` or `undoRemove.isPending`.

### WR-02: Push tokens survive a revoked session or a password reset, so the signed-out phone keeps getting the member's pushes

**File:** `mobile/src/notifications/register.ts:85-115`; `mobile/src/auth/AuthProvider.tsx:151-157, 236-245`; `backend/app/services/accounts.py:231-268` (compare `deactivate_account` at :369)
**Issue:**
- **The app removes the token through an authenticated call.** `unregisterPush` calls `POST /me/device/remove` from the session-end hook.
- **That call fails in exactly the involuntary cases:**
  - When the admin resets a password, `revoke_all_sessions` revokes the refresh tokens.
  - When the session is otherwise revoked, supabase-js fails its refresh, removes the stored session and fires `SIGNED_OUT`.
  - `endSession` then runs the hook. `getSession()` is already empty, so the request goes out with no bearer token and gets a 401. The error is swallowed, and the local copy of the token is deleted anyway (register.ts:107-114).
- **The server row stays tied to that member.** Only `deactivate_account` deletes device tokens (accounts.py:369); `reset_password` does not.
- **Result:** the phone the owner meant to cut off still gets that member's "Order ORD/… is on its way" pushes. This continues until another member signs in on it, and D-12 says tokens are removed on logout.

**Why it matters:** A password reset is the owner's tool for a lost or shared phone. Pushes leak order numbers and status to whoever now holds the device. This is low-sensitivity data, but it breaks D-12.
**Fix:**
- On the server, delete the member's tokens in `reset_password`, the same way `deactivate_account` does:
  ```python
  db.execute(delete(DeviceToken).where(DeviceToken.member_id == profile.id))
  ```
- On the client, keep the token in secure storage when the remove call fails with 401 or a network error, and retry the remove after the next successful sign-in, before `registerForPush` moves it.

### WR-03: Account-request submission is not idempotent, so a lost response locks the applicant out of their own username

**File:** `mobile/src/api/requests.ts:44-63, 104-136`; `backend/app/services/account_requests.py:54-136` (username check :73-81)
**Issue:**
- **The call can be cut off after the server has finished.** `submitRequest` aborts after `DEFAULT_TIMEOUT_MS` (10 s). The server side makes a Supabase Admin create call and then a DB commit, so it can take longer than that and still succeed.
- **The token is then lost.** The status token exists only in the 201 body.
- **A retry is refused.** The applicant's retry gets `409 username_taken`, because their own request is now pending (account_requests.py:73-81). The app shows "That username is already taken. Choose another."
- **The applicant is stuck.** They cannot check the status (no token) and cannot use the name they chose. If they pick another name, they create a second junk pending request that counts against the global cap of 100 and against their 5/hour limit.

**Why it matters:** This is a real user lockout on a slow mobile network, and it adds orphan pending requests for the owner to clear.
**Fix:**
- Make the submit idempotent: the app creates a random `Idempotency-Key` once per form visit and sends it as a header.
- Store only its SHA-256 on the request row, unique while the row is pending.
- When the same key arrives for the same username while the request is pending, issue a fresh status token for that row (rotate `token_hash`) instead of answering 409.
- Also raise the client timeout for this one call (for example to 30 s), because the Supabase Admin call is on the critical path.

### WR-04: A Supabase password-policy refusal is answered 502 and shown as "something went wrong on our side"

**File:** `backend/app/services/account_requests.py:90-91, 159-160`; `mobile/app/(auth)/request-account.tsx:340-346`
**Issue:**
- **The server calls a fixable problem a server fault.** `AuthAdminWeakPassword` (GoTrue refusing the chosen password: minimum length, required character classes, or leaked-password protection) becomes `ApiError(502, …, "auth_policy")`.
- **The app shows the generic server message.** It has no branch for 502 or `auth_policy`, so it falls through to `errorMessage()`: "Something went wrong on our side. Nothing was changed."
- **Retrying cannot help and costs attempts.** The applicant has no idea the password is the problem. Each retry burns one of the 5/hour attempts.
- **Any project policy stricter than the client rule (≥ 10 characters) makes the form unusable.**

**Why it matters:** This is a user-correctable validation error presented as an outage. It can block every applicant if the Supabase password policy is ever tightened.
**Fix:** Answer it as a field error. On the server:
```python
except AuthAdminWeakPassword:
    raise ApiError(422, "Choose a stronger password", "validation_error",
                   extra={"fields": {"password": "The account service refused this password. Use a longer one with letters and numbers."}}) from None
```
In the app, keep the 422 path mapping it to the password field. Do not use 502 for policy refusals; keep 502 for real upstream failures (`auth_unavailable`).

### WR-05: `check_supabase` prints ALL CHECKS PASSED while the live schema is behind head

**File:** `backend/scripts/check_supabase.py:75-96, 438-448, 489`
**Issue:**
- **Being behind head is only a note.** `compare_tables` turns "live revision != code head" into an INFO line. Tables declared by unapplied revisions are exempt.
- **The check therefore passes.** It exits 0 with "ALL CHECKS PASSED" when 0004 (or any later revision) has not been applied. In that state the API depends on `orders.idempotency_key`, `profiles.email`, `account_requests` and `number_counters`, so cart checkout, account requests and admin approval would fail with 500s.
- **Columns are never compared.** A missing column in an existing table passes at any revision.
- **The process relies on this script.** The approvals gate is "ALL CHECKS PASSED before and after the upgrade", so the "after" run cannot detect that the upgrade was skipped or failed half-way.

**Why it matters:** The drift check hides the most common kind of drift (a migration not applied), which is exactly what it exists to catch.
**Fix:**
- Make "behind head" a FAIL by default, and allow it only with an explicit `--allow-pending` flag, used for the "before" run:
  ```python
  if live_rev != head and not allow_pending:
      raise CheckFailed(f"live schema at {live_rev}, code head {head}: run the upgrade")
  ```
- Add a column-level comparison against `Base.metadata` for tables that exist at the live revision.

### WR-06: A member can register unlimited push tokens, and can take over another phone's token

**File:** `backend/app/routers/devices.py:43-63`; `backend/app/routers/admin_orders.py:150-166`; `backend/app/services/notifications.py:156-176`
**Issue:**
- **No limit on registrations.** `PUT /me/device` accepts any string matching `^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$`, with no per-member cap.
- **One member can flood the table.** A member can insert thousands of fabricated tokens.
- **Every status change then fans out to all of them.** Each admin status change for that member selects all of them and posts them to Expo in sequential batches of 100, each with a 10 s timeout, inside a background worker thread. That ties up the threadpool and invites Expo throttling of the shop's sender.
- **Ownership moves silently.** The upsert also moves an existing token to the caller. Anyone who learns another phone's token can redirect that phone's subscription to themselves, so the victim stops getting their own order pushes.

**Why it matters:** An authenticated member can cause resource exhaustion and silently suppress notifications. The likelihood is low with about 50 trusted members, but the server takes no defensive measure.
**Fix:** Cap tokens per member (for example 5): delete that member's oldest rows beyond the cap in the same transaction.
```python
db.execute(delete(DeviceToken).where(DeviceToken.id.in_(
    select(DeviceToken.id).where(DeviceToken.member_id == principal.user_id)
    .order_by(DeviceToken.last_seen_at.desc()).offset(5))))
```
Also consider refusing a takeover of a token that was seen less than N minutes ago for another member, or at least auditing ownership moves.

### WR-07: Already-defended-elsewhere: `hmac.compare_digest` after an exact-match SQL lookup

**File:** `backend/app/services/account_requests.py:166-172`
**Category:** necessity
**Issue:**
- **The guarded state cannot occur.** `row` is selected with `WHERE token_hash = :digest` (line 169), so `row.token_hash == digest` always holds when `row` is not None. The `compare_digest` branch can never be false.
- **It also protects nothing.** The comparison that decides access is the database index lookup, which is not constant-time. That is acceptable only because the input is a SHA-256 of a 256-bit random token: an attacker cannot use timing on a hash lookup to learn a hash prefix that helps.
- **It misleads readers.** The code gives the impression that constant-time comparison is protecting the token, and a future refactor could rely on that.

**Fix:** Remove the redundant `compare_digest`. Record the actual invariant in a comment: tokens are 256-bit random values, only their SHA-256 is stored, and lookup by hash is safe because timing reveals nothing usable about a preimage.

## Info

### IN-01: Public username enumeration through `409 username_taken`

**File:** `backend/app/services/account_requests.py:73-82`
**Issue:**
- **The public route says which usernames exist.** `POST /account-requests` answers 409 for any existing profile username, including admins, and any pending request.
- **That username is the sign-in identifier.** Sign-in goes directly to Supabase with the public anon key, where only Supabase's own limits apply.
- **The leak is slow.** The 5/hour per-IP limit keeps it slow, but it is a free list of valid targets for password guessing.

**Fix:** Accept as a documented risk in the Phase 3 security register, or answer a generic "choose another username" only after the honeypot, cap and rate-limit checks. The enumeration itself is inherent to self-chosen usernames.

### IN-02: Public-route limits are keyed on the socket address and kept in memory (T-01-31 / AR-01 carry-forward)

**File:** `backend/app/core/ratelimit.py:181-191`
**Issue:**
- **Behind a proxy the limit becomes global.** `request.client.host` is the peer socket. Once Caddy fronts the API (Phase 5), every applicant shares one key, so "5/hour per IP" becomes 5 requests per hour for the whole shop.
- **Restarts reset the counters.** `memory://` storage is wiped on every restart.

**Fix:** When Phase 5 configures trusted proxy headers, include these two limiters in that change and add a test that the account-request limit keys on the forwarded client address.

### IN-03: E-mail local part is barely validated, so `mailto:` parameters can ride along

**File:** `backend/app/services/emailcheck.py:49-63`; `admin/src/pages/requests/RequestDetailPage.tsx:28, 54`
**Issue:**
- **The server accepts almost any local part.** `check_email` refuses only whitespace and dot misuse there. `a?cc=x@evil.com` (local part `a?cc=x`) is accepted.
- **The admin link check does not catch it either.** `SAFE_EMAIL` allows `?`, `&` and `=`.
- **The result is a pre-filled CC.** The "E-mail" link on the request detail becomes `mailto:a?cc=x@evil.com`, which opens a draft that CCs the attacker. The approval e-mail also goes to an odd recipient.
- **Impact is low.** The owner sees the draft before sending.

**Fix:** Restrict the local part to RFC 5322 `atext` and dots (`^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$` minus `?`, `&` and `=` if you want mailto-safe values), or build the link with `encodeURIComponent` on the whole address.

### IN-04: Newlines in `business_name` can forge lines in the owner's new-order e-mail body

**File:** `backend/app/services/notifications.py:212-221`; `backend/app/routers/account_requests.py:45, 52`
**Issue:**
- **Inner line breaks are allowed.** `Text200` strips whitespace only at the ends. A requester's business name can contain `\n`.
- **The subject is cleaned, the body is not.** The subject is cleaned (T-03-20). The body interpolates `event.business_name` raw, so "ABC\nTotal: ₹10" adds a fake "Total" line under the real one.
- **The admin panel is still correct.** It shows the right values.

**Fix:** Apply `clean_subject`-style control-character folding to every interpolated value in the body, or reject control characters in the name fields at the API.

### IN-05: `insufficient_stock` is an exact-stock oracle

**File:** `backend/app/services/cart.py:59-60`
**Issue:** `PUT /cart/items/{id}` answers 409 `insufficient_stock` when `quantity > stock_qty`. A member can binary-search the exact stock number in about 20 requests, which goes against the Phase 2 D-07 intent that exact stock never leaves the server. The refusal itself is required by D-05.
**Fix:** Accept and document it, or cap how precise the refusal is (for example, refuse only when quantity exceeds `stock_qty` rounded down to `qty_step`). The leak cannot be fully closed while D-05 requires the refusal.

### IN-06: The SecureStore chunking comment overstates crash safety, and multi-byte chunks can exceed 2 KB

**File:** `mobile/src/lib/secureStorage.ts:1-3, 6, 34-45`
**Issue:**
- **An interrupted overwrite leaves a mixed value.** When a longer or shorter session overwrites an existing one, the chunks are rewritten in place before the count changes. An interruption therefore leaves a mix of old and new chunks under the old count. That reads as corrupt JSON, not as "absent". supabase-js then discards it, so the practical outcome is still "signed out", but the comment's claim is wrong.
- **Chunks are sized in characters, not bytes.** `CHUNK_SIZE = 1500` code points can be up to 6,000 UTF-8 bytes once user metadata contains non-ASCII text, which is over the 2 KB guidance.

**Fix:** Write the new chunks under a new generation prefix and switch the count or pointer last. Size the chunks by UTF-8 bytes, for example at most 500 code points.

### IN-07: A non-UUID order id from a deep link or notification gives a generic error, not "not found"

**File:** `mobile/app/(app)/order/[id].tsx:50`; `mobile/src/notifications/register.ts:118`; `mobile/src/api/orders.ts:126-133`
**Issue:**
- **The app lets non-UUIDs through.** The tap regex `^[A-Za-z0-9-]{1,64}$` allows them, and `wholesale://order/<anything>` is also routable.
- **The server answers 422 for those.** FastAPI refuses a non-UUID path parameter with 422, not 404.
- **The screen then shows the wrong state.** `useOrder` retries once and shows the error state with "Try again" instead of the neutral not-found state.

**Fix:** Validate the UUID shape on the client (`/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i`) and treat anything else as not found without a request.

### IN-08: Admin `AdminOrderItem.unit` is typed `string`, but the API may send `null`

**File:** `admin/src/pages/orders/api.ts:34`; `backend/app/routers/orders.py:48`
**Issue:** `OrderItemOut.unit` is `str | None`. The TypeScript type hides the null case from any future formatting code (for example `unit.toUpperCase()`).
**Fix:** Change the type to `unit: string | null` and handle the null case where it is rendered.

### IN-09: The request form treats every 503 as "requests closed"

**File:** `mobile/app/(auth)/request-account.tsx:340-341`
**Issue:** A 503 can also be `rate_limit_unavailable` or `db_unavailable` (or come from a proxy). All of them show "We cannot take new requests right now. Please call the shop."
**Fix:** Branch on `error.code === "requests_closed"`, and let other 5xx answers fall through to the generic server message.

### IN-10: The GSTIN check digit is re-validated on stored, untouched GSTINs, which blocks unrelated member edits

**File:** `backend/app/services/accounts.py:443-445`
**Issue:**
- **The stored value is checked even when nobody changed it.** `update_account` runs `normalise_gstin(values.get("gstin", target.gstin), …)` even when `gstin` was not in the request, and that function now enforces the check digit.
- **Older rows can block every edit.** Any member saved before the check-digit rule with a bad check letter cannot be edited (for example a phone change) until the GSTIN is corrected. The live demo row was fixed by D-23. Other rows created through the Phase 2 form or a CSV path may exist.

**Fix:** Validate the GSTIN only when `"gstin" in values` or `"state_code" in values`, or return the error as a field error on `gstin` so the form highlights it.

### IN-11: Reject deletes the Supabase user before the DB commit

**File:** `backend/app/services/account_requests.py:236-255`
**Issue:**
- **An earlier step can succeed alone.** If `db.commit()` fails after `delete_user` succeeded, the request stays pending with an inactive profile whose auth user no longer exists.
- **Approve then fails every time.** It answers 502 (`set_banned` gets a 404) on every attempt.
- **Reject recovers it.** Retrying reject works, because a 404 on delete is treated as "already gone".

**Fix:** Have approve map a 404 from `set_banned` to 409 `profile_missing`, so the owner knows to reject, or reorder reject as: mark the row rejected and commit, then delete the auth user with compensation and logging.

### IN-12: An idempotent replay can route the member to the payment screen of a cancelled order

**File:** `backend/app/services/orders.py:119-126`; `mobile/app/(app)/checkout.tsx:102`
**Issue:**
- **The scenario:** a network failure after a successful placement, then "View my orders", then cancel, then back to the same Checkout screen, then "Try placing order again".
- **The retry returns the cancelled order** with a 200.
- **The app treats it as a success.** `onSuccess` sends the member to `/payment/{id}` for an order that is already cancelled.

**Fix:** In Checkout, if the returned order's status is not `placed`, open the order detail instead. Phase 4 must also refuse payment for non-placed orders on the server.

### IN-13: Pending users rely on `ban_duration` in the GoTrue create call, which has not been checked live

**File:** `backend/app/services/auth_admin.py:260-265`
**Issue:**
- **Only the fakes have exercised it.** The tests use `LocalAuthAdmin` and fakes. No live check shows that GoTrue honours `ban_duration` on `POST /admin/users`.
- **A failure would be partly covered.** If GoTrue ignored it, a pending applicant could sign in to Supabase. The API would still refuse them (`is_active=false` gives 403 `account_inactive`), so the second layer holds, but the "never a moment of being active" claim would be untrue.

**Fix:** Add a probe to `check_supabase.py`, like the existing smoke-user probe: create a banned throwaway user, assert that password sign-in is refused with `user_banned`, then delete the user.

---

_Reviewed: 2026-12-10T10:15:14Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
