---
phase: 02-catalogue-stock-admin-panel
plan: 07
subsystem: ui
tags: [react, design-tokens, forms, toasts, accessibility, react-hook-form, zod, vitest]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: 02-06 admin scaffold (apiFetch, ApiError, useAuth, RequireAdmin, routes, sign-in tracer)
  - phase: 01-foundation-auth
    provides: POST /me/password contract (current_password, new_password; 204/403/422/429/502)
provides:
  - "theme.css: UI-SPEC tokens (colour, spacing, type, focus ring, 40/44px controls) and card, login, button, field, callout, toast styles"
  - "Shared components: Button, FormField (render prop with aria wiring), Callout, Spinner, Icon (21 inline SVGs), PasswordInput, LogoTile"
  - "ToastProvider + useToast: two always-mounted live regions, 3 visible then queue, 5 s auto-dismiss with hover/focus pause"
  - "ChangePasswordPage at /change-password behind a needs-password-change guard (AUTH-07 forced change)"
  - "LoginPage rebuilt on the shared components"
affects: [02-08, 02-09, 02-10, 02-11, 02-12, 02-13, 02-14]

actuals:
  tokens: 14000
  tasks: 2
  commits: 2
plan_head_before: c0b6ade6d7a8ddc1bdcc46d904eb2afce68baa8b
plan_head_after: 3b5bccdcbb45daf0eb51ef55c7a586cbaf076cc9
commits: 2

tech-stack:
  added: []
  patterns:
    - "FormField takes a render-prop child that receives id, required, aria-describedby and aria-invalid, so any control is wired the same way"
    - "Global class names in theme.css, one section per area; later plans append sections"
    - "Toast live regions are always mounted; tests that assert a single role=alert mount ToastProvider only when the page needs it"

key-files:
  created:
    - admin/src/theme.css
    - admin/src/components/Button.tsx
    - admin/src/components/FormField.tsx
    - admin/src/components/Callout.tsx
    - admin/src/components/Spinner.tsx
    - admin/src/components/Icon.tsx
    - admin/src/components/Toast.tsx
    - admin/src/components/PasswordInput.tsx
    - admin/src/components/LogoTile.tsx
    - admin/src/auth/ChangePasswordPage.tsx
    - admin/src/auth/ChangePasswordPage.test.tsx
    - admin/src/components/Toast.test.tsx
  modified:
    - admin/src/auth/LoginPage.tsx
    - admin/src/auth/LoginPage.test.tsx
    - admin/src/router.tsx
    - admin/src/main.tsx

key-decisions:
  - "ToastProvider sits inside AuthProvider and wraps the router in main.tsx; useToast throws outside a provider rather than silently doing nothing"
  - "The 72 limit is checked in UTF-8 bytes (the API limit), with the wording '72 characters'; the hint shows live only while exceeded and gives way to the field error"
  - "After a successful change the page awaits recheck(), toasts, then navigates to /products; the route guard also redirects an admin, so the double navigation is harmless"
  - "Every password failure clears all three fields (T-02-50), including network and 5xx failures"

patterns-established:
  - "Error Callout with role=alert above the fields for login and password change; toasts are never used for these"

requirements-completed: [AUTH-07]
requirements-partial: [ADM-02]  # button, form field, callout, spinner, icon and toast now exist; table, filter, image-upload and dialog arrive in later plans, so ADM-02 stays Pending

status: complete
duration: 20min
completed: 2026-12-09
---

# Phase 2 Plan 07: Shared Form Components, Toasts and Forced Password Change Summary

**An admin holding a temporary password must now choose their own on "Choose a new password" (POST /me/password, every documented error mapped, fields cleared on failure) before the panel opens; the panel also has its design tokens, Button/FormField/Callout/Spinner/Icon components and a queued, accessible toast system.**

## Performance

- **Duration:** about 20 minutes
- **Tasks:** 2 (1 tracer, 1 auto/tdd)
- **Files:** 12 created, 4 modified

## Accomplishments

- `/change-password` shows the live checklist ("At least 10 characters", "Different from your temporary password"), the "two passwords do not match" error, and the 72-limit hint only when exceeded. Submit posts `{current_password, new_password}`; 204 re-checks `/admin/session`, goes to `/products` and toasts "Password changed. You are all set."
- 403 `invalid_current_password`, 422 `password_unchanged` / `weak_password`, 429, 502, network and 5xx each give the UI-SPEC wording in a `role="alert"` Callout, and all three password fields are emptied.
- The route guard admits only `needs-password-change`: an admin without the flag goes to `/products`, a signed-out visitor to `/login`. "Sign out" ends the session.
- `theme.css` holds the UI-SPEC palette (accent `#b8460a`, brand orange `#f26a1b` only on the logo tile, no white text on it), the spacing/type scales, focus ring, 44px controls at 640px and below, and reduced-motion handling.
- Toasts: success and info in a polite `role="status"` region (5 s, paused on hover or focus, the remaining time is kept), warning and error in an assertive `role="alert"` region and persistent, at most 3 shown with the rest queued (a queued success toast starts its clock only when it appears), each with a "Close message" button.
- The login page now uses the shared components with the same labels and behaviour.

