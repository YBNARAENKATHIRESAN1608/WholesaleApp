---
phase: 04-payments-gst-invoices-promotions-dashboard
plan: 12
subsystem: admin-members-requests
tags: [admin, members, credit, privacy-consent, react]
requires:
  - phase: 04-07
    provides: "PATCH /admin/members/{id}/credit (returns MemberOut)"
  - phase: 04-08
    provides: "privacy_accepted_at and privacy_notice_version on the admin request detail"
  - phase: 04-10
    provides: "card icon"
provides:
  - "Payment options card with the 'Allow pay later on credit' switch on the Member edit page"
  - "Credit column in the Members list"
  - "Privacy notice row in the Request detail Request card"
affects: [04-13, 04-20]
tech-stack:
  added: []
  patterns: ["Optimistic switch value held in component state; failure clears it, which rolls back", "Credit change carries the account version on like other access changes (putMemberChange + onVersionChange)"]
key-files:
  created:
    - admin/src/pages/members/PaymentOptionsCard.tsx
    - admin/src/pages/members/payment-options.css
  modified:
    - admin/src/pages/members/api.ts
    - admin/src/pages/members/MemberFormPage.tsx
    - admin/src/pages/members/MembersListPage.tsx
    - admin/src/pages/members/MemberFormPage.test.tsx
    - admin/src/pages/members/MembersListPage.test.tsx
    - admin/src/pages/requests/api.ts
    - admin/src/pages/requests/RequestDetailPage.tsx
    - admin/src/pages/requests/RequestDetailPage.test.tsx
    - admin/src/test/requestFixtures.ts
    - admin/src/components/Switch.tsx
    - admin/src/components/ConfirmDialog.tsx
key-decisions:
  - "Switch gained optional disabled and busy props; ConfirmDialog gained optional safeFirst, so the non-destructive 'Allow credit' confirm can focus 'Keep credit off' first as UI-SPEC requires"
  - "A credit change moves the edit form's version on (same rule as reset/deactivate), because the server bumps updated_at and the next Save would otherwise get a false 'changed by someone else'"
requirements-completed: [PAY-04]
status: complete
commits: 2
plan_head_before: 21d1730ba645ee3901edeae7ad0d4490bffbdefd
plan_head_after: 7713df577a64a9107b737e2d6e54ec4cf7decdcb
actuals:
  tokens: 14000
  tasks: 2
  commits: 2
---

# Phase 4 Plan 12: Admin credit switch and privacy notice row Summary

The owner can switch "pay later on credit" on or off per Member account with one confirmed click (off needs no confirm), see who has credit in the Members list, and see the privacy consent on each account request.

## What was built

- **Payment options card** (`PaymentOptionsCard.tsx`) between the form and "Account access", Member accounts only. Switch "Allow pay later on credit" with On/Off text, the help text and "Orders already placed on credit stay on credit." Turning on asks "Allow {business} to pay later on credit?" with "Keep credit off" focused first and "Allow credit" primary. The switch saves at once through `setMemberCredit` (PATCH `/admin/members/{id}/credit`), is disabled with `aria-busy` while saving, toasts "Credit is on/off for {business}." and on failure rolls back and toasts "We could not change credit. Nothing was changed. Try again in a moment."
- **Credit column** in the Members list (hidden below 1024 px): accent "Credit on" badge with the card icon, muted "Off", or "Not used" for Admin rows.
- **Privacy notice row** after "Requested" in the Request card: "Accepted on {date and time} (version {version})" or "Not recorded. This request was sent before consent was saved."

## Tasks and commits

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 | Tracer: allow credit from the member page; list shows Credit on | 7f70895 |
| 2 | Credit off, rollback, admin accounts, Privacy notice row | 7713df5 |

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Switch could not be disabled or marked busy**
- **Found during:** Task 1
- **Issue:** The shared `Switch` had no `disabled` or `aria-busy` support, which UI-SPEC B7 requires while saving.
- **Fix:** Added optional `disabled` and `busy` props (existing callers unchanged).
- **Files modified:** admin/src/components/Switch.tsx
- **Commit:** 7f70895

**2. [Rule 3 - Blocking] ConfirmDialog focuses the confirm button unless destructive**
- **Found during:** Task 1
- **Issue:** UI-SPEC requires "Keep credit off" focused first on a non-destructive primary confirm.
- **Fix:** Added optional `safeFirst` option; default behaviour unchanged.
- **Files modified:** admin/src/components/ConfirmDialog.tsx
- **Commit:** 7f70895

**3. [Rule 1 - Bug prevented] Credit change would have caused a false "changed by someone else"**
- **Issue:** The server bumps the account's `updated_at` on a credit change, so a later Save with the old version would 409.
- **Fix:** The card calls `putMemberChange` and the form's `accessChanged` with the before and after versions; covered by a test.
- **Commit:** 7f70895, 7713df5

The Task 1 card already included the off path, rollback and busy state, so Task 2's tests passed on first run (tests for them were added in Task 2 as planned).

## Verification

- `npx vitest run src/pages/members src/pages/requests`: 89 passed; `src/components`: 76 passed
- `npx tsc --noEmit -p tsconfig.json`: clean; `npm run lint`: 0 errors (existing warnings only); `npm run build`: succeeded
- theme.css untouched

## Known Stubs

None.

## Threat Flags

None. Mitigations T-04-97 (confirm only on turning on, safe button first), T-04-98 (rollback, state taken from the server response) and T-04-99 ("Not recorded" instead of a guessed date) are in place.

## Notes

`admin/tsconfig.tsbuildinfo` is an untracked build artifact that existed before this plan; left untouched.

## Self-Check: PASSED

- Created files exist: PaymentOptionsCard.tsx, payment-options.css
- Commits 7f70895 and 7713df5 are on the branch
