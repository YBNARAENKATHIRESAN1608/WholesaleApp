# Test report: Claude, 2026-12-22

Code tested: `master` at `4ef248e`. No application code was changed.
Antigravity's earlier report: `docs/TEST_REPORT_2026-12-22.md`.

**Verdict:** ordering, payment, stock, invoices and privacy rules work. No critical fault found.
Two admin-panel bugs and one security-update item need a decision.

## 1. How it was tested

- Admin panel driven with `playwright-cli` against a throwaway sandbox: the real API code, a disposable
  `test_` database schema, made-up accounts, a local stand-in for Supabase login, a fake Razorpay and no
  e-mail. The owner's live records were not touched.
- API order, payment and isolation checks by script against the same sandbox.
- All automated suites, plus the read-only `check_supabase.py` on the live database.

## 2. Problems found (1, 2 and 3 were fixed later the same day; see section 6)

| # | Level | Problem | Evidence and likely fix |
|---|---|---|---|
| 1 | Medium | **Save ignores the first click after a typo is corrected.** The error message disappears as the mouse goes down, the button moves, and the click misses. A second click saves. | Reproduced on Change password (button moved from y=645 to y=616; mouseup and click landed on a DIV; no request sent) and Add member at typing speed. The error also stays on screen after the value is corrected. Forms use react-hook-form `mode: "onBlur"`. Other forms with the same setting may be affected; not each reproduced. Likely fix: re-check a field that already shows an error on every change, or reserve space for the message. |
| 2 | Low | **Audit log page slides sideways on a phone** (285px too wide at 375px). Antigravity marked this a pass. | `AuditLogPage.tsx:184` has `.visually-hidden` text (`position: absolute`) in each row, and `.table-region` in `theme.css` is not a positioned box, so the hidden text escapes it. Likely fix: `position: relative` on `.table-region`. Diagnosis from measurements; fix not tried. |
| 3 | Medium | **Mobile `npm audit`: 17 high, 19 moderate** (13 high with `--omit=dev`). It was 0 high at the SDK 58 upgrade. | Sources of the highs: `parse5` (GHSA-wp8c-jm64-5g84) and `plist` (GHSA-rwwr-mcmf-whxp), denial-of-service type. `plist` comes through Expo config tooling. These look like build tools rather than code in the phone app, but that was not proved. Do not run `npm audit fix --force`; check with the Expo re-pin due after 2026-12-30. Admin: 0. |
| 4 | Low | MRP can be saved below the selling price with no warning (price 100.50, MRP 50). | Owner to decide whether to warn. |
| 5 | Low | Login with both boxes empty says "username or password is not right" instead of asking for them. | Wording only. |
| 6 | Low | If business details are missing in Settings, a paying retailer is told "Your invoice is ready" but it cannot be opened. | Goes away once Settings is filled in. |
| 7 | Low | Admin bundle is 913 kB (264 kB compressed). | Same as Antigravity's note. |

## 3. What passed

**Automated**

| Suite | Result |
|---|---|
| Backend pytest, whole suite, `--require-db` | 1,642 passed (445 + 485 + 712), 0 failed |
| Backend ruff | pass |
| Admin vitest | 709 of 710 in the full run; the failing file `BannersTab.test.tsx` then passed alone, 15/15 |
| Mobile jest | 404 of 412 in the full run; the 6 failing files then passed alone, 295/295 |
| Admin and mobile typecheck, lint, approved packages, secret scan, build/bundle | pass |
| Live database `check_supabase.py` | ALL CHECKS PASSED |

The 9 failures came while every suite ran at once with about 0.8 GB of memory free; 6 were 5-second timeouts.
No single clean full run of admin or mobile was done afterwards.

**Security and money (sandbox)**
- 83 routes tried signed out: all 401 except the intended public ones (health, account request, payment page).
- A retailer gets 403 on every admin route. Another shop gets 404 on a different shop's order, cancel,
  payment, re-order and invoice.
- Prices sent by the phone are ignored. Below-minimum and huge quantities are refused.
- Forged payment message refused; wrong amount does not mark paid; correct payment does; a repeat is harmless.
- Cancel returns stock once, even on a double tap. Double-tapping Place order makes one order.
- An unpaid order cancelled itself after 10 minutes and returned its stock (476 to 488).
- A deactivated shop cannot sign in.

**Admin panel (browser)**
- First-login password change, categories, products, stock changes, photos (fake picture refused), members,
  credit switch, account request, banner, product export and import check, settings, audit log, dashboard.
- Order: confirm, pack, dispatch, deliver, mark refunded. Invoice downloaded and checked by eye (IGST correct).
- 18 screens at 1280, 1024 and 375 px: only the Audit log at 375 overflows.
- Signed-out pages go to login; a retailer cannot use the admin panel; no server 500 errors.

## 4. Antigravity's report compared

- Confirmed: product-page overflow fix, `robots.txt`, signed-out redirects, clean console, bundle size.
- Its test changes in `4ef248e` only lengthen waits; they do not weaken the checks.
- Differs: Audit log at 375px fails here. Its backend run covered 18 suites (555 tests); this run covered all.
- Missed: the ignored Save click and the new mobile package warnings.

