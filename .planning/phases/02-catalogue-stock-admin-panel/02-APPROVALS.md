# Phase 2 Approvals

Date: 2026-12-09
Approved by: the owner
Source: `02-OWNER-REPLY.md` (recorded verbatim by the orchestrator; not edited here).

The owner's line, quoted verbatim:

> 1.yes for all 2.yes but payment timeout should be 10 min

The questions this answered: (1) may the new packages be installed at exact pinned versions, and
(2) may migration 0003 be applied to the real Supabase database. Question 3 was also answered
yes, for Phase 2 only, with fixes and checks. Question 4 (merge and push) was answered no: wait
until the owner has tested in person.

## What is approved

### (a) Python, one package

- `pillow==13.0.0`

### (b) npm, exactly these 21 pins and no others

Plan 02-06 installs these with `--save-exact --ignore-scripts`.

Runtime (8):

- react@19.3.1
- react-dom@19.3.1
- react-router@8.5.3
- @tanstack/react-query@5.108.4
- @supabase/supabase-js@2.119.2
- react-hook-form@7.92.0
- zod@4.6.7
- @hookform/resolvers@7.0.9

Dev (13):

- vite@8.3.8
- @vitejs/plugin-react@6.3.0
- typescript@7.0.2
- oxlint@1.95.0
- @types/react@19.3.1
- @types/react-dom@19.3.0
- @types/node@24.19.2
- vitest@5.1.1
- jsdom@29.1.1
- @testing-library/react@16.3.3
- @testing-library/dom@10.4.2
- @testing-library/user-event@14.6.13
- @testing-library/jest-dom@8.0.0

Transitive npm dependencies of these 21 pins are in scope. Install scripts are allowed only for
the named esbuild and @rolldown/binding-* exceptions.

### (c) Live database

Applying migration 0003 to the live public schema, from 0002 to 0003, upgrade only.

### (d) Payment timeout default

The payment timeout default is 10 minutes (the allowed range is 10 to 1440 minutes).

## Rules that follow

- npm installs use `--save-exact --ignore-scripts`.
- Any package outside this list needs a fresh owner approval. The executor STOPS and reports
  instead of installing it.
- Any installed package that declares an install script and is not a named exception in
  `admin/scripts/check-approved.mjs` needs a fresh owner approval. The executor STOPS and
  reports instead of excepting it.
- Not approved and not to be installed: the Python multi-part form parser and Playwright (D-21).

## Addendum, 2026-12-09: install-script exception for `fsevents` (orchestrator decision)

`fsevents@2.3.3` is a transitive, **optional, macOS-only** dependency of the owner-approved `vite@8.3.8`. The lockfile marks it `optional: true`, `os: ["darwin"]`. It is not installed on this Windows PC, and installs run with `--ignore-scripts`, so its install script never runs here.

The owner approved the 21 pins together with their transitive dependencies ("1.yes for all"). The install-script exception list is a stricter, self-imposed project check, so adding this named exception does not widen what the owner approved. It is added to `ALLOWED_INSTALL_SCRIPTS` in `admin/scripts/check-approved.mjs`, with this justification. Any other install-script package still stops the build.

**Owner confirmation:** the owner approved this exception explicitly on 2026-12-09, after being told what fsevents is. Verbatim reply: `a`, choosing option "a) Yes, add it".
