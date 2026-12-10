---
phase: 03-member-app-cart-checkout-orders
fixed_at: 2026-12-10T12:45:00Z
review_path: .planning/phases/03-member-app-cart-checkout-orders/03-REVIEW.md
iteration: 1
findings_in_scope: 12
fixed: 12
skipped: 0
status: all_fixed
---

# Phase 3: Code Review Fix Report

**Fixed at:** 2026-12-10T12:45:00Z
**Source review:** .planning/phases/03-member-app-cart-checkout-orders/03-REVIEW.md
**Iteration:** 1

**Scope.** The coordinator asked for all seven warnings (WR-01 to WR-07) and five cheap info items (IN-03, IN-04, IN-07, IN-09, IN-10). IN-01, IN-02, IN-05, IN-06, IN-08, IN-11, IN-12 and IN-13 were not in scope and stay open in 03-REVIEW.md.

**Summary:**
- Findings in scope: 12
- Fixed: 12 (6 of them flagged "requires human verification")
- Skipped: 0
- No migration, no new package, no edit to migrations 0001-0004, no seeded password change.

## Fixed Issues

### WR-01: Cart writes are not serialised with order placement

**Status:** fixed: requires human verification (concurrency logic)
**Files modified:** `backend/app/services/cart.py`, `backend/app/services/orders.py`, `backend/tests/test_orders_race.py`, `mobile/app/(app)/(tabs)/cart.tsx`, `mobile/src/components/checkout.test.tsx`
**Commits:** 6d7dcbd, b331498 (a follow-up that shortens one test comment to ruff's line limit)
**Applied fix:**
- New `cart.lock_cart()` creates the member's cart row if needed and locks it `FOR UPDATE`. A wait of more than 5 s answers 503 `busy_try_again`.
- `set_quantity`, `remove_line`, `clear_cart` and `reorder_into_cart` all take that lock first. It is the same first lock `place_order` takes, so the lock order stays: cart, then products in id order, then counter.
- A new race test holds the cart lock as a placement would and runs `set_quantity` in another thread. It proves the write waits, and that its line survives the placement's delete. The test fails without the fix ("the cart write never waited").
- The Cart screen keeps "Continue to checkout" disabled while a removal or an undo is still in flight. A new mobile test covers this.

### WR-02: Push tokens survive a revoked session or a password reset

**Status:** fixed
**Files modified:** `backend/app/services/accounts.py`, `backend/tests/test_admin_members.py`, `mobile/src/notifications/register.ts`, `mobile/src/notifications/register.test.ts`
**Commit:** 7ccaee0
**Applied fix:**
- `reset_password` deletes the member's device tokens in the same commit that sets `must_change_password`. That commit comes before the password call, so a failed password update still removes the tokens (fail closed).
- `deactivate_account` already deleted them, and no other revoke path exists.
- On a 401 from the remove call (its session was already revoked), the app clears only its local copy; the server-side delete covers the rest. The code comment now says so.
- Tests: a reset deletes only that member's tokens; a reset whose password update fails still deletes them; the app forgets its token on a 401.

### WR-03: Account-request submission is not idempotent

**Status:** fixed: requires human verification (state handling)
**Files modified:** `backend/app/routers/account_requests.py`, `backend/app/services/account_requests.py`, `backend/tests/test_account_requests.py`, `mobile/src/api/requests.ts`, `mobile/app/(auth)/request-account.tsx`, `mobile/src/auth/requests.test.tsx`
**Commit:** 5990372
**Applied fix:**
- **Header.** `POST /account-requests` takes an optional `Idempotency-Key` header: 16-64 letters, digits or dashes. Anything else is 422 `invalid_idempotency_key`.
- **Storage, with no schema change.** The key's SHA-256 is stored in `details.submit_key_sha256` of the request's `account_request.submit` audit row (`audit_log.details` is an existing JSONB column, and `(entity_type, entity_id)` is indexed). The audit log is never shown to requesters.
- **Same key and same username, request still pending.** The request is not created again. Its stored `token_hash` is replaced with the hash of a NEW status token, so the lost token stops working, and the answer is 201 `{status, token}`. A `account_request.token_reissued` audit row is written.
- **Different key, or no key.** Still 409 `username_taken`.
- **Ordering.** The retry check runs under the username advisory lock, so it waits for an in-flight first attempt, and it runs before the pending cap, so it also works when the queue is full.
- **App.** It makes one random key per form submission, sends it on every retry until a 201, then makes a new one. This call now times out after 30 s instead of 10 s.
- **Tests.** 8 new backend tests (11 cases): replay, the old token is invalidated, only a hash is stored, a different key or no key still gets 409, the same key for another username, after a decision, a full queue, malformed keys. One new mobile test: a retry after a network failure sends the same key and keeps the token.

### WR-04: A Supabase password-policy refusal is answered 502

**Status:** fixed (with one limitation)
**Files modified:** `backend/app/services/account_requests.py`, `backend/tests/test_account_requests.py`, `mobile/app/(auth)/request-account.tsx`, `mobile/src/auth/requests.test.tsx`
**Commit:** 4e73f34 (one test assertion tightened in 606353c)
**Applied fix:**
- **Server.** `AuthAdminWeakPassword` on the create, or while adopting a leftover auth user, now answers 422 `weak_password` with `fields.password` = "Choose a stronger password: at least 10 characters, not easy to guess."
- **502 is kept for real upstream failures** (`auth_unavailable`). The admin-generated temporary password path is unchanged, because that password is generated on the server.
- **App.** The message is shown on the Password field and the field is focused.
- **Limitation: the refused attempt still uses one rate-limit slot.** The `limits` 5.8.0 moving window offers only `hit`, `test`, `clear` and `get_window_stats`. There is no way to give back one hit, and `clear()` would wipe that address's whole bucket. So the "minimum" outcome in the guidance applies: the app shows the field error, and the applicant's next attempt is an informed one.

### WR-05: check_supabase prints ALL CHECKS PASSED while the live schema is behind head

**Status:** fixed: requires human verification (gate logic)
**Files modified:** `backend/scripts/check_supabase.py`, `backend/tests/test_check_supabase.py`, `backend/README.md`, `.planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md`
**Commit:** b16ab1b
**Applied fix:**
- **Default.** `compare_tables` now FAILS when the live revision is behind head ("run the upgrade"). Any unexpected missing table is still named in the same failure.
- **`--allow-pending-upgrade`.** This flag is only for the documented pre-upgrade check. It keeps the old INFO behaviour: behind head is an INFO line, and only tables declared by the pending revisions may be missing.
- **The flag cannot be abbreviated** (`allow_abbrev=False`). A test caught that argparse would otherwise accept `--allow-pending`.
- **Docs.**
  - README section 3 gains the before/after upgrade commands.
  - README section 7 explains the failure and the flag. It also corrects an outdated sentence: a changed `ramesh` password is an INFO line, not a failure.
  - The 03-APPROVALS upgrade gate notes that the "before" run needs the flag.
- **Tests.** 5 new tests, and 3 existing ones now pass the flag explicitly.
- **Not done:** the review's optional column-level comparison was not part of the coordinator's guidance and was not added.

### WR-06: A member can register unlimited push tokens

**Status:** fixed: requires human verification (deletion logic)
**Files modified:** `backend/app/routers/devices.py`, `backend/tests/test_devices.py`
**Commit:** 8637b3d
**Applied fix:**
- After the upsert, `PUT /me/device` deletes the member's tokens beyond the 5 most recently seen (`last_seen_at` descending), in the same commit.
- The token just registered is always kept, even if timestamps tie.
- "A token moves to the latest caller" is unchanged, as instructed.
- Tests: a 6th token removes the oldest; 12 tokens become 5; refreshing a known token at the cap deletes nothing; other members are never touched; a takeover at the cap still moves the token.

### WR-07: Redundant `hmac.compare_digest` after an exact-match SQL lookup

**Status:** fixed: requires human verification (code removal, a necessity finding)
**Files modified:** `backend/app/services/account_requests.py`
**Commit:** 5fd1d7d
**Applied fix:**
- Removed the comparison that could never fail, and the unused `hmac` import.
- The docstring now records the real invariant: the hash lookup is the whole check and is not constant-time, which is safe because tokens are 256-bit random values and only their SHA-256 is stored.
- The existing status-token tests pass unchanged.

### IN-03: E-mail local part lets `mailto:` parameters ride along

**Status:** fixed
**Files modified:** `backend/app/services/emailcheck.py`, `backend/tests/test_account_requests.py`, `backend/tests/test_admin_settings.py`, `admin/src/pages/settings/SettingsPage.tsx`, `admin/src/pages/settings/SettingsPage.test.tsx`, `admin/src/pages/requests/RequestDetailPage.tsx`, `admin/src/pages/requests/RequestDetailPage.test.tsx`
**Commit:** 37cf842
**Applied fix:**
- The local part must be RFC 5322 atext plus dots, minus `?`, `&` and `=`. So `a?cc=x@evil.com` and `mailto:a@example.com` are refused. `o'brien@example.com` is still accepted.
- The admin Settings form mirrors the rule.
- The request detail's `mailto:` link guard also refuses `?`, `&` and `=`, so an older stored value is shown as text, not a link.

### IN-04: Newlines in user fields can forge lines in an e-mail body

**Status:** fixed
**Files modified:** `backend/app/services/notifications.py`, `backend/tests/test_notifications.py`
**Commit:** 72748c0
**Applied fix:**
- New `one_line()` turns CR, LF, U+2028, U+2029 and every other control character into one space.
- It is applied to every user-supplied value placed in an e-mail: the business name and order number in the new-order subject and body, and the business name and username in the approval e-mail.
- Notes and address lines are not placed in any e-mail today, so there was nothing else to clean.

### IN-07: A non-UUID order id gives a generic error, not "not found"

**Status:** fixed
**Files modified:** `mobile/src/api/orders.ts`, `mobile/app/(app)/order/[id].tsx`, `mobile/src/components/orders.test.tsx`
**Commit:** 9c3b5c1
**Applied fix:**
- New `isOrderId()` UUID check. The order detail screen shows the neutral "We could not find that order" state for a non-UUID id and sends no request.
- `useOrder` itself is unchanged, so the payment and confirmation screens behave exactly as before (making the hook refuse would have left them on a skeleton forever).
- The order tests now use UUID fixture ids, plus a new test for 4 non-UUID ids.

### IN-09: The request form treats every 503 as "requests closed"

**Status:** fixed
**Files modified:** `mobile/app/(auth)/request-account.tsx`, `mobile/src/auth/requests.test.tsx`
**Commit:** 606353c
**Applied fix:**
- Only 503 `requests_closed` shows "We cannot take new requests right now."
- `db_unavailable`, `rate_limit_unavailable` and proxy 503s show the generic server message.
- This commit also replaces a WR-04 test assertion that compared shortened text, and so could never fail, with a regex.

### IN-10: The GSTIN check digit is re-validated on stored, unchanged GSTINs

**Status:** fixed: requires human verification (condition logic)
**Files modified:** `backend/app/services/accounts.py`, `backend/app/routers/admin_members.py`, `backend/tests/test_admin_members.py`, `admin/src/pages/members/MemberFormPage.tsx`, `admin/src/pages/members/MemberFormPage.test.tsx`
**Commit:** b8f07a6
**Applied fix:**
- `normalise_gstin()` takes `check_digit` (default True).
- `MemberUpdateIn` checks only the format and the state prefix.
- `update_account` checks the GSTIN only when `gstin` or `state_code` is in the request, and the check letter only when the GSTIN differs from the stored value. A failure is the same field-shaped 422 on `gstin`.
- The admin edit form skips its own check-letter test for the unchanged stored GSTIN.
- Create and the public account request still check the letter.
- Tests: an old bad GSTIN can still be edited, whether it is sent unchanged or left out; changing it to another bad one is refused on the field; a state change still checks the state digits.

## Verification

All gates ran in the main checkout, `D:\WholesaleApp`, on branch `gsd/phase-03-member-app-cart-checkout-orders`. No worktree was used: the coordinator told me to work on this branch, and the root-pin guard requires the main checkout. The results can be reproduced from this tree.

| Gate | Result |
|---|---|
| `pytest backend/tests --require-db -q` | 1166 passed, 0 failed (baseline before the fixes: 1119 passed) |
| `ruff check backend --no-cache` | All checks passed |
| `npm --prefix admin run lint` | exit 0: 0 errors, 6 warnings, all pre-existing (5 are in untouched files; the `MemberFormPage.tsx` one is the existing `useForm` call, which moved two lines down) |
| `npm --prefix admin run build` | exit 0 |
| `npm --prefix admin run test` | 29 files, 520 tests passed |
| `npm --prefix admin run check:secrets` | no secrets found |
| `npm --prefix mobile run typecheck` | exit 0 |
| `npm --prefix mobile run lint` | exit 0, no warnings |
| `npm --prefix mobile run test` | 9 suites, 241 tests passed |
| `npm --prefix mobile run bundle` | exit 0 (Exported: dist, which is gitignored) |
| `npm --prefix mobile run check:secrets` | no secrets found |
| `npm --prefix mobile run check:approved` | approved: ok |
| `check_supabase.py` (no flag, live at head 0004) | ALL CHECKS PASSED (11 PASS lines) |

---

_Fixed: 2026-12-10T12:45:00Z_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
