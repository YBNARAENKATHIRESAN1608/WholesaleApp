---
phase: 03-member-app-cart-checkout-orders
scope: commits 3eb3769 + c92460b (Request an account form tightening, admin duplicate warnings)
reviewed: 2026-12-11T00:00:00Z
depth: standard
files_reviewed: 7
files_reviewed_list:
  - mobile/app/(auth)/request-account.tsx
  - mobile/src/lib/formChecks.ts
  - mobile/src/api/requests.ts
  - backend/app/routers/account_requests.py
  - backend/app/routers/admin_account_requests.py
  - admin/src/pages/requests/RequestDetailPage.tsx
  - admin/src/pages/requests/api.ts
findings:
  critical: 1
  warning: 7
  info: 6
  total: 14
  necessity: 1
status: issues_found
---

# Phase 3: Code Review Report (Request an account form, commits 3eb3769 and c92460b)

**Reviewed:** 2026-12-11
**Depth:** standard, plus cross-file checks of the code these files call: services/account_requests.py, services/accounts.py, services/emailcheck.py, services/gst_states.py, mobile gstStates.ts, mobile checkout.tsx, routers/orders.py, admin_members.py and MemberFormPage.tsx
**Files Reviewed:** 7 source files. Test files were read for context only.
**Status:** issues_found

## Summary

Every rule was compared between the client and the server: names, mobile number, e-mail, GSTIN, address parts, PIN, username, reserved names and the privacy tick. The ASCII rules match exactly. That covers the order of checks, the length limits, the regexes, the reserved list (23 entries on each side) and the GSTIN checksum. The differences are in Unicode handling and in some message wording.

Checked and found safe:
- **Duplicate lookup data exposure.** It runs only behind `require_admin` and shows nothing to requesters. The usernames it shows are rendered as React text, so they are escaped.
- **SQL LIKE.** The duplicate lookup uses equality only, with no LIKE, so there is nothing to escape.
- **Reserved usernames bypassed with capitals or Unicode.** Not possible. Both sides lower-case before the reserved check. Any non-ASCII character that survives lower-casing fails `[a-z0-9._]`. The Kelvin sign `K` (U+212A) becomes `k` on both sides before the reserved check runs.
- **AUTH-08 password in the saved form.** No regression. `SavedRequestForm` and the `saved` object in `submitRequest` contain no password or privacy field. The form resets `password`, `confirm` and `privacy` when it prefills.

Main problems found:
- A composed address can exceed the 500-character limits that apply after approval. Checkout and member edit then break for that member.
- The client and server disagree on Unicode letters.
- iOS smart apostrophes are rejected.
- The duplicate e-mail check is case-sensitive.
- The DPDP consent is not recorded anywhere.
- The reserved-name check matches exact names only.
- Saved forms from older app versions silently get "Not GST registered" chosen for them.

## Critical Issues

### CR-01: Composed address can be up to about 659 characters, but checkout and member edit allow only 500

**File:** `backend/app/routers/account_requests.py:184-191` (compose_address), `:325-335` (address property); consumers `mobile/app/(app)/checkout.tsx:67`, `backend/app/routers/orders.py:33,41`, `backend/app/routers/admin_members.py:87-90`, `admin/src/pages/members/MemberFormPage.tsx:44,76`

**Issue:** The old request model capped `address` at 500 characters (`Text500`). The new model builds the address from these parts:

| Part | Limit |
|---|---|
| Door number and street (line 1) | 150 |
| Landmark or building (line 2) | 150 |
| Area | 100 |
| City | 100 |
| District | 100 |
| State name | up to 40 ("Dadra and Nagar Haveli and Daman and Diu") |
| PIN code | 6 |
| Separators | about 13 |

There is no overall cap, so the total can reach about 659 characters. The result is stored in `Profile.address`, which is a `Text` column, so the insert succeeds. After approval, two flows fail:

- **Checkout.** `checkout.tsx:67` prefills the delivery address with `me.address` and always sends it. `PlaceOrderIn.delivery_address` has `max_length=500` (`orders.py:41`), so the member's first order fails with a generic 422. The member has no clue why.
- **Member edit.** The admin member form validates `address` with `z.string().max(500)`, and the server `_address_length` enforces 500. The owner cannot save any edit to this member until the address is shortened by hand.

Each field is individually valid, so the request form and server accept the address. Realistic addresses are shorter, but the form explicitly allows this input and the failure blocks the core flow (placing an order).

**Fix:** Cap the composed address on both sides and report it on a field. For example:
```python
ADDRESS_MAX = 500

@model_validator(mode="after")
def _address_fits(self):
    if len(self.address) > ADDRESS_MAX:
        raise PydanticCustomError(
            "value_error",
            "The full address is too long. Shorten the street or landmark line.",
        )
    return self
```
Attach the error to `address_line1` so the app can map it. Mirror the same check in `validate()` in `request-account.tsx`. Another option is to lower the per-part limits so their sum, plus the state name and separators, is at most 500. For example: line 1 120, line 2 80, area, city and district 60 each.

## Warnings

### WR-01: Client and server disagree on what counts as a letter in names and places

**File:** `mobile/src/lib/formChecks.ts:9-31` against `backend/app/routers/account_requests.py:100-113`

**Issue:** The app's `isLetter` accepts Latin A-Z and a-z, U+00C0-U+024F, and the whole range U+0900-U+0DFF. The server uses `str.isalpha()` and also accepts any combining mark (category `M*`). The two sets differ in both directions.

- **The app accepts characters the server rejects.** U+0900-U+0DFF also contains Indic digits and punctuation, which are not letters:
  - Devanagari digits ० to ९ (U+0966-U+096F), Tamil digits, and the same in other scripts
  - Danda । and double danda ॥ (U+0964, U+0965)
  - Tamil number and currency signs (U+0BF0-U+0BFA)
  - unassigned code points

  So "राम ०१" or a business name that is only "१२" passes `hasLetter`/`only` on the phone. The server then returns 422 "Use letters only..." on a field the app had already called valid.
- **The server accepts characters the app rejects.** `isalpha()` is true for every script, and any combining mark is accepted. Examples:
  - Urdu (Arabic script, U+0600 block), a scheduled language of India, so this affects real Indian users
  - Bengali-Assamese and Gurmukhi letters above U+0DFF are fine, but Ol Chiki (U+1C50 block, Santali) is rejected by the app
  - Latin with combining accents in decomposed (NFD) form, such as "Jose" followed by U+0301

  The app blocks these people before they can send, even though the server would accept them.

The task requires the app checks to mirror the server exactly. They do not.

**Fix:** Define one explicit allowed set and use it on both sides. For example, allow these ranges:
- Latin: A-Z, a-z, U+00C0-U+024F except × and ÷
- Indic letters and marks
- optionally Arabic and Ol Chiki

Then:
- In Python, replace `isalpha()`/`category M` with the same range check, or with `unicodedata.category(c) in {"Lu","Ll","Lt","Lo","Mn","Mc"}` restricted to those blocks.
- In TypeScript, use `/\p{L}|\p{Mn}|\p{Mc}/u` restricted to the same blocks (Hermes supports `\p{}` with the `u` flag in recent RN versions).
- Apply NFC normalisation on both sides before checking.
- Add a shared test table of sample strings run by both the pytest and jest suites.

### WR-02: Names typed on an iPhone with smart punctuation are rejected even though the message says apostrophes are allowed

**File:** `mobile/src/lib/formChecks.ts:37,39,49,56`; `backend/app/routers/account_requests.py:85-86`; `mobile/app/(auth)/request-account.tsx:548-568`

