---
phase: 04-payments-gst-invoices-promotions-dashboard
fixed_at: 2026-12-11
review_path: .planning/phases/04-payments-gst-invoices-promotions-dashboard/04-REVIEW-frontend.md
iteration: 1
findings_in_scope: 5
fixed: 5
skipped: 0
status: all_fixed
---

# Phase 4 (admin + mobile): Code Review Fix Report

**Source review:** `04-REVIEW-frontend.md` (0 critical, 5 warnings, 8 info)
**Branch:** `gsd/phase-04-payments-gst-invoices-promotions-dashboard`
**Verification ran in:** the main checkout (`workflow.use_worktrees` is false, so no worktree), one test
file at a time. `npx tsc --noEmit` is clean for admin and mobile; `npm run lint` shows no errors (admin
keeps its older warnings, mobile oxlint is clean).

## Fixed

### FE-WR-01: Payment screen no longer says "the payment time ran out" to a member who paid

**Commit:** `7504abe`
**Files:** `mobile/app/(app)/payment/[orderId].tsx`, `mobile/src/components/payment.test.tsx`
**Change:** `viewFor` now splits the cancelled case. A cancelled order that is `needs_review`, `paid` or
`refunded` shows heading "This order was cancelled" with the UI-SPEC A5 warning "This order was
cancelled after you paid. The shop will return your money. If you do not hear from the shop, please
call." (same words as Order detail), "Reorder items" and "Go to my orders". A recorded refund shows the
info line "Your payment was refunded. Banks usually show it in 5 to 7 working days." Only a cancelled
order with nothing paid keeps "The payment time ran out...". Tests: late payment, cancel after paid,
flagged-but-not-yet-paid, refunded.

### FE-WR-02: My orders list is refreshed when the Payment screen sees Paid or Cancelled

**Commit:** `830ea88`
**Files:** same two files
**Change:** an effect marks `ordersListKey` stale once per observed outcome (`status|payment_state`),
for Paid or Cancelled. The screen's own order entry (`["orders", id]`, the same cache entry Order detail
reads) is already fresh from the refetch, so only the list is invalidated; invalidating the whole
`orders` key would refetch the active order again. Tests: stale after Paid, stale after Cancelled, not
touched while still pending.

### FE-WR-03: a browser closed with no verdict keeps checking before Pay comes back

**Commit:** `e7e00e6`
**Files:** same two files
**Change:** `browserEnded` polls (the existing 3 s x 10 round) for every outcome except the page's own
`result=dismissed`. A `cancel` or `dismiss` from the browser itself (Android return from a UPI app) now
shows "Checking your payment..." (no Pay button, "Please wait. Do not pay again."), moves to
Confirmation or the cancelled view when the server answers, and if the 30 s end unanswered shows "We
have not heard from the bank yet ... Do not pay twice." Tests: cancel and dismiss poll and end on the
bank message with no Pay button; a payment landing during the check goes to Confirmation;
`result=dismissed` is still a single look with the toast.
**Note for the owner phone test:** a member who really closed the page without paying now waits up to
30 s, then sees the "have not heard from the bank" screen. That screen has no Pay button; they pay again
from My orders, then the order, then "Pay now" (the order stays payable until its deadline). This is the
trade-off for never offering a second payment while one may be in flight.

### FE-WR-04: admin first-login password change goes Home only when the re-check confirms an admin

**Commit:** `93a3d78`
**Files:** `admin/src/auth/AuthProvider.tsx`, `admin/src/auth/ChangePasswordPage.tsx`,
`admin/src/auth/ChangePasswordPage.test.tsx`
**Change:** `recheck()` returns `Promise<boolean>` (true only for an admin). The page shows the success
toast and navigates to `/` only on `true`. Otherwise it does not toast; the session has already moved
(sign-in screen with its notice) or, if the server still asks for a new password, the page stays with
the message "Your password was changed, but we could not confirm your sign-in..." and empty fields.
Tests: re-check says not an admin (403) ends on `/login` with the refused notice and no success toast;
server still flags the temporary password stays on the page with the message.

