---
phase: 02-catalogue-stock-admin-panel
source: owner in-person test (D-22, D-23 in 02-CONTEXT.md) plus two coordinator items
fixed_at: 2026-12-09
items: 8
status: all_fixed
---

# Phase 2: UAT Fix Report

Fixes for what the owner found while testing Phase 2 in person. The server and the admin panel apply the same rules. Field-level error placement, the 422-to-field mapping and the 409 "changed by someone else" flow are unchanged. There are no migrations, no new packages, and no changes to the live settings row, `check-approved.mjs` or the seeded passwords.

| # | Change | Commit |
|---|--------|--------|
| 1 | **GSTIN.** A wrong length says "A GSTIN has exactly 15 characters. You typed {n}." A wrong shape says "This GSTIN doesn't follow the GST format, for example 33ABCDE1234F1Z5." The official mod-36 check digit is now verified, implemented once in `gst_states.py` (`gstin_check_char`, `gstin_checksum_ok`) and mirrored in `gstStates.ts` (`gstinCheckChar`, `gstinChecksumOk`). A mismatch says "This GSTIN's last character doesn't match — please check for a typo." Tests generate made-up GSTINs with the algorithm and confirm that every one-character typo is refused. Fixtures now use computed valid numbers. | 6133a0b |
| 2 | **State code.** The rule that the first two digits must match the state is unchanged. It runs after the format check and before the check digit, and is covered by the new GSTIN tests. | (no change) |
| 3 | **Invoice prefix (D-22).** 1 to 5 of A–Z and 0–9 (no `/` or `-`), upper-cased. Message: "Invoice prefix is 1 to 5 letters or numbers, for example INV." The hint now reads "…for example INV/26-27/0001." The input is capped at 5. A saved row is validated when the form opens, so an older, longer prefix shows the error instead of crashing. The DB default `INV` is kept and there is no migration. | f6d065d |
| 4 | **Alert e-mail.** Requires a 2–24 letter top-level domain and no consecutive dots. A domain within edit distance 2 of gmail.com, googlemail.com, yahoo.com, yahoo.co.in, outlook.com, hotmail.com, live.com, rediffmail.com or icloud.com, or one of those followed by extra letters (`gmail.comHHHHHH`), is refused with "Did you mean {user}@{provider}?". Real near-miss domains (ymail.com, mail.com, email.com, yahoo.co.uk/.co.jp/.co.id/.ca, live.ca/.cn, hotmail.ca) are allowed. The field is still optional. | da10b44 |
| 5 | **Address.** At least 15 characters and must contain a 6-digit PIN code (`\b[1-9][0-9]{5}\b`, ASCII word boundaries on the server to match JavaScript). Message: "Include the full address with the 6-digit PIN code." | 4496e61 |
| 6 | **Legal name.** At least 3 characters, including at least one letter (any script). Message: "Legal name needs at least 3 characters, including letters." | b412b98 |
| 7 | **Members refused on /admin before the password-change gate.** A temporary-password member (ramesh) used to be sent to "Choose a new password" in the admin panel. Every `/admin` router now mounts under its own parent. There, `require_admin` runs the role check (`require_admin_role`) before the must-change gate (`get_current_user`). So a non-admin gets 403 `admin_required` on every `/admin` route, including `GET /admin/session`. An admin with a temporary password still gets `password_change_required`, and `POST /me/password` stays reachable for everyone. No walker was weakened: a new walker plus a canary prove the order, and the must-change gate off `/admin` is unchanged. A LoginPage test covers the panel refusing such a member. The API exposes no role on a 403, so the panel relies on this server fix. | 929793f |
| 8 | **CSV export name.** Changed to `products-YYYYMMDD-HHMM.csv` in India time, both in the server's Content-Disposition and in the panel's `link.download` (`exportStamp`, formerly `todayStamp`). A hint under the button: "Each download has the date and time in its name. Open the newest file." | e10d8c1 |

## Verification

All commands ran in the main checkout (`workflow.use_worktrees: false`) on branch `gsd/phase-02-catalogue-stock-admin-panel` at e10d8c1.

| Command | Result |
|---------|--------|
| `pytest backend/tests/test_admin_settings.py --require-db -q` | 130 passed |
| `pytest backend/tests --require-db -q` | 764 passed, 0 failed, 0 skipped (12:54) |
| `ruff check backend --no-cache` | All checks passed |
| `npm --prefix admin run lint` | exit 0, 0 errors, 6 warnings (all the existing kinds: react-hook-form `watch`, AuthImage effect, Toast test globals) |
| `npm --prefix admin run build` | built (only the existing chunk-size notice) |
| `npm --prefix admin test` | 24 files, 435 tests passed |
| `npm --prefix admin run check:secrets` | no secrets found |

## Notes for the owner

- The live settings row was not changed. If its saved GSTIN, address, legal name, prefix or e-mail no longer meets the new rules, the Settings page now shows those errors as soon as it opens. Correct them and save.
- The GSTIN format example the owner chose, 33ABCDE1234F1Z5, is only an example of the shape. Its last character is not the right check digit (the correct one would be 7), so typing it exactly is refused as a typo.
- The member form (`/admin/members`) still uses the earlier GSTIN shape check without the check digit. These fixes were scoped to Settings.