**Issue:** iOS turns on Smart Punctuation by default, and the Business name and Contact person fields keep autocorrect on. So typing `D'Souza` or `Ram's Stores` produces the curly apostrophe `’` (U+2019), and `--` becomes an em dash. Neither the app nor the server allows U+2019 or U+2013/U+2014. The user sees "Use letters only. Spaces, dots ( . ), apostrophes and hyphens are fine." after typing what looks like an apostrophe. Most iPhone users cannot work out how to fix this.

**Fix:** Normalise before checking and before sending, on both sides:
- `’ ‘ ʼ` to `'`
- `– — ‐` to `-`

Do it in the app's `set()` or `validate()`, and in a `mode="before"` validator on the server. You could also set `autoCorrect={false}` on the two name fields, but normalising is more robust across keyboards.

### WR-03: The duplicate e-mail warning is case-sensitive, so it misses the same mailbox

**File:** `backend/app/routers/admin_account_requests.py:104-128`; `backend/app/routers/account_requests.py:238-245`

**Issue:** The duplicate lookup compares `Profile.email == value` and `AccountRequest.email == value` exactly. The new validator lower-cases only the domain. Requests stored before c92460b kept the domain exactly as typed. So the warning misses:
- `Ravi@gmail.com` against `ravi@gmail.com`
- `ravi@Gmail.com` stored before this change against `ravi@gmail.com` now

The local part is case-insensitive for every common provider. The purpose of the feature (warn about repeat requests) fails silently for the simplest variation.

**Fix:** Compare case-insensitively:
```python
column = getattr(Profile, field)
cond = func.lower(column) == value.lower() if field == "email" else column == value
```
Do the same for `AccountRequest`. Optionally store e-mails fully lower-cased from now on and backfill.

### WR-04: The DPDP consent ("privacy_accepted") is checked but never recorded, and accepts non-boolean truthy values

**File:** `backend/app/routers/account_requests.py:217,318-323`; `backend/app/services/account_requests.py:191-213`

**Issue:** The commit adds the privacy notice and agree tick for DPDP. Under DPDP Act 2023 s.6(10), the Data Fiduciary must be able to prove that notice was given and consent obtained. `submit_request` stores no consent flag, notice version or timestamp in the request row or in the `account_request.submit` audit details. Once the request is created, nothing shows that the requester agreed, or to which wording.

Separately, `privacy_accepted: bool` is in pydantic lax mode, so it also accepts `"yes"`, `"on"`, `"1"` and `1`. That is a weak definition of an explicit tick.

**Fix:**
- Declare the field as `privacy_accepted: Literal[True]` or `StrictBool`.
- Add a `PRIVACY_NOTICE_VERSION` constant shared with the app, and record it in the submit audit details. For example: `details["privacy_notice"] = PRIVACY_NOTICE_VERSION` and `details["privacy_accepted_at"] = now`. Alternatively, add columns with a migration.

### WR-05: The reserved-username check matches exact names only, so near copies of shop and staff names pass

**File:** `backend/app/routers/account_requests.py:51-77,156`; `mobile/src/lib/formChecks.ts:242-246,265`

**Issue:** The check is `username in RESERVED_USERNAMES`. Its stated purpose is to block "names that would look like the shop itself or its staff". These all pass on both sides:
- `admin1`, `admin_`, `admin.`, `a.dmin`
- `shop.owner`, `support_team`, `official.store`
- `the_admin`, `wholesaleadmin`, `staff01`

There is no bypass through capitals or Unicode (see Summary), but the control is trivially avoided. The owner's manual approval reduces the risk but does not remove it. A look-alike name can be approved by mistake and then appear on orders and in the admin panel.

**Fix:** Strip `.` and `_` and trailing digits before comparing, and refuse any username that contains a reserved token as a whole segment. For example:
```python
core = re.sub(r"[._0-9]+", "", username)
segments = set(re.split(r"[._0-9]+", username))
if core in RESERVED or segments & RESERVED:
    ...
```
Mirror this in `usernameProblem`.

### WR-06: Saved forms from older app versions with no GSTIN silently get "No, not GST registered" chosen

