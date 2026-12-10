---
phase: 03-member-app-cart-checkout-orders
plan: 07
subsystem: api
tags: [gstin, check-digit, seed, live-data-fix, media-cache, expo-env, security]

requires:
  - phase: 03-member-app-cart-checkout-orders
    provides: migration 0004 and the 03-APPROVALS.md section (b) authority for the live GSTIN fix
provides:
  - normalise_gstin refuses a GSTIN with a wrong check letter (member create/update and account requests)
  - Seed and fixtures use the valid demo GSTIN 33ABCDE1234F1Z7
  - Live demo member ramesh fixed from 33ABCDE1234F1Z5 to 33ABCDE1234F1Z7 by a guarded idempotent audited script
  - /media sends Cache-Control private, no-store
  - backend/scripts/write_mobile_env.py, the allow-listed writer of mobile/.env.local
affects: [03-05 account-request form (inherits the GSTIN rule), 03-11 mobile scaffold, 03-12 app sign-out cache clear]

actuals:
  tokens: 7000
  tasks: 3
  commits: 4
plan_head_before: 96d79cbff0eda12e820b3f6dd1c3723e115d95a2
plan_head_after: de9c515fb5aefef5059195522788328d2a8a12ed

tech-stack:
  added: []
  patterns:
    - "One allow-list for public keys: write_mobile_env imports is_public_key from write_admin_env instead of copying it"
    - "Scripts that touch the live database print fixed lines only and have a read-only --check mode"
    - "A script that ends its own transaction is tested on the savepoint-mode db_session by committing the fixture first"

key-files:
  created:
    - backend/scripts/fix_demo_gstin.py
    - backend/scripts/write_mobile_env.py
    - backend/tests/test_fix_demo_gstin.py
    - backend/tests/test_write_mobile_env.py
  modified:
    - backend/app/services/accounts.py
    - backend/app/seed/data.py
    - backend/app/routers/media.py
    - backend/tests/test_admin_members.py
    - backend/tests/test_media.py
    - backend/tests/test_admin_images.py

key-decisions:
  - "The check digit runs after the format and state checks, so the two existing state-mismatch cases still fail on the state rule"
  - "write_mobile_env writes exactly three lines (no comment header) and accepts a private or loopback IP literal or the name localhost, never another host name, so a public DNS name cannot be pointed at by mistake"
  - "main(argv, settings, target) takes settings and a target path only so tests never touch backend/.env or mobile/.env.local"

patterns-established:
  - "Refusals print one fixed REFUSED line that never contains a submitted value"

requirements-completed: []
requirements-partial: [AUTH-08, AUTH-02]  # server carry-overs only; both stay pending until the mobile and request screens exist

coverage:
  - id: D1
    description: "Create or edit a member with a wrong GSTIN check letter is refused with 422 and the UI-SPEC message; every other last character of a valid GSTIN is refused; valid GSTINs pass"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_members.py::test_create_with_a_wrong_gstin_check_letter_is_refused_with_the_message"
        status: pass
      - kind: integration
        ref: "backend/tests/test_admin_members.py::test_update_with_a_wrong_gstin_check_letter_is_refused_with_the_message"
        status: pass
      - kind: unit
        ref: "backend/tests/test_admin_members.py::test_only_the_right_last_character_of_a_gstin_is_accepted"
        status: pass
    human_judgment: false
  - id: D2
    description: "Seed demo member has the valid GSTIN; live ramesh was fixed once, audited, and a second run changes nothing"
    requirement: "AUTH-08"
    verification:
      - kind: integration
        ref: "backend/tests/test_fix_demo_gstin.py"
        status: pass
      - kind: manual
        ref: "live run of fix_demo_gstin.py between two check_supabase.py runs (see Verification)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Photos from /media carry Cache-Control private, no-store and still nosniff"
    requirement: "AUTH-02 (carry-over)"
    verification:
      - kind: integration
        ref: "backend/tests/test_media.py::test_a_member_sees_the_photo_of_a_visible_product"
        status: pass
    human_judgment: false
  - id: D4
    description: "write_mobile_env writes the three public values and refuses a service key, an http Supabase URL, a public or malformed API address, a line break and a missing mobile folder, printing no value"
    requirement: "AUTH-02 (carry-over)"
    verification:
      - kind: unit
        ref: "backend/tests/test_write_mobile_env.py"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-12-10
status: complete
---

# Phase 3 Plan 07: Server carry-overs Summary

**The member API now enforces the official GSTIN check digit (UI-SPEC wording), the live demo member's GSTIN was corrected by a guarded idempotent audited script, /media photos are sent no-store, and one allow-listed command writes the phone app's env file.**

## Performance