## Task Commits

1. **Task 1 (tracer): forced password change, shared components, toasts, tokens** - `83300ac` (feat)
2. **Task 2: login on shared components, toast behaviour tests** - `3b5bccd` (test)

## Verification

- `npm --prefix admin run lint`, `build` and `test` exit 0 (41 tests across 3 files: 15 sign-in, 16 password change, 10 toast cases); `check:approved` prints `approved: ok`.
- Acceptance greps: `/me/password` 2, `aria-describedby` 2, `#b8460a` 2, `ToastProvider` in main.tsx 3, `FormField` in LoginPage 5, `Close message` 1, `useFakeTimers` 1.
- Tracer gate: the tracer's `<verify>` (test and build) was re-run end to end after the commit and passed before Task 2 began.
- No packages installed; `package.json` untouched.

## Decisions Made

See key-decisions. One for later plans: use `FormField` with the render-prop child, and `PasswordInput` for any password box.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Existing login test expected the old stand-in heading**
- **Found during:** Task 1
- **Issue:** `LoginPage.test.tsx` asserted the 02-06 stand-in heading "Change your temporary password", and the real page now calls `useToast`, which needs a provider. A global `ToastProvider` in every login test would add a second always-present `role="alert"` and `role="status"` region and break the `findByRole("alert")` and `findByRole("status")` assertions.
- **Fix:** the test helper `renderApp` takes an optional `withToasts` flag, used only by the redirect-to-change-password test, whose heading assertion now reads "Choose a new password".
- **Files modified:** admin/src/auth/LoginPage.test.tsx (not in the plan's file list)
- **Commit:** 83300ac

**2. [Rule 2 - Missing critical] Two small shared components not in the plan's list**
- **Issue:** the Show/Hide password toggle is needed on four inputs across two pages, and the logo tile on two.
- **Fix:** added `PasswordInput.tsx` and `LogoTile.tsx` (both reuse `Button`/`Icon` and theme tokens, as the UI-SPEC allows for small local components) instead of duplicating the markup.
- **Commit:** 83300ac

### Process deviations

- **TDD order (Task 2):** the toast component was built in Task 1 as the plan specifies, so the Task 2 toast tests passed on first run; no RED commit exists. The tests do exercise the behaviours (60-second hover, 10-minute persistence, the 4th-toast queue), and no gap in `Toast.tsx` was exposed.
- **Shell styles deferred:** the plan names "shell styles" in `theme.css`, but `AppShell` is restyled in Plan 02-08; shell classes will be added there with the component that uses them, to avoid unused CSS. The `.toast-stack` already sits at 80px from the top for the 64px top bar.

## Auth Gates

None.

## Known Stubs

| File | Stub | Resolved by |
|------|------|-------------|
| admin/src/router.tsx | `NotFoundStandIn` (one line of text) | Plan 02-08 |
| admin/src/components/AppShell.tsx | Unstyled structure, no skip link, drawer or breadcrumb | Plan 02-08 |

Both are carried over from Plan 02-06 and do not affect this plan's goal. The ChangePasswordStandIn from 02-06 is gone.

## Threat Flags

None. T-02-49 (stolen token cannot change the password: the page always sends `current_password`, verified server side) and T-02-50 (fields cleared after every failure; values live only in form state) are covered by the code and the "maps ... and clears the password fields" and network-failure tests. T-02-SC: no new packages.

## Issues Encountered

- The 02-06 Vite warning about a single bundle above 500 kB remains (now 693 kB because of react-hook-form and zod on the password page); code splitting belongs with the screens in later plans.
- Windows prints LF-to-CRLF warnings on commit; no content effect.

## Next Phase Readiness

Plan 02-08 can restyle `AppShell` with the tokens and `LogoTile size={32}`, add the skip link and drawer, and replace the not-found stand-in. Later screens should call `useToast()` (the provider already wraps the router) and use `FormField`, `Button`, `Callout`.

## Self-Check: PASSED

- Files: all 12 created files exist under D:/WholesaleApp/admin/src (checked below).
- Commits: 83300ac and 3b5bccd are ancestors of HEAD.
