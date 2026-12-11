---
status: complete
phase: 03-member-app-cart-checkout-orders
source: [03-VERIFICATION.md]
started: 2026-12-10T14:00:00Z
updated: 2026-12-11T00:35:36Z
---

## Current Test

[testing complete]

## Tests

### 1. Login and forced password change on the phone
expected: First login asks for a new password, then the app opens
result: pass

### 2. Staying signed in after closing the app
expected: Reopening the app keeps the member signed in
result: pass

### 3. Typo-tolerant search
expected: A misspelt product name still finds the product
result: pass

### 4. Cart total for 24 Premium Tea + 24 Basmati Rice
expected: ₹4,914 including 5% GST
result: pass

### 5. Place, cancel and reorder
expected: Order placed, cancelled with stock returned, reorder fills the cart
result: pass

### 6. Admin confirms the order; new-order badge
expected: Status changes and the badge counts new orders
result: pass

### 7. Push delivery on a development build (NTF-01)
expected: Member's phone receives the status notification
result: skipped
reason: Deferred follow-up: Expo Go cannot receive push; needs an Expo account and dev build. Owner chose to move to Phase 4 (2026-12-11); retest when the dev build exists.

### 8. New-order e-mail with real SMTP (NTF-02)
expected: Admin receives the e-mail
result: skipped
reason: Deferred follow-up: SMTP not set up yet (owner item). Deferred by owner 2026-12-11.

### 9. Re-run write_mobile_env.py, bundle and check:secrets
expected: No secrets in the bundle
result: skipped
reason: Deferred follow-up: Owner action; re-checked before release in Phase 5.

### 10. New request form on the phone: request, refused while pending, accept, sign in
expected: Sign-in refused while pending, works after acceptance
result: skipped
reason: Deferred follow-up: Owner chose to move on (2026-12-11) after "test everything once again"; automated tests cover the flow (238 backend, 268 mobile). Owner can retest any time.

### 11. Decide the six documented deviations from prototype v5
expected: Owner decision
result: skipped
reason: Deferred follow-up: Open owner decision, carried forward.

### 12. Confirm the placeholder app name and package id
expected: Owner decision
result: skipped
reason: Deferred follow-up: Open owner decision, needed before Phase 5 store builds.

## Summary

total: 12
passed: 6
issues: 0
pending: 0
skipped: 6
blocked: 0

## Gaps

[none]
