---
phase: 02-catalogue-stock-admin-panel
plan: 08
subsystem: ui
tags: [react, app-shell, accessibility, dialog, intl, vitest]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: 02-06 scaffold (routes, RequireAdmin, AppShell stub) and 02-07 shared components (Button, Icon, LogoTile, Toast, theme.css)
provides:
  - "AppShell: 240px dark sidebar, 64px top bar with breadcrumb, 'Signed in as' and 'Log out of admin', skip link first, focus-trapped drawer below 1024px"
  - "usePageTitle(title) and PageTitleContext: document.title '{Page} · Wholesale Admin' plus breadcrumb page name"
  - "NotFoundPage as the shell catch-all"
  - "ConfirmDialog, ConfirmProvider and useConfirm(): promise API resolving true/false, caller-supplied verb + noun labels"
  - "format.ts: formatMoney, formatQty, formatDateTime (Asia/Kolkata), parseMoneyInput"
  - "Test helpers: src/test/setup.ts (jest-dom, cleanup, dialog and matchMedia polyfills), src/test/utils.tsx (renderRoutes, mockApi, setViewport), src/test/supabaseFake.ts (mockSupabase, fakeAuth, resetSupabase)"
affects: [02-09, 02-10, 02-11, 02-12, 02-13, 02-14]

actuals:
  tokens: 21000
  tasks: 2
  commits: 3
plan_head_before: 64c7f7103825a4f8d8b312eb7cb3b271d2a29a51
plan_head_after: 550e4f95978c2544cba95cba7163ef296c41134c
commits: 3
status: complete

tech-stack:
  added: []
  patterns:
    - "Drawer open state is stored as the path it was opened for, so any route change closes it with no effect; one effect returns focus to the menu button for every way of closing"
    - "Page screens call usePageTitle(title); the shell derives the breadcrumb from the first path segment plus the reported title"
    - "Tests mock Supabase with vi.mock('../lib/supabase', async () => (await import('../test/supabaseFake')).mockSupabase()); the fake lives in its own file because utils.tsx imports app modules and would be circular"
    - "Money display uses Number() only for Intl formatting; typed money is normalised by string operations only"

key-files:
  created:
    - admin/src/hooks/usePageTitle.ts
    - admin/src/pages/NotFoundPage.tsx
    - admin/src/components/ConfirmDialog.tsx
    - admin/src/components/ConfirmDialog.test.tsx
    - admin/src/components/AppShell.test.tsx
    - admin/src/lib/format.ts
    - admin/src/lib/format.test.ts
    - admin/src/test/setup.ts
    - admin/src/test/matchMedia.ts
    - admin/src/test/supabaseFake.ts
    - admin/src/test/utils.tsx
  modified:
    - admin/src/components/AppShell.tsx
    - admin/src/components/Button.tsx
    - admin/src/components/Icon.tsx
    - admin/src/router.tsx
    - admin/src/theme.css
    - admin/vite.config.ts

key-decisions:
  - "ConfirmDialog is a controlled component (open, pending, onConfirm, onDismiss); useConfirm covers the common ask-and-answer case and has no pending state. Callers that must show a pending dialog while an action runs render ConfirmDialog directly with pending"
  - "ConfirmProvider is mounted inside <main> in AppShell so every screen in the shell has useConfirm; a second question replaces the first and answers it false"
  - "Dialog Esc is handled through the cancel event (always prevented, then onDismiss unless pending). A native close that slips past it (a second Esc) re-opens the dialog while pending and dismisses otherwise"
  - "formatDateTime builds the string from formatToParts with a fixed Jan..Dec month table, because en-IN ICU data varies ('Sep' vs 'Sept'), and lower-cases am/pm"
  - "Sidebar is made inert (not just visually hidden) when the drawer is closed on a narrow screen so Tab never reaches it"

patterns-established:
  - "Shell CSS lives in a 'Shell' section of theme.css, dialog styles in a 'Confirm dialog' section"
  - "jsdom polyfill for dialog reproduces browser behaviour: Esc fires a cancelable cancel event then closes, close restores focus to the opener"

requirements-completed: [ADM-02]

duration: 25min
completed: 2026-12-09
---

# Phase 2 Plan 08: Office shell, confirm dialog and formats Summary

**Full office-style admin shell (dark sidebar, breadcrumb top bar, focus-trapped phone drawer, skip link, not-found page) plus one shared native-dialog ConfirmDialog and en-IN INR/quantity/Kolkata-date formatters, with shared test helpers for later screens.**