- **Duration:** about 25 min, plus the full backend suite
- **Completed:** 2026-12-10
- **Tasks:** 3 (1 tracer, 1 auto with a live step, 1 TDD)
- **Files:** 10 (the plan's 9 plus test_admin_images.py, deviation 3)

## Accomplishments

- `normalise_gstin` raises `GSTIN_CHECK_MESSAGE` after the format and state checks. Member create, member update and account requests all go through it. The admin panel already strips Pydantic's "Value error, " prefix.
- Fixtures and seed moved to valid numbers: `MEMBER` to `33ABCDE1234F1Z7`, the Karnataka PATCH case to `29ABCDE1234F1ZW` (confirmed with `gstin_check_char`, which gives `7` and `W`), and `DEMO_MEMBER` to `33ABCDE1234F1Z7`. The two state-mismatch cases are unchanged and still fail on the state rule. No other GSTIN-shaped value in backend tests needed a change (`test_admin_settings.py` already uses computed numbers).
- `fix_demo_gstin.py`: `UPDATE ... WHERE username = 'ramesh' AND gstin = OLD RETURNING id`, one `member.gstin_fix` audit row, commit; otherwise roll back. Read-only `--check`. Prints fixed lines only.
- `/media` now sends `Cache-Control: private, no-store` (no `max-age`), `nosniff` kept.
- `write_mobile_env.py`: three `EXPO_PUBLIC_*` lines, key through the shared `is_public_key`, refusals are one fixed line with no value, LAN address from a UDP route lookup (no packet sent) or `--api-url`.

## Task Commits

1. **Task 1 (tracer): GSTIN check digit, fixtures, seed** - `b594e74` (feat)
2. **Task 2: guarded idempotent live GSTIN fix script and its tests** - `87dc1ef` (feat)
3. **Task 3 (TDD): no-store on /media and write_mobile_env.py** - `bdac799` (feat). The media assertion was written first and seen failing before the header was changed.

4. **Fix: stale cache-header assertion in test_admin_images.py** - `de9c515` (fix)

**Plan metadata:** the docs commit that holds this SUMMARY, STATE.md, state.json and ROADMAP.md.

## Verification

- Task 1: `pytest test_admin_members.py test_seed.py --require-db`: 56 passed, 0 skipped
- Task 2 unit tests: `pytest test_fix_demo_gstin.py --require-db`: 6 passed, 0 skipped
- Task 3: `pytest test_media.py test_write_mobile_env.py test_write_admin_env.py --require-db`: 69 passed, 0 skipped
- `ruff check backend --no-cache`: All checks passed
- Acceptance greps: `private, no-store` in media.py = 1, `max-age=86400` = 0, `is_public_key` in write_mobile_env.py = 3, `git check-ignore -q mobile/.env.local` exits 0 (root `.gitignore`)
- Live sequence (D-23), in order:
  1. `check_supabase.py` before: ALL CHECKS PASSED
  2. `fix_demo_gstin.py`: "Fixed the demo member's GSTIN (1 row)."
  3. `fix_demo_gstin.py` again: "Nothing to do: the demo member's GSTIN is not the old seed value."
  4. `fix_demo_gstin.py --check`: "Demo member GSTIN check: no old seed value left." (exit 0)
  5. `check_supabase.py` after: ALL CHECKS PASSED
- Full suite `pytest backend/tests --require-db`: 885 passed, 1 failed in 24 min 53 s. The failure was a stale header assertion in test_admin_images.py (deviation 3); after the fix that file passes (41 passed, 0 skipped). The other 885 tests were green with this plan's code, so no other test depends on the old header.
- `write_mobile_env.py` was never run for real; every test uses fake settings and a temporary target. backend/.env was not read, printed or committed.
- No package added, no migration, no schema change.

## Decisions Made

See key-decisions above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug, tests] The new fix-script tests lost their fixture rows**
- **Found during:** Task 2 (first run)
- **Issue:** `old_value_count` and `fix` end their transaction as the plan requires. On the savepoint-mode `db_session` a rollback also discards rows that were only flushed, so 4 of 6 tests failed.
- **Fix:** the tests save their profile with a `commit` first (a small `_member` helper), the way a real row is saved before the script reads it. Script code unchanged.
- **Files modified:** backend/tests/test_fix_demo_gstin.py
- **Committed in:** 87dc1ef

**2. [Rule 1 - Bug, lint] Two ruff findings in the new files**
- A line over the length limit in `write_mobile_env.py` and S104 on the literal `0.0.0.0` used as a test input. Split the condition; added a targeted `noqa` on the test input.
- **Committed in:** bdac799

**3. [Rule 1 - Bug, tests] A second test asserted the old cache header**
- **Found during:** the full-suite run after Task 3
- **Issue:** `test_admin_images.py::test_the_stored_photo_is_served_to_a_signed_in_user_through_media` still expected `private, max-age=86400`, which IN-03 removes. The plan's file list did not name it; its focused verify did not run it.
- **Fix:** the assertion now expects `private, no-store`.
- **Files modified:** backend/tests/test_admin_images.py
- **Committed in:** the fix commit that follows bdac799 (see Task Commits)

---

**Total deviations:** 3 minor, both in tests or lint. No scope change.

## Authentication Gates

None. The live script ran with the existing backend settings.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change; the live change was the one row named in 03-APPROVALS.md section (b).

## Issues Encountered

None beyond the deviations above.

## Next Phase Readiness

- Plan 03-05 (account-request form) inherits the GSTIN check digit through `normalise_gstin`.
- `mobile/` does not exist yet; `write_mobile_env.py` refuses with a fixed line until plan 03-11 creates it, and is then run once by the owner: `backend/.venv/Scripts/python backend/scripts/write_mobile_env.py`.
- AUTH-08 stays pending (not ticked): the GSTIN rule is in place, the request screens are not.

## Self-Check: PASSED

- backend/scripts/fix_demo_gstin.py, backend/scripts/write_mobile_env.py, backend/tests/test_fix_demo_gstin.py, backend/tests/test_write_mobile_env.py: found
- Commits b594e74, 87dc1ef, bdac799, de9c515: found on the branch