**File:** `mobile/src/api/requests.ts:94,101`; `mobile/app/(auth)/request-account.tsx:353`

**Issue:** In the old form, the GSTIN was optional ("Not provided"). An empty GSTIN meant "not given", not "not registered". `getSavedForm` sets `gst_registered = gstin !== null` when the saved form has no boolean, so the answer becomes `false`. The screen then shows "No, not GST registered" already chosen, although the person never answered.

The screen's own fallback `saved.gstin ? "yes" : ""` shows the intent was to leave the answer unchosen. That fallback can never run, because `getSavedForm` always returns a boolean. This answer decides whether the member is invoiced B2B or B2C, so a silent default here is wrong.

**Fix:** Return `gst_registered: boolean | null` from `getSavedForm`. Use `null` when the stored form has no `gst_registered`, unless a GSTIN is present, in which case use `true`. Map `null` to `""` in the screen so the person must choose.

### WR-07: Impossible-state guard: `len(email) < 5` after `check_email`

**File:** `backend/app/routers/account_requests.py:242-243`; `mobile/src/lib/formChecks.ts:157`

**Category:** necessity

**Issue:** `check_email` requires at least one local character, `@`, and a domain matching `_EMAIL_DOMAIN_RE`, which needs at least `x.yy` (4 characters). Any address that passes is therefore at least 6 characters long (`emailcheck.py:14,55-70`). The new `len(email) < 5` branch can never be true. It suggests a minimum-length rule that does not exist. The app's `email.length < 5` is equally redundant, because its own domain pattern at line 91 implies the same minimum.

**Fix:** Remove both length-below-5 checks. If a minimum is wanted, put it in `check_email` and in the mirrored TypeScript in one place.

## Info

### IN-01: A one-line address from an older saved form is cut at 150 characters and then repeated in the composed address

**File:** `mobile/src/api/requests.ts:103`

**Issue:**
- `text("address").slice(0, 150)` silently cuts an older address of up to 500 characters, possibly mid-word or in the middle of a surrogate pair.
- That old line already contained area, city, state and PIN. After the person fills the new required fields, `compose_address` repeats them. For example: "12 Main Rd, Anna Nagar, Chennai, Tamil Nadu - 600040, Anna Nagar, Chennai, Chennai, Tamil Nadu - 600040".

**Fix:** When seeding from the old `address`, show a note asking the person to check line 1 and remove the area, city and PIN. Alternatively, leave line 1 empty and show the old address as a read-only hint.

### IN-02: possible_duplicates is computed for requests that are already decided, and matches itself after approval

**File:** `backend/app/routers/admin_account_requests.py:92-130,143`

**Issue:** `_out` always runs six queries, including in the approve and reject responses, which run after `db.commit()`. For an approved request, the request's own profile is no longer excluded, because the `status != "approved"` subquery no longer covers it. The API therefore returns "Same mobile number as member <itself>." The admin UI hides the list unless the request is pending, so this is not visible today. Still, the contract is misleading. If a query fails after the commit, the API returns an error for an approve that actually succeeded.

**Fix:** Return `[]` unless `row.status == "pending"`. Also add `Profile.id != row.user_id` to the member query.

### IN-03: Names accept unlimited combining marks on the server, while Indic ZWJ and ZWNJ are refused on both sides

**File:** `backend/app/routers/account_requests.py:104-113`; `mobile/src/lib/formChecks.ts:9-17`

**Issue:**
- `_only` accepts any `M*` character anywhere and in any quantity. For example, "A" followed by 149 U+0336 characters, or enclosing marks (`Me`) such as U+20DD. These "Zalgo" names reach the admin panel and later GST invoices.
- The two zero-width joiners U+200C and U+200D (category `Cf`) are refused by both sides. Some Indic keyboards (Marathi eyelash ra, some Malayalam and Kannada input) insert them in normal names.

**Fix:**
- Allow marks only after a base letter, and limit consecutive marks (for example, at most 3).
- Allow U+200C and U+200D between Indic letters.
- Mirror both rules in the app.

