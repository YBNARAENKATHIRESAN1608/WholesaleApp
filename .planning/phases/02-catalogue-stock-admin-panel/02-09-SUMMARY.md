---
phase: 02-catalogue-stock-admin-panel
plan: 09
subsystem: ui
tags: [react, session-expiry, unsaved-changes, react-router, security-tooling, oxlint, vitest]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: 02-06 apiFetch and AuthProvider, 02-07 Button, FormField, PasswordInput, Callout, 02-08 ConfirmProvider/useConfirm and the shared test helpers
provides:
  - "apiFetch hands a final 401 to onSessionExpired listeners with a retry function; a listener that handles it makes apiFetch return the retried response"
  - "useAuth().registerDirty() and useAuth().requestReauth(retry)"
  - "SessionExpiredDialog (alertdialog, 'Sign in again to save')"
  - "useUnsavedChangesGuard(isDirty): dirty registration, router blocker, beforeunload"
  - "check-secrets.mjs, .npmrc (save-exact, ignore-scripts), .oxlintrc.json (react/no-danger error), admin/README.md"
  - "backend/scripts/write_admin_env.py writing the git-ignored local admin settings file with public values only"
affects: [02-10, 02-11, 02-12, 02-13, 02-14]

actuals:
  tokens: 11000
  tasks: 3
  commits: 4
plan_head_before: 536fb9815201d0a5279d3c78b0da69b2629282ab
plan_head_after: 8cdca70923e10a535b7b3db4637e656b882ac109
commits: 4
status: complete

tech-stack:
  added: []
  patterns:
    - "Session-expiry listener contract: (retry) => boolean | Promise<boolean>. true = handled (re-signed in and retry ran), false = not handled, caller gets the normal 401 error. api.ts no longer signs out itself; the AuthProvider listener does that in the no-dirty-form case"
    - "A save repeated after re-sign-in runs with reauthed=true, so a second 401 is an ordinary error and never loops"
    - "SessionExpiredDialog is mounted only while open (a closed dialog's fields would be found by label queries and stay in the DOM)"
    - "The guard blocks only while status is 'admin', so 'Log out without saving' is not followed by a second question"

key-files:
  created:
    - admin/src/auth/SessionExpiredDialog.tsx
    - admin/src/auth/SessionExpiredDialog.test.tsx
    - admin/src/hooks/useUnsavedChangesGuard.ts
    - admin/scripts/check-secrets.mjs
    - admin/.npmrc
    - admin/.oxlintrc.json
    - admin/README.md
    - backend/scripts/write_admin_env.py
  modified:
    - admin/src/lib/api.ts
    - admin/src/auth/AuthProvider.tsx
    - admin/src/auth/LoginPage.tsx
    - admin/.env.example

key-decisions:
  - "Several saves failing at once while the dialog is open queue up; one sign-in repeats each of them once"
  - "Log out without saving rejects the waiting saves with ApiError(401, 'session_ended') so no caller hangs"
  - "LoginPage shows the session-ended notice as an info Callout (role=status); real errors (wrong password, server) stay danger with role=alert"

patterns-established:
  - "Forms call useUnsavedChangesGuard(isDirty) inside the signed-in shell (needs ConfirmProvider and a data router) and save through apiFetch"

requirements-completed: [AUTH-07]

duration: 35min
completed: 2026-12-09
---

# Phase 2 Plan 09: Session expiry, unsaved-changes guard and security tooling Summary

**An expired session during an edit keeps the form and a "Sign in again to save" dialog repeats the save once; leaving a changed form asks first; the admin bundle is scanned for server secrets and the owner has a one-command local setup.**

## Performance

- **Duration:** about 35 min
- **Tasks:** 3 (task 2 as RED then GREEN)
- **Commits:** 4 (measured from the ledger)