### FE-WR-05: a new banner never goes live without its picture

**Commit:** `92c6961`
**Files:** `admin/src/pages/promotions/BannerFormPage.tsx`, `BannerFormPage.test.tsx`
**Change:** a new banner is created with `is_active: false`. After the picture upload succeeds, a
PATCH sets `is_active: true` using the `updated_at` the upload returned (only if the owner left "Show
this banner" on). If the upload fails the banner stays off and the owner is told: "The banner is saved
but switched off. Add the picture and save again to show it." A retry reuses the created banner (no
second POST), and any edit sent on that retry stays `is_active: false` until the picture is in. If the
switch-on call itself fails, the message "The banner and its picture are saved, but it is still switched
off. Press Save banner again to show it in the app." appears, and a retry does not send the picture
again. Editing an existing banner is unchanged. Tests: order POST, PUT, PATCH; owner keeps it off; upload
failure then good retry; edit on a retry stays off; switch-on failure then retry.

### Backend follow-up: admin wording for `duplicate_payment` and `partial_refund`

**Commit:** `bc42636`
**Files:** `admin/src/pages/orders/api.ts`, `admin/src/pages/orders/PaymentCard.tsx`,
`admin/src/pages/orders/OrderDetailPage.test.tsx`
**Change:** the `needs_review_reason` type lists both values; `ReviewCallout` has its own warning text
for each, so neither falls into "Payment received after expiry".
- duplicate_payment: "This order was paid twice. {business} paid {amount} more than once. Refund the
  extra payment in the Razorpay dashboard. This notice goes away when that refund is recorded. If you
  refund both payments, mark the order as refunded here."
- partial_refund: "Only part of this payment was refunded. {business} paid {amount}. Check Razorpay
  before closing this order. When the full amount has been returned, mark the order as refunded here."

**Deliberate difference from the suggested text:** the suggested "Refund one payment in Razorpay, then
mark it refunded" would be wrong for a paid order with two paid rows, because the server's mark-refunded
marks every paid row and the order refunded. The wording therefore says the notice clears when the
extra refund is recorded (the refund webhook does that) and offers "mark as refunded" only for refunding
both. Please check this wording with the owner before the phone test.

### FE-IN-08 (part): build cache ignored

**Commit:** `33b911a`
**File:** `.gitignore` (root; `admin/.gitignore` does not exist)
**Change:** `*.tsbuildinfo` added. `admin/tsconfig.tsbuildinfo` no longer shows as untracked. The
duplicate `MeOut` type half of IN-08 was left alone.

## Left alone (info items not in scope)

FE-IN-01 to FE-IN-07 and the `MeOut` part of IN-08 were not changed. IN-04 (the dead `!res.ok` line) was
a one-liner but a mocked `apiFetch` in tests could rely on it, so it was left. IN-02 (Mark paid dialog
closing mid-save) and IN-06 (checkout path check) change behaviour and are for a later pass.

## Observations for the owner or the next pass (not changed)

- Admin `actionFor` shows no "Mark as refunded" button for an order whose state is `refunded` but still
  holds an extra paid row (the server allows it, the UI does not offer it). The refund webhook clears
  that case; with no webhook configured the owner has no button.
- A duplicate payment where both rows are paid and the owner presses "Mark as refunded" marks the order
  refunded even if only one payment was returned (server behaviour, BE-WR-02 area).

## Tests run (all passed, one file at a time)

mobile: `src/components/payment.test.tsx` (55 tests); admin: `ChangePasswordPage.test.tsx` (18),
`AuthProvider.test.tsx` (8), `BannerFormPage.test.tsx` (36), `OrderDetailPage.test.tsx` (35).
`npx tsc --noEmit` clean in admin and mobile; lint clean of errors. The full suites were not run.

---

_Fixed: 2026-12-11_
_Fixer: Claude (gsd-code-fixer)_
