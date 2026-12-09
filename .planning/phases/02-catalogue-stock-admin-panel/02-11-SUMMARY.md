---
phase: 02-catalogue-stock-admin-panel
plan: 11
subsystem: ui
tags: [react, react-hook-form, zod, react-query, dialog, clipboard, vitest]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: 02-01 settings API, 02-02 members API, 02-06 apiJson/ApiError/AuthProvider, 02-07 Button/Callout/Icon, 02-08 test helpers and ConfirmDialog, 02-09 unsaved-changes guard, 02-10 members list and api.ts
provides:
  - "TempPasswordDialog: one-time temporary password dialog (D-13), Esc and backdrop do not close it"
  - "MemberFormPage (create at /members/new, edit at /members/:memberId) and AccountAccessCard (reset, deactivate, reactivate)"
  - "pages/members/api.ts: createMember, updateMember, resetPassword, deactivateMember, activateMember, invalidateMembers"
  - "SettingsPage at /settings; pages/settings/api.ts: SettingsOut, getSettings, saveSettings, settingsKey ['settings']"
  - "lib/gstStates.ts (GST_STATES, stateName, GSTIN_PATTERN, GSTIN_MESSAGE), lib/formErrors.ts (applyServerErrors, genericMessage, uppercased), lib/phone.ts (normalisePhone)"
affects: [02-12, 02-13, 02-14]

actuals:
  tokens: 27000
  tasks: 3
  commits: 3
plan_head_before: 25114a5f750719cac11fae1ce5003796527301d5
plan_head_after: 6b71a8c6a7534bd85632b7fe8b89f24f78adeeef
commits: 3
status: complete

tech-stack:
  added: []
  patterns:
    - "A secret returned once (temporary password) is fetched with a plain apiJson call, held in component state only, and rendered by a dialog that is mounted only while open; never useMutation, never routed, stored or logged"
    - "Edit pages read their record with staleTime Infinity and no focus refetch, so expected_updated_at is the version the admin opened; the page's own saves update the cache with setQueryData; a 409 changed_elsewhere shows a Callout with a reload button that remounts the form (key counter)"
    - "applyServerErrors(error, setError, fieldNames) maps a 422 detail[].loc.at(-1) onto a form field and returns false when nothing matched; form field names equal the API field names"
    - "Forms use react-hook-form + zod superRefine, mode onBlur, reValidateMode onChange; numbers on the settings form are typed as text and parsed on submit"

key-files:
  created:
    - admin/src/components/TempPasswordDialog.tsx
    - admin/src/components/TempPasswordDialog.test.tsx
    - admin/src/lib/gstStates.ts
    - admin/src/lib/formErrors.ts
    - admin/src/lib/phone.ts
    - admin/src/pages/members/MemberFormPage.tsx
    - admin/src/pages/members/MemberFormPage.test.tsx
    - admin/src/pages/members/AccountAccessCard.tsx
    - admin/src/pages/settings/api.ts
    - admin/src/pages/settings/SettingsPage.tsx
    - admin/src/pages/settings/SettingsPage.test.tsx
  modified:
    - admin/src/pages/members/api.ts
    - admin/src/router.tsx
    - admin/src/theme.css
    - admin/src/components/Callout.tsx
    - admin/src/test/utils.tsx

key-decisions:
  - "The temporary password dialog content is mounted only while open, so the password and the copy feedback leave the DOM the moment the parent clears its state"
  - "Footer button reads 'I have copied the password' (plan) rather than the UI-SPEC's 'I have copied it. Close'"
  - "On the admin's own account the radios are disabled and the role is taken from the loaded account, because disabled inputs are not read by react-hook-form"
  - "Settings form also checks that the first two GSTIN digits match the chosen state (the server enforces it too); message 'The first two digits of the GSTIN must match the state.'"
  - "Settings default payment timeout stays 10 minutes (D-17); the server value is shown as loaded, first run shows 10"

patterns-established:
  - "Edit screens: loader component (skeleton, 404 state, ErrorState) around a form component keyed by id and reload count"
  - "Callout accepts role 'note' for a warning that is always shown"

requirements-completed: [AUTH-01, AUTH-04, AUTH-05, INV-01, ADM-02]

duration: 55min
completed: 2026-12-09
---

# Phase 2 Plan 11: Account form and Settings screen Summary