## Accomplishments
- Shell follows D-15/D-04: five nav items in order with `aria-current="page"` and the 3px orange bar, 64px white top bar, "Signed in as {username}" truncated with a title, "Log out of admin", "Skip to main content" as the first focusable element, `<main id="main">`.
- Below 1024px the sidebar is a drawer over a scrim: focus moves in, Tab/Shift+Tab are trapped, Esc, scrim click, nav click and any route change close it, focus returns to the menu button.
- Unknown paths inside the panel show "That item no longer exists. It may have been removed. Go back to the list." with a link to /products.
- ConfirmDialog (native `<dialog>` + `showModal`): resolves true/false, safe button focused first when destructive (confirm button uses the destructive variant), Esc and both buttons disabled while pending, body scrolls while the footer stays visible, text wraps.
- Formatters: `₹1,234.50`, `₹1,23,456.50`, `1,20,000`, `9 Dec 2026, 4:30 pm` (Asia/Kolkata); `parseMoneyInput` returns a two-decimal string or null with no float arithmetic.
- 95 tests in 6 files pass; lint, build and test all exit 0.

## Task Commits
1. Task 1 (tracer): shell, page title, not-found, test helpers - `608ffb7`
2. Task 2 RED: confirm dialog and format tests - `7db53b2`
3. Task 2 GREEN: ConfirmDialog, formats, provider mounted in shell - `550e4f9`

## Tracer gate
Task 1's verify (`npm run test`, `npm run build`) re-run end to end after the slice was in place; passed, so expansion to Task 2 proceeded. Task 1 carries no `gate="blocking-human"`.

## Deviations from Plan

**1. [Rule 3 - Blocking] Supabase fake moved to its own module**
- **Found during:** Task 1 (first test run)
- **Issue:** `mockSupabase()` inside `utils.tsx` was called from a hoisted `vi.mock` factory while `utils.tsx` was still loading its app imports (AuthProvider -> api -> mocked supabase), giving a TDZ error on `fakeAuth`.
- **Fix:** `fakeAuth`, `resetSupabase` and `mockSupabase` live in `src/test/supabaseFake.ts` (imports nothing from the app); `utils.tsx` re-exports them. Tests use `(await import("../test/supabaseFake")).mockSupabase()` in `vi.mock`. Also split `src/test/matchMedia.ts` so `setup.ts` and `utils.tsx` share it.
- **Files:** admin/src/test/supabaseFake.ts, matchMedia.ts, utils.tsx
- **Commit:** 608ffb7

**2. [Rule 3 - Blocking] Icons and Button ref**
- **Found during:** Tasks 1 and 2
- **Issue:** The nav needs 20px icons that the Icon set did not have, and ConfirmDialog needs refs on Button to focus the safe button. Icon.tsx and Button.tsx are not in `files_modified`.
- **Fix:** Added `box`, `folder`, `users`, `swap`, `sliders` icons; added an optional `ref` prop to Button (passes through `...rest`, React 19).
- **Commits:** 608ffb7, 550e4f9

**3. [Rule 2 - Missing critical] Native close recovery**
- **Issue:** A browser can close a modal dialog on a second Esc without a cancelable `cancel` event, which would break "ignores Esc while pending" and leave the provider out of step.
- **Fix:** `onClose` re-opens the dialog while pending and dismisses otherwise (T-02-51 support).
- **Commit:** 550e4f9

Existing tests (LoginPage, ChangePasswordPage, Toast) were left on their own local mocks; they still pass with the new `setupFiles`. Moving LoginPage.test onto the shared helpers is optional follow-up.

## Backstop (manual) checks not run
Both are marked `verification: backstop` in the plan and need a real browser: a 200-character toast/dialog message wrapping with the footer visible, and keyboard use of the drawer at 375px. The jsdom tests cover the logic (focus trap, close paths, focus return, wrapping markup) but not real layout; CSS is not applied under `css: false`.

## Known Stubs
None.

## Threat Flags
None. T-02-51 mitigated: one shared ConfirmDialog, safe button first when destructive, caller-supplied verb + noun labels.

## Self-Check: PASSED
All files above exist; commits 608ffb7, 7db53b2, 550e4f9 are ancestors of HEAD; `npm --prefix admin run lint`, `build`, `test` exit 0.