## 5. Not tested

- **The phone app on a screen.** It has no web version, so playwright-cli cannot open it. Only its automated
  tests ran. A tap-through on the owner's phone is still needed.
- Real Supabase sign-in, real Razorpay test payment, real e-mail and push notifications in this run.
- In the browser: mark paid / credit orders, CSV import that changes products, adding a featured product,
  deleting a banner, rejecting a request (covered by automated tests only).
- Python package vulnerability scan, load testing, and browsers other than Chrome.

## 6. Fixes made after this report (owner's request, 2026-12-22)

Branch `gsd/quick-261222-test-fixes`; not merged.

| # | Fix | Proof |
|---|---|---|
| 1 | 543536c: the shared `Button` no longer takes focus from the field when Save is pressed, so nothing moves mid-click. Covers every form. | New `Button.test.tsx` failed before, passes after. In the browser, one click saved on Change password, Add member, Add product and Settings after a corrected typo; a wrong value is still refused. |
| 2 | 543536c: `.table-region` is now `position: relative`. | Audit log at 375px: 0px too wide; 156px with the fix switched off in the same page. 13 screens at 3 sizes: none too wide. |
| 3 | d64ac72: exact `overrides` for `parse5`, `plist`, `glob`, `minimatch`. | `npm audit`: 0. The tools using them were run directly, plus typecheck, lint, bundle and secret scan. |

Full runs afterwards: admin 712/712, mobile 412/412. Backend unchanged.
An earlier admin run had one failure in `AuditLogPage.test.tsx`; it passed 6 of 6 repeats (with and without the change) and in the final full run.

## 7. Second full test, with Chrome DevTools MCP (2026-12-22, after the merge)

Code: `master` at `37de0eb` (fixes merged and pushed). Same kind of throwaway sandbox; live records not touched.
No application code was changed in this round.

**Result:** everything passes. Two new low-level offline problems found (below).

| Suite | Result |
|---|---|
| Backend | 1,642 passed, ruff clean |
| Admin | 712/712, typecheck and lint clean, `npm audit` 0 |
| Mobile | 412/412, typecheck and lint clean, `npm audit` 0 |
| Live `check_supabase.py` | ALL CHECKS PASSED |

**In Chrome DevTools**
- The Save fix holds with real clicks: Change password and Add member each saved on one click after a typo.
- Audit log at 375px with 25 rows, phone emulation: page 0px too wide; only the table scrolls.
- 15 screens at 1280, 1024 and 375px: none too wide, no error messages, no unlabelled controls.
- Lighthouse, login (mobile) and dashboard: Accessibility 100, Best Practices 100. SEO is low on purpose (`robots.txt` blocks search engines).
- Jobs not covered in the first round now pass: credit order marked paid (invoice created), request rejected (reason required), banner deleted, featured product added, CSV import that changed a price. These were clicked by script inside the page.
- Order, payment, stock and privacy checks repeated: same results as section 3. No server 500 errors.
- Console: no errors apart from expected ones (403 before the first password change; the offline test).
- Finished build, slow 4G and a 4x slower processor: login appears in 3.6 s (one run). On the PC, development server: 1.1 s.

**New problems (not fixed; owner to decide)**

| # | Level | Problem | Evidence and likely fix |
|---|---|---|---|
| 8 | Low | With no internet, **Confirm order stays on "Saving…"** with both buttons locked and no message. It completes by itself when the internet returns. | Reproduced on Confirm order. The same method (`useMutation`) is used in 4 places: order status, payment marking, accept request, reject request; only the first was tried. Saving a category offline shows a proper message. |
| 9 | Low | With no internet, changing a list filter keeps showing the old rows with no message. Corrects itself when the internet returns. | Reproduced on Audit log; Orders and Members use the same `keepPreviousData` setting but were not tried. |

Likely cause of both: React Query pauses requests while the browser is offline. Likely fix: `networkMode: "always"` as the default in `admin/src/main.tsx`, so the usual "Cannot reach the server" message appears. Not tried.

**Still not tested:** the phone app on a real screen, real Supabase sign-in, real Razorpay, e-mail and push.

## 8. Offline problems 8 and 9 fixed (owner's request, 2026-12-22)

Commit 2f07b18 on branch `gsd/quick-261222-offline-messages`. New `admin/src/lib/queryClient.ts` lets requests fail
while offline instead of being paused, does not retry while offline, and still reloads lists when back online.

- New `queryClient.test.tsx`: both tests failed before, pass after.
- Real browser with the internet switched off: order status, mark paid, accept request and reject request all show
  "Cannot reach the server" in under 0.1 s and unlock the buttons. Nothing is sent by itself later; pressing again works.
- Audit log, Orders and Members filters say the list could not load, then reload by themselves when back online.
- An open order page stays open when the internet drops.
- Full admin run: first 713/714, then 714/714 on a repeat with 2 workers. The one failure (`BannersTab.test.tsx`, "shows every status") passed 3 of 3 alone and does not use the changed client. That file also slipped once in section 3, so it is timing-sensitive on this PC; the exact cause was not found. Lint, typecheck, build and secret scan clean. Backend and phone app unchanged.