### IN-04: Server and app messages differ for the same rule

**File:** `backend/app/services/accounts.py:72` against `formChecks.ts:66-68`; `account_requests.py:139,271,280` against `formChecks.ts:201,229`; `gst_states.py:51` against `gstStates.ts:62`

**Issue:** Some messages differ although the rule is the same:
- **Mobile number.** For a wrong length or non-digits, the server says "Enter a 10-digit mobile number." The app says "A mobile number has exactly 10 digits. You typed n." or "digits only".
- **Field too long.** The server names the field ("The city or town can have at most 100…", "Address line 1 can have…"). The app says "This line can have at most …".
- **GSTIN with Unicode digits.** Python `\d` matches Unicode digits but JavaScript `\d` does not. So a GSTIN whose state code is in Devanagari or full-width digits gets "is not a state code" from the server but "not in the GSTIN format" from the app.

The outcomes match, but the commit promises the same wording on both sides.

**Fix:**
- In the request validators, catch the phone error from `normalise_phone` and raise the app's wording.
- Unify the "at most" texts on both sides.
- Compile `GSTIN_RE` with `re.ASCII`.

### IN-05: Older app builds can no longer send a request

**File:** `backend/app/routers/account_requests.py:200-219`

**Issue:** `extra="forbid"` together with the removed `address` field and the new required fields (`gst_registered`, `address_line1`, `area`, `city`, `district`, `pincode`, `privacy_accepted`) means any installed build from before c92460b gets a 422. That 422 lists fields the old screen cannot show, so the old app only displays "Check this field." or "Some details were not accepted". This is acceptable while the app is unreleased. Note it before any build reaches retailers.

**Fix:** None needed before release. After release, version the endpoint or accept the legacy `address` for one release.

### IN-06: Usernames may end with a dot or contain ".." or "__"

**File:** `backend/app/routers/account_requests.py:147`; `mobile/src/lib/formChecks.ts:262`

**Issue:** The rule was rewritten in this commit ("start with a letter, then letters, numbers, dot or underscore"), but it still allows:
- `ravi.`, `ravi..shop` and `ravi__` (confusing look-alikes of each other)
- a local part like `ravi.@members.invalid` from `member_email()`

That local part is an invalid RFC 5322 dot-atom, so the auth service may refuse it and the requester gets the 502 "Account service unavailable".

**Fix:** Use `^[a-z](?:[a-z0-9]|[._](?=[a-z0-9])){3,29}$` (no trailing separator and no doubled separators) on both sides.

---

_Reviewed: 2026-12-11_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Disposition (2026-12-11)

| ID | Outcome |
|----|---------|
| CR-01 | fixed: line 1 ≤ 120, line 2 ≤ 100, area/city/district ≤ 50 on both sides; longest address < 450 |
| WR-01 | fixed: one letter rule (`_is_letter` / `isLetter`), Indian digits and danda excluded on both sides |
| WR-02 | fixed: curly quotes and long dashes read as ' and - on both sides (server stores the plain form) |
| WR-03 | fixed: duplicate e-mail match ignores capitals |
| WR-04 | partly: `privacy_accepted` is now StrictBool. Storing the consent time/version needs a new migration: deferred to Phase 4 (members/audit work) |
| WR-05 | fixed: admin, support, official, helpdesk refused anywhere in a username |
| WR-06 | fixed: an old saved form without the GST answer leaves it unchosen |
| WR-07 | fixed: dead length check removed on both sides |
| IN-01 | fixed: old one-line address cut at 120 |
| IN-02 | fixed: duplicates only for pending requests |
| IN-03 | fixed: combining marks only inside Indian scripts; ZWJ/ZWNJ allowed |
| IN-04 | fixed: server mobile-number messages now match the app |
| IN-05 | accepted: app not released yet |
| IN-06 | fixed: no trailing or doubled dot/underscore |