**The owner can create member or admin accounts and see the temporary password exactly once, edit, reset, deactivate and reactivate accounts with the own-account and last-admin guards, and save the business details, low stock level and the 10-minute payment timeout in Settings.**

## Performance

- **Duration:** about 55 min
- **Tasks:** 3 (task 1 tracer)
- **Commits:** 3 (measured from the ledger)

## Accomplishments
- `TempPasswordDialog`: native `<dialog>` with `role="alertdialog"`, Esc and backdrop ignored, only "I have copied the password" closes it; "Copy password" and "Copy username and password" use the clipboard with "Copied" for 3 s and a polite "Password copied" announcement; a blocked clipboard selects the value and shows "Could not copy. Select the password and copy it yourself."; the password sits in an `<output>` with a `<wbr>` after each hyphen, `word-break: keep-all`, never truncated.
- The password exists only in component state. Create and reset call `apiJson` directly, so no mutation cache entry holds it. A test scans sessionStorage, localStorage, both TanStack caches, location, router state and the DOM after the dialog closes.
- Member form: account-type radio cards first, member versus admin required fields, GSTIN upper-cased as typed and validated, "+91 98400 00001" sent as "9840000001", state select from the 38 GST states, `username_taken` under Username, 502 plain-English message, 422 onto the named field, unsaved-changes guard.
- Edit mode: locked username, role-change confirms (Make admin / Change to member with the safe button focused), `expected_updated_at` on save, 409 `changed_elsewhere` Callout with "Reload member" that blocks "Save changes" until reloaded.
- Account access card: status, Reset password (confirm then one-time dialog), Deactivate (destructive confirm, "Keep account active" focused; clean answer gives the success toast, `login_block_pending` gives the plain-English warning toast), Reactivate (no confirm), own-account disabling with "You cannot change or deactivate your own account.", `last_admin` message.
- Settings: three cards, state fills the read-only code, GSTIN and prefix upper-cased, ranges 0-100,000 and 10-1440, sticky "Save settings" / "Discard changes" bar, no errors on first run until blur or submit, 422 on the field, 409 reload flow.

## Task Commits

1. Task 1 (tracer): create account and one-time password - `2191307`
2. Task 2: edit, reset, deactivate, reactivate with guards - `264ed10`
3. Task 3: Settings screen - `6b71a8c`

## Verification
- `npm --prefix admin run lint` exit 0 (only the existing react-hook-form "incompatible-library" warnings and one in Toast.test), `build` exit 0, `test` 12 files / 174 tests pass, `check:secrets` prints "no secrets found".

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Small additions to shared files not in files_modified**
- **Found during:** Tasks 1 and 3
- **Issue:** The forms needed CSS (radio cards, form grid, sticky action bar, temp password panel); the "always visible" warning needs `role="note"`, which `Callout` did not allow; the cache-scan test needs the `QueryClient` that `renderRoutes` creates.
- **Fix:** Appended a forms section to `theme.css`; widened `Callout`'s `role` to include `"note"`; `renderRoutes` now also returns `queryClient`.
- **Files modified:** admin/src/theme.css, admin/src/components/Callout.tsx, admin/src/test/utils.tsx
- **Commit:** 2191307

**2. [Rule 3 - Blocking] Extra helper module**
- **Issue:** The phone clean-up is shared by form code and tests and the form file should only export components.
- **Fix:** `admin/src/lib/phone.ts` (`normalisePhone`).
- **Commit:** 2191307

**3. Route registration order**
- `members/new` was registered in Task 1 and `members/:memberId` in Task 2 (when the edit screen existed) instead of both in Task 1. Final state matches the plan.

## Known Stubs
None.

## Threat Flags
None. T-02-39 (password never persisted) is mitigated and tested; T-02-41 (self-lockout) is mitigated by disabled controls, server messages and destructive confirms with the safe button focused.

## Human checks still open
- Real clipboard behaviour, wrapping at 320px, and the real Supabase effect of Deactivate/Reset (Task 2 human-check).
- Owner enters real business details in Settings and confirms the state code matches the first two digits of the GSTIN (Task 3 human-check).

## Self-Check: PASSED
- Files exist: TempPasswordDialog.tsx, MemberFormPage.tsx, AccountAccessCard.tsx, SettingsPage.tsx, gstStates.ts, formErrors.ts, settings/api.ts.
- Commits 2191307, 264ed10, 6b71a8c are ancestors of HEAD.