## Accomplishments
- Dirty form plus final 401: the form stays, the dialog (username read-only, password, "Sign in and save", "Log out without saving") signs in with the same username and the save is repeated exactly once; a second failure shows the normal error. Esc and backdrop do nothing.
- No dirty form: the admin goes to /login with "Your session ended. Please sign in again." and returns to the same page after signing in.
- `useUnsavedChangesGuard`: "Leave without saving?" / "Your changes will be lost." with "Keep editing" focused first, plus a `beforeunload` listener only while dirty.
- `check:secrets` passes on the real build; a probe file containing a key-shaped `sb_secret_...` string made it exit 1 and the probe was then removed.
- `react/no-danger` is a lint error, `.npmrc` sets `save-exact` and `ignore-scripts`, README gives plain-English run steps.
- `write_admin_env.py` ran and wrote the three public values; it printed `Wrote admin/.env.local (3 values, not shown)` and `ADMIN_ORIGIN is http://localhost:5173: yes`. `git check-ignore admin/.env.local` succeeds and `git ls-files` lists nothing for it. The file was not read back (the environment's secret guard also blocks reading it), so only the script's own output and the gitignore status were verified.

## Task Commits

1. Task 1 (tracer): c37a560 feat - sign in again to save when the session ends during an edit
2. Task 2 RED: 6ea6f3b test - leaving a form with unsaved edits asks first
3. Task 2 GREEN: 54fbe2f feat - Leave without saving guard
4. Task 3: 8cdca70 feat - secret scan, lint and npm settings, local setup script, README

Tracer gate: the tracer slice's verify is automated-only; `npm run test` and `npm run build` re-ran green before expanding.

## Deviations from Plan

**1. [Rule 1 - Bug] check-secrets flagged supabase-js itself**
- **Found during:** Task 3
- **Issue:** The literal scan for `sb_secret_` matched `startsWith("sb_secret_")` inside the bundled supabase-js (it uses it to refuse such a key in a browser), so `check:secrets` could never pass.
- **Fix:** `sb_secret_` counts only when 8 or more key characters follow it (`/sb_secret_[A-Za-z0-9_-]{8,}/`); the other three patterns stay literal. Verified with a key-shaped probe (exit 1) and the real dist (exit 0). The string `sb_secret_` is still in the script as the plan's acceptance check requires.
- **Files modified:** admin/scripts/check-secrets.mjs
- **Commit:** 8cdca70

**2. [Rule 3 - Blocking] Closed dialog stayed in the DOM**
- **Found during:** Task 1
- **Issue:** Always rendering SessionExpiredDialog put a hidden Username/Password pair on every page, which made label queries ambiguous (14 tests failed).
- **Fix:** It is mounted only while the question is open.
- **Commit:** c37a560

**3. [Rule 1 - Bug] Contract detail: api.ts no longer signs out**
- The plan's `requestReauth(retry)` contract required keeping the page, but api.ts signed out locally on every final 401, which sent the shell to /login. Sign-out moved into the AuthProvider listener for the no-dirty-form case only.

Also: `admin/.env.example` already existed from 02-06 and was rewritten with the plan's content (values empty).

## Issues Encountered
- Enabling the oxlint react plugin surfaces two pre-existing warnings (Toast.test.tsx, ChangePasswordPage.tsx: React Compiler hints). They are warnings, lint exits 0; left as out of scope. My own ref-in-render warning in the guard was fixed.

## Known Stubs
None.

## Threat Flags
None. T-02-33 (secrets in bundle), T-02-35 (react/no-danger), T-02-52 (read-only username in the re-sign-in dialog) and T-02-SC (.npmrc, check:approved re-run: `approved: ok`) are mitigated as planned.

## Human check pending
The plan's human-check (real Supabase login as admin and ramesh, narrow-window drawer with keyboard) was not run by the agent; it needs the owner. Start commands are in `admin/README.md`.

## Verification
- `npm --prefix admin run lint` exit 0 (2 pre-existing warnings), `build` exit 0, `test` 105 passed, `check:secrets` "no secrets found", `check:approved` "approved: ok", `git check-ignore admin/.env.local` succeeds.

## Self-Check: PASSED
