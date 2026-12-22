# Phase 4 Approvals

Date: 2026-12-11
Recorded by: the orchestrator, under the owner-approved autonomy rules (decide technical things alone;
ask the owner only for money, changing an owner decision, or a safety block).
This is an orchestrator-authorised record. It is not a quote from the owner.

The autonomy rules allow the executor to install packages at the plan's exact pins, to apply the
planned migration to the live database, and require it to STOP and report on any failure. Nothing here
goes beyond those rules. No merge and no push.

## (a) Live migration 0005 (upgrade only)

Plan 04-02 applies revision 0005 (`payment_sessions`, `orders.cancel_reason`, the payment and invoice
detail columns, the `order_expired` stock reason, the invoice-prefix CHECK, and the two consent columns on
`account_requests`) to the live Supabase `public` schema. Safeguards:

- Tested first on throwaway `test_` schemas, including the 0005 to 0004 round trip and the lock-down
  check (plan 04-01).
- `check_supabase.py` must print `ALL CHECKS PASSED` before and after. The "before" run uses
  `--allow-pending-upgrade` (live behind head is then an INFO line); the "after" run uses no flag, so a
  skipped or half-done upgrade fails.
- `db_status.py` before and after, with the same `profiles_oid` (the profiles table is not rebuilt).
- The new table `payment_sessions` gets `_lock_down` (row level security on, no API-role privileges).
- Revisions 0001-0004 are untouched (diff-checked against the phase-start commit `a585639`).
- The upgrade counts any violating invoice-prefix rows first and stops with an error instead of changing
  data.
- No downgrade against `public`, no manual SQL. Any failure means STOP and report.

## (b) Python pins

Exact versions, all published at least 14 days before 2026-12-11, OSV query clean, wheel SHA-256
recorded. Installed with `pip install -r requirements-dev.txt -c constraints.txt`. Rule: if pip wants to
add or change any other distribution, STOP.

| Package | Pin | Published | Wheel SHA-256 | OSV | Use |
|---|---|---|---|---|---|
| reportlab==5.1.2 | 5.1.2 | 2026-11-25 | `8ec602de18aff4db94f3b5846f877e66edbcb42969c4100b2ae5dd69a7f3e84e` (`reportlab-5.1.2-py3-none-any.whl`) | none | GST invoice PDFs (BSD, ReportLab Inc.) |
| charset-normalizer==3.5.3 | 3.5.3 | 2026-11-23 | `40b2ba91f0851aa864994b3c7022e4d96d09026717e6a72e44410d6fb3a74a13` (`charset_normalizer-3.5.3-cp312-cp312-win_amd64.whl`) | none | reportlab's only new dependency (MIT) |
| pypdf==7.2.0 | 7.2.0 | 2026-11-26 | `5edb9b033dd55cecead9303370e6854c1a3b979669bde1c46024cde0228405b1` (`pypdf-7.2.0-py3-none-any.whl`) | none | tests only, in requirements-dev.txt (BSD-3) |

reportlab requires `pillow>=13.0.0`; pillow 13.0.0 is already installed and approved (phase 2).

## (c) Mobile pins for plan 04-17

Exact and SDK 57 bundled (`bundledNativeModules`):

- expo-web-browser@57.0.3 (published 2026-09-11)
- expo-file-system@57.0.7 (published 2026-09-11)
- expo-sharing@57.0.27 (published 2026-11-23)

Installed with `npm install --save-exact --ignore-scripts`. The install-script rule (e) and audit rule (f)
of `03-APPROVALS.md` apply unchanged: the only accepted high finding stays the recorded `expo-router` to
`query-string` to `decode-uri-component` chain; any other new high or critical finding means STOP.

## (d) Font asset (repository files, not packages)

Noto Sans, hinted static TrueType, so the rupee sign (U+20B9) prints in the invoice PDF. Licence: SIL Open
Font License 1.1 (OFL), file committed beside the fonts. Each download is checked against these SHA-256
values in an isolated scratch folder before it is copied into the repository; a mismatch means STOP.

| File | Source | SHA-256 |
|---|---|---|
| NotoSans-Regular.ttf | `https://github.com/notofonts/notofonts.github.io/raw/main/fonts/NotoSans/hinted/ttf/NotoSans-Regular.ttf` | `478c558ea716033cd60c03438f628dfa75694dcf6b5f6d505a2f05fd2b4f3823` |
| NotoSans-Bold.ttf | `https://github.com/notofonts/notofonts.github.io/raw/main/fonts/NotoSans/hinted/ttf/NotoSans-Bold.ttf` | `1df075a380fc7cb898acf64c1f7b3b4dd780de3caa860178bf929de35817a913` |
| OFL.txt | `https://github.com/notofonts/latin-greek-cyrillic/raw/main/OFL.txt` | `cee9892f9f0cc8fe882c9e9537ee6a89621d86ee7ceaf70b02e2b2b1c25c061a` |

Target folder: `backend/app/assets/fonts/`.

## (e) Decisions

- No Razorpay Python SDK (D-02): three HTTPS calls through the existing httpx.
- No `react-native-webview` (D-01): `expo-web-browser` works in Expo Go.
- No paid service.

## (d) Owner-requested test tool (2026-12-11)

| Package | Version | Published | Where | Check |
|---|---|---|---|---|
| @playwright/cli | 0.1.25 (exact) | 2026-11-18 (23 days) | global npm, dev machine only — not in any project manifest | OSV: no known issues; installed with --ignore-scripts |
| playwright / playwright-core (its dependencies) | 1.66.0-alpha-2026-11-18 | 2026-11-18 | same | OSV: no known issues |

Reason: the owner asked (2026-12-11) to install https://github.com/microsoft/playwright-cli (Microsoft, Apache-2.0) and use it to test the admin website. 0.1.26 (published 2026-12-10) was skipped by the 14-day rule.

Update 2026-12-22: the owner asked for the latest version. Global @playwright/cli is now 0.1.27 (exact, published 2026-12-17, 5 days old: owner-requested exception to the 14-day rule), with playwright / playwright-core 1.67.0-alpha-2026-12-17, installed with --ignore-scripts. Dev machine only, not in any project manifest. Claude Code skill added in `.claude/skills/playwright-cli/`.

Update 2026-12-22: the owner asked for the official Chrome DevTools integration. Claude Code plugin chrome-devtools-mcp@chrome-devtools-plugins 1.17.0 (Google ChromeDevTools, user scope) and global npm chrome-devtools-mcp 1.17.0 (exact, --ignore-scripts; published 2026-12-17; owner-requested exception if under 14 days). Dev machine only, not in any project manifest.

Update 2026-12-22: the owner asked to resolve the mobile `npm audit` warnings (17 high, 19 moderate). `mobile/package.json` now has exact `overrides` for indirect build/test packages; no direct dependency changed. All were published 14+ days earlier: parse5 8.1.1 (2026-11-07), plist 5.1.2 (2026-11-19), glob 14.0.8 (2026-12-06, replaces glob 10 and 13), minimatch 11.0.10 (2026-11-30, replaces minimatch 9 and 10). They bring entities 9.0.0, path-scurry 3.0.3 and @isaacs/nonrecursive-glob-match 1.1.0. No install scripts. Result: 0 vulnerabilities. These are major versions beyond what their parents ask for, so re-check or remove the overrides at the next Expo/Jest update.
