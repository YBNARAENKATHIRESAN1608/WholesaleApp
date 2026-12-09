---
phase: 02-catalogue-stock-admin-panel
plan: 06
subsystem: ui
tags: [react, vite, typescript, supabase-auth, react-router, tanstack-query, vitest, supply-chain]

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: 02-APPROVALS.md (the 21 owner-approved npm pins)
  - phase: 01-foundation-auth
    provides: GET /admin/session, require_admin, the members.invalid login convention
provides:
  - "admin/ Vite + React + TypeScript app holding exactly the 21 approved pins, committed lockfile"
  - "admin/scripts/check-approved.mjs: exact-pin, approved-set and lockfile install-script enforcement"
  - "src/lib/supabase.ts (sessionStorage client, toEmail) and src/lib/api.ts (ApiError, apiFetch, apiJson, onSessionExpired)"
  - "src/auth/AuthProvider.tsx (AuthProvider, useAuth, RequireAdmin, CheckingSignIn) around GET /admin/session"
  - "Login screen, AppShell with the five sections, routes array, tracer plus behaviour tests (AUTH-07)"
affects: [02-07, 02-08, 02-09, 02-10, 02-11, 02-12, 02-13, 02-14]

actuals:
  tokens: 7500
  tasks: 2
  commits: 2
plan_head_before: 15a5ce9c2d784926e3cd7d540104ad339f1dee2a
plan_head_after: 3c5bdf9570157c11a5b759c305d74063538886b6
commits: 2

tech-stack:
  added: [react 19.3.1, react-dom 19.3.1, react-router 8.5.3, "@tanstack/react-query 5.108.4", "@supabase/supabase-js 2.119.2", react-hook-form 7.92.0, zod 4.6.7, "@hookform/resolvers 7.0.9", vite 8.3.8, "@vitejs/plugin-react 6.3.0", typescript 7.0.2, oxlint 1.95.0, vitest 5.1.1, jsdom 29.1.1, "@testing-library/* (4)", "@types/* (3)"]
  patterns:
    - "Auth state machine in one provider; the server (GET /admin/session) decides, the panel only reflects it"
    - "Return path accepted only when it starts with / and not // or /\\"
    - "Tests mock only the supabase client and stub fetch; the real toEmail, api wrapper, provider and router run"

key-files:
  created:
    - admin/package.json
    - admin/package-lock.json
    - admin/.env.example
    - admin/index.html
    - admin/vite.config.ts
    - admin/tsconfig.json
    - admin/scripts/check-approved.mjs
    - admin/src/main.tsx
    - admin/src/router.tsx
    - admin/src/lib/supabase.ts
    - admin/src/lib/api.ts
    - admin/src/auth/AuthProvider.tsx
    - admin/src/auth/LoginPage.tsx
    - admin/src/auth/LoginPage.test.tsx
    - admin/src/components/AppShell.tsx
  modified: []

key-decisions:
  - "sessionStorage via supabase-js (storageKey wholesale-admin-auth, URL detection off); never a service key in the frontend"
  - "RequireAdmin and LoginPage both redirect from provider status, so there is one source of truth and no double navigation"
  - "router.tsx carries two stand-ins (change-password heading, not-found text) so the redirects cannot loop; 02-07 and 02-08 replace them"
  - "Any 403 other than password_change_required is treated as a refusal (signed out locally), not only admin_required and account_inactive"
  - "api.ts signs out locally and notifies onSessionExpired when a 401 survives one refresh, so any later screen drops to login"

patterns-established:
  - "Test harness: vi.hoisted fake supabase auth + vi.stubGlobal fetch + createMemoryRouter over the real routes"

requirements-completed: [AUTH-07]
requirements-partial: [ADM-02]  # first slice only; the shared components arrive in 02-07 onward, left Pending in REQUIREMENTS.md

status: complete
duration: 25min
completed: 2026-12-09
---

# Phase 2 Plan 06: Admin Panel Scaffold and Sign-in Tracer Summary

**Custom React admin panel with only the 21 owner-approved npm pins, a lockfile checker, and a Supabase sign-in that admits a user only after GET /admin/session returns 200.**

## Performance

- **Duration:** about 25 minutes (including two stops for the fsevents decision)
- **Tasks:** 2 (1 tracer, 1 auto/tdd)
- **Files:** 15 created

## Accomplishments

- An admin signs in with username and password (sent as username@members.invalid, trimmed and lowercased) and lands in a shell showing "Signed in as {username}" and the five sections in UI-SPEC order.
- A member (403 admin_required or account_inactive) is signed out locally and sees the refusal text; wrong credentials give one combined message with the password cleared and the username kept; a temporary-password admin is sent to /change-password.
- Network failure and 5xx get their own messages; "Log out of admin" clears the session and the query cache; the sign-in check shows "Checking your sign-in…" in a role=status region.
- `check:approved` fails on any package outside the 21, any range, or any install-script package that is not a named exception.

## Task Commits

1. **Task 1: scaffold, approved pins, checker, sign-in tracer** - `5606f1d` (feat)
2. **Task 2: sign-in failure paths, return path, logout tests** - `3c5bdf9` (test)

## Verification

- `npm --prefix admin run check:approved` prints `approved: ok`; `lint`, `build` and `test` exit 0 (15 tests pass).
- `npm --prefix admin audit`: found 0 vulnerabilities (129 packages installed, 197 lockfile entries).
- Install flags used: `--save-exact --ignore-scripts`. Only `fsevents` declares an install script in the lockfile.
- Acceptance greps all return 1 or more.

## Decisions Made

See key-decisions above. The two choices that matter to later plans: `useAuth()` exposes `{status, username, notice, signIn, signOut, recheck}` as in the plan, and `signIn` returns `"admin" | "needs-password-change" | "failed"`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Redirect loop on /change-password and unknown paths**
- **Found during:** Task 1 (router design)
- **Issue:** With only `/login` and `/` in the routes array, a needs-password-change admin would be redirected to `/change-password`, which matches the `*` child under `RequireAdmin`, which redirects again.
- **Fix:** added a standalone `/change-password` route with a small stand-in heading and a stand-in element for the catch-all, both marked for replacement by 02-07 and 02-08.
- **Files modified:** admin/src/router.tsx
- **Commit:** 5606f1d

**2. [Rule 2 - Missing critical] Open-redirect guard also rejects a backslash**
- **Found during:** Task 1 (LoginPage)
- **Issue:** The plan guard ("starts with / and not //") lets `/\evil.example` through, which browsers treat like `//`.
- **Fix:** also rejects `/\`; tested.
- **Files modified:** admin/src/auth/LoginPage.tsx, admin/src/auth/LoginPage.test.tsx
- **Commit:** 5606f1d, 3c5bdf9

**3. [Rule 3 - Blocking] Test env values**
- **Found during:** Task 1
- **Issue:** `supabase.ts` throws on missing variables, so the real module cannot load under Vitest without them.
- **Fix:** `vite.config.ts` sets public dummy `VITE_*` values for tests only; added `admin/.env.example` (no secrets).
- **Commit:** 5606f1d

### Process deviations

- **TDD order (Task 2):** the full failure-path implementation was written in Task 1 alongside the tracer, so Task 2's tests passed on first run apart from one test bug (an escaped backslash in the test string). No RED commit exists. The behaviour is covered by the 14 tests added in Task 2.
- **Install-script exception (checkpoint):** the first `check:approved` run failed on `fsevents@2.3.3` (an optional, macOS-only dependency of vite, `os: darwin`, not installed on this PC). Execution stopped as the plan requires. The owner approved a named `fsevents` exception ("a"), recorded in 02-APPROVALS.md (commit 15a5ce9); the orchestrator made the one-entry edit to `check-approved.mjs` and I did not change it further.

## Auth Gates

None.

## Known Stubs

| File | Stub | Resolved by |
|------|------|-------------|
| admin/src/router.tsx | `ChangePasswordStandIn` (heading only) | Plan 02-07 |
| admin/src/router.tsx | `NotFoundStandIn` (one line of text) | Plan 02-08 |
| admin/src/auth/LoginPage.tsx, AppShell.tsx | Unstyled structure, no skip link, drawer or breadcrumb | Plans 02-07 and 02-08 (shared components and UI-SPEC styling) |

These are intentional and do not block this plan's goal (sign-in and shell).

## Threat Flags

None. The plan's register (T-02-34, T-02-36, T-02-37, T-02-38, T-02-SC) is covered: server-gated admission, return-path guard, local sign-out plus `queryClient.clear()`, one combined credentials message, and the approved-pin checker.

## Issues Encountered

- A warning from Vite that the single bundle is 566 kB (above 500 kB). Not an error; code splitting belongs with the screens in later plans.
- `check:secrets` points at `scripts/check-secrets.mjs`, which arrives in Plan 02-09 as planned.

## Next Phase Readiness

Plans 02-07 onward can import `apiJson`, `ApiError`, `useAuth`, `RequireAdmin` and extend `routes`. Run them one after another, since they share `router.tsx`.

## Self-Check: PASSED

- Files: all 15 created files exist under D:/WholesaleApp/admin.
- Commits: 5606f1d and 3c5bdf9 are ancestors of HEAD.
