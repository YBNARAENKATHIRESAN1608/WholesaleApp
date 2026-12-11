---
phase: 04-payments-gst-invoices-promotions-dashboard
reviewed: 2026-12-11T00:00:00Z
depth: standard
files_reviewed: 104
files_reviewed_list:
  - admin/src/auth/AuthProvider.test.tsx
  - admin/src/auth/AuthProvider.tsx
  - admin/src/auth/ChangePasswordPage.test.tsx
  - admin/src/auth/ChangePasswordPage.tsx
  - admin/src/auth/LoginPage.test.tsx
  - admin/src/auth/LoginPage.tsx
  - admin/src/components/AppShell.test.tsx
  - admin/src/components/AppShell.tsx
  - admin/src/components/ConfirmDialog.tsx
  - admin/src/components/Icon.tsx
  - admin/src/components/ImageUpload.test.tsx
  - admin/src/components/ImageUpload.tsx
  - admin/src/components/Switch.tsx
  - admin/src/lib/api.ts
  - admin/src/lib/auditLabels.test.ts
  - admin/src/lib/auditLabels.ts
  - admin/src/pages/audit-log/AuditDetail.tsx
  - admin/src/pages/audit-log/AuditLogPage.test.tsx
  - admin/src/pages/audit-log/AuditLogPage.tsx
  - admin/src/pages/audit-log/api.ts
  - admin/src/pages/audit-log/audit-log.css
  - admin/src/pages/dashboard/DashboardPage.test.tsx
  - admin/src/pages/dashboard/DashboardPage.tsx
  - admin/src/pages/dashboard/StatCard.tsx
  - admin/src/pages/dashboard/api.ts
  - admin/src/pages/dashboard/dashboard.css
  - admin/src/pages/import-export/ImportExportPage.test.tsx
  - admin/src/pages/import-export/api.ts
  - admin/src/pages/members/MemberFormPage.test.tsx
  - admin/src/pages/members/MemberFormPage.tsx
  - admin/src/pages/members/MembersListPage.test.tsx
  - admin/src/pages/members/MembersListPage.tsx
  - admin/src/pages/members/PaymentOptionsCard.tsx
  - admin/src/pages/members/api.ts
  - admin/src/pages/members/payment-options.css
  - admin/src/pages/orders/InvoiceCard.test.tsx
  - admin/src/pages/orders/InvoiceCard.tsx
  - admin/src/pages/orders/MarkPaymentDialog.test.tsx
  - admin/src/pages/orders/MarkPaymentDialog.tsx
  - admin/src/pages/orders/OrderDetailPage.test.tsx
  - admin/src/pages/orders/OrderDetailPage.tsx
  - admin/src/pages/orders/OrdersListPage.test.tsx
  - admin/src/pages/orders/OrdersListPage.tsx
  - admin/src/pages/orders/PaymentBadge.test.tsx
  - admin/src/pages/orders/PaymentBadge.tsx
  - admin/src/pages/orders/PaymentCard.tsx
  - admin/src/pages/orders/api.ts
  - admin/src/pages/orders/orders-payments.css
  - admin/src/pages/products/ProductsListPage.test.tsx
  - admin/src/pages/promotions/BannerFormPage.test.tsx
  - admin/src/pages/promotions/BannerFormPage.tsx
  - admin/src/pages/promotions/BannerImage.tsx
  - admin/src/pages/promotions/BannerPreview.tsx
  - admin/src/pages/promotions/BannersTab.test.tsx
  - admin/src/pages/promotions/BannersTab.tsx
  - admin/src/pages/promotions/EntityPicker.tsx
  - admin/src/pages/promotions/FeaturedDialog.test.tsx
  - admin/src/pages/promotions/FeaturedDialog.tsx
  - admin/src/pages/promotions/FeaturedTab.test.tsx
  - admin/src/pages/promotions/FeaturedTab.tsx
  - admin/src/pages/promotions/PromotionStatusBadge.tsx
  - admin/src/pages/promotions/PromotionsPage.tsx
  - admin/src/pages/promotions/SegmentedTabs.tsx
  - admin/src/pages/promotions/api.ts
  - admin/src/pages/promotions/promotions.css
  - admin/src/pages/requests/RequestDetailPage.test.tsx
  - admin/src/pages/requests/RequestDetailPage.tsx
  - admin/src/pages/requests/api.ts
  - admin/src/router.tsx
  - admin/src/test/orderFixtures.ts
  - admin/src/test/promotionFixtures.ts
  - admin/src/test/requestFixtures.ts
  - mobile/README.md
  - mobile/app/(app)/(tabs)/index.tsx
  - mobile/app/(app)/(tabs)/orders.tsx
  - mobile/app/(app)/checkout.tsx
  - mobile/app/(app)/confirmation/[orderId].tsx
  - mobile/app/(app)/order/[id].tsx
  - mobile/app/(app)/payment-result.tsx
  - mobile/app/(app)/payment/[orderId].tsx
  - mobile/app/(auth)/request-account.tsx
  - mobile/app/change-password.tsx
  - mobile/package-lock.json
  - mobile/scripts/check-approved.mjs
  - mobile/src/api/catalogue.ts
  - mobile/src/api/me.ts
  - mobile/src/api/orders.ts
  - mobile/src/api/requests.ts
  - mobile/src/auth/AuthProvider.tsx
  - mobile/src/auth/requests.test.tsx
  - mobile/src/auth/screens.test.tsx
  - mobile/src/auth/session.test.tsx
  - mobile/src/components/catalogue.test.tsx
  - mobile/src/components/catalogue.tsx
  - mobile/src/components/checkout.test.tsx
  - mobile/src/components/orders.test.tsx
  - mobile/src/components/payment.test.tsx
  - mobile/src/components/payment.tsx
  - mobile/src/components/status.tsx
  - mobile/src/components/ui.tsx
  - mobile/src/lib/api.ts
  - mobile/src/lib/format.ts
  - mobile/src/lib/invoice.ts
  - mobile/src/lib/payment.ts
findings:
  critical: 0
  warning: 5
  info: 8
  total: 13
  necessity: 0
status: issues_found
---

# Phase 4: Code Review Report (admin + mobile frontend)

**Reviewed:** 2026-12-11
**Depth:** standard
**Files Reviewed:** 104 (test files were read for reliability only; no skipped or `.only` tests, no `console.*` left in source)
**Status:** issues_found

## Summary

I reviewed the admin (React/Vite) and mobile (Expo) code for Phase 4, plus the auth changes in commit 08d11c8.

The security-critical design holds up.

- **Payment trust.** The mobile client never treats a client-side result as payment. The deep link's `result` is checked against a three-word allow-list, the order id is checked as a UUID, and the Payment screen re-reads the order from the server. Only a server `payment_state === "paid"` leads to Confirmation.
- **Tokens.** No login token is placed in a URL or logged. The checkout URL carries only the server's one-time path.
- **XSS.** Admin-rendered text (failure reasons, notes, payment ids, banner titles, audit details) is always rendered as React text. I found no `dangerouslySetInnerHTML`, `innerHTML` or `window.open`. The `tel:` link has a fixed scheme.
- **Authorisation.** The admin panel keeps no transition table and sends `expected_payment_state` and `expected_updated_at` for optimistic concurrency. The member credit switch is server-checked (403 `credit_not_allowed`).
- **Auth changes.** The 08d11c8 listener logic has no loop. The re-entrancy guards (`passwordRecheck`, `accessRecheck`, `statusRef`) cover the 403 raised by the check's own request.
- **Copy.** Copy matches the UI-SPEC for the surfaces I compared: Payment screen states, Order detail payment notices, Dashboard notices, mark paid and refunded dialogs, toasts and invoice errors.

I found no critical (BLOCKER) issues. The warnings below are wrong or misleading member-facing behaviour and state/race gaps. The most important is that a member whose money was taken can be told "the payment time ran out".

## Warnings

### WR-01: Payment screen says "payment time ran out" to a member who has paid

**File:** `mobile/app/(app)/payment/[orderId].tsx:44-49` (also `:132-135`, `:281-295`)
**Issue:** `viewFor()` returns `"ended"` for every `status === "cancelled"` order, before it looks at `payment_state`. The "ended" view always shows the UI-SPEC "time ran out" copy: "The payment time ran out, so the items went back on the shelf" with a "Reorder items" button. That copy is correct only for `cancel_reason === "expired"` with nothing paid.

The same branch is hit in these cases:
- a late payment (money received after the sweep cancelled the order, `needs_review`);
- a member or admin cancel of an order that was already paid;
- a refunded order.

The code comment at `:46` even acknowledges "also a payment that arrived after the order expired". In those cases the member has been charged, yet the screen suggests nothing was taken and nudges a reorder. UI-SPEC A5 has specific copy for this ("This order was cancelled after you paid. The shop will return your money..."). Order detail (`order/[id].tsx:133-139`) implements it, but the Payment screen does not.

**Fix:** Split the cancelled case in `viewFor`. When `order.needs_review` or `payment_state` is `paid` or `refunded`, show a "cancelled after you paid" `PaymentResultView` using the A5 wording, with secondary "Go to my orders". Alternatively, `router.replace` to `/order/${id}` for that case, so the existing `paymentNotice` copy is used.
```tsx
if (order.status === "cancelled") {
  return order.needs_review || order.payment_state === "paid" || order.payment_state === "refunded"
    ? "paidThenCancelled"
    : "ended";
}
```

### WR-02: My orders list stays on "Payment pending" after a payment is confirmed

**File:** `mobile/app/(app)/payment/[orderId].tsx:116-134` (and `mobile/src/api/orders.ts:152-160`)
**Issue:** The Payment screen refreshes only `orderKey(id)` (`["orders", id]`) through `refetch()`. When the server answers `paid` or `cancelled`, nothing invalidates `ordersListKey` (`["orders","list"]`), and `useOrder` has no `onSuccess` invalidation either.

The orders list was last invalidated at place time, when it said "Payment pending". `QueryClient` has default options (`staleTime: 0`), but the Orders tab is a mounted tab. It does not remount, and `focusManager` fires only when the app state changes. The in-app browser returning does not reliably trigger it.

The member can therefore pay, land on Confirmation, tap "My orders" and still see "Payment pending". That is exactly the state the screen tells them never to pay again from. The same applies to the expiry-cancel seen at `:132`.

**Fix:** Invalidate the list when the screen observes a terminal state.
```tsx
const queryClient = useQueryClient();
// in readOrder, in the paid/cancelled branch, and in the redirect effect:
void queryClient.invalidateQueries({ queryKey: ordersListKey });
```
Alternatively make `useOrder` invalidate `ordersListKey` when its data's `payment_state` or `status` differs from the cached one.

### WR-03: Closing the payment browser early shows "not completed" and re-offers Pay, which risks a double payment

**File:** `mobile/src/lib/payment.ts:52-55`, `mobile/app/(app)/payment/[orderId].tsx:102-111`
**Issue:** When the browser session ends as `cancel` or `dismiss`, `openCheckout` returns `result: null`. `browserEnded` then uses `poll = false` ("single look"). The screen reads the order once, and if it is still `pending` it shows "Payment was not completed. Your order is still waiting." and leaves the "Pay ₹… now" button active.

This follows the written UI-SPEC "Dismissed" row, but it is the common real-world path for UPI. On Android, `openAuthSessionAsync` resolves as `cancel` when the member switches to a UPI app, pays, and returns to the app. The Razorpay webhook usually has not landed within the single read, so the member is told the payment did not complete while money is leaving their account, and is invited to pay again. UI-24 says "Do not pay twice" must appear whenever the result is unknown, and it is missing in this path.

**Fix:** At minimum, add the "Do not pay twice" line to the Ready state's callout and the toast after a `cancel`/`dismiss` that did not return a deep-link verdict. Better, treat `cancel`/`dismiss` as a short poll (for example 3 reads over about 9 s) before re-enabling Pay. Confirm with the server side that a second payment session is refused while a payment on the order is in flight.

### WR-04: Admin first-login password change reports success and navigates home even when the session check fails

**File:** `admin/src/auth/ChangePasswordPage.tsx:121-123`, `admin/src/auth/AuthProvider.tsx:304-307`
**Issue:** After a successful `POST /me/password`, the page does `await recheck(); toast.success("Password changed. You are all set."); navigate("/")` regardless of the recheck result. In admin `recheck()` returns `void`, unlike the mobile fix in the same commit 08d11c8, where `recheck()` returns a boolean and navigation happens only on `true`.

If the recheck ends signed out (401, network error or a 403 that signs the account out), the user gets the "all set" toast and is bounced to `/login`. If the server still reports `password_change_required`, `RequireAdmin` sends them straight back to `/change-password`, with the success toast and a cleared form.

**Fix:** Make `recheck` return whether the outcome is `admin`, as in mobile, and gate both the toast and the navigation on it.
```tsx
const recheck = useCallback(async () => {
  const outcome = await checkAdminSession();
  applyOutcome(outcome);
  return outcome.result === "admin";
}, [applyOutcome]);
// page:
if (await recheck()) { toast.success(COPY.success); navigate("/", { replace: true }); }
```

### WR-05: A failed banner picture upload leaves a live banner with no picture

**File:** `admin/src/pages/promotions/BannerFormPage.tsx:313-338`
**Issue:** On create, the banner is POSTed first with `is_active` defaulting to `true`, and the picture is uploaded afterwards. If the upload fails (415/413/network), `target.current` is set and the page stays open, but the banner is already live on every member's Home screen as a peach fallback card with text and no picture.

The form blocks submit without a picture, but the owner can still close the tab or use "Back to promotions". The unsaved-changes guard fires because `file !== null`. If they confirm, the imageless banner stays live and nothing on the Banners list flags it.

**Fix:** For a new banner, create it with `is_active: false` and set `is_active` to the chosen value in the same PATCH that follows a successful upload. Or, on upload failure, update the banner to `is_active: false` and say so in the error message.

## Info

### IN-01: Admin Invoice card keeps the "business details" message after the owner fixes Settings

**File:** `admin/src/pages/orders/InvoiceCard.tsx:30,54`
**Issue:** `detailsMissing` is set once on a 409 `business_details_missing` and is never cleared. The card shows the Settings callout when `!invoice.printable || detailsMissing`. If the owner completes Settings in another tab (or after "Open Settings" and Back) and the order refetches as `printable: true`, the stuck flag still hides the Download button until the page is remounted.
**Fix:** Reset the flag when the order data says it is printable, or derive it from `invoice.printable` only and keep the 409 as a one-off toast. For example, `useEffect(() => { if (invoice?.printable) setDetailsMissing(false); }, [invoice?.printable])`.

### IN-02: Mark paid / refunded dialog loses its error if the browser closes it mid-save

**File:** `admin/src/pages/orders/MarkPaymentDialog.tsx:112-114`
**Issue:** `onClose` ignores a browser-initiated close while `pending`. The shared `ConfirmDialog` handles that case by calling `showModal()` again (`ConfirmDialog.tsx:79-84`), but this dialog does not.

The dialog's own comment says "a second Esc can skip the cancel event". In that case the dialog silently closes while `open` is still `true`. A failed save then puts its error text into a dialog the admin cannot see, and the unchanged "Mark refunded" button looks like nothing happened.
**Fix:** Mirror `ConfirmDialog`: `onClose={() => { if (!open) return; if (pending) dialogRef.current?.showModal(); else onClose(); }}`.

### IN-03: Downloaded invoice PDF stays in the app cache after sharing and after sign-out

**File:** `mobile/src/lib/invoice.ts:29-36`, `mobile/src/auth/AuthProvider.tsx:147-182`
**Issue:** The invoice (GSTIN, addresses, amounts) is written to `Paths.cache` as `Invoice-<no>.pdf` and never deleted. `endSession` clears the query cache and the two image caches but not these files. The file header says "nothing is written outside the cache and nothing is logged", but cached files outlive the session on a shared phone.
**Fix:** Delete the file after `shareAsync` resolves (`try { file.delete(); } catch {}`), or sweep `Invoice-*.pdf` in a session-end hook.

### IN-04: Dead `!res.ok` branch in `downloadAndShareInvoice`

**File:** `mobile/src/lib/invoice.ts:26`
**Issue:** `apiFetch` already throws an `ApiError` (with the server's real `code`) for every non-OK response (`mobile/src/lib/api.ts:139-146`), so `if (!res.ok) throw new ApiError(res.status, \`http_${res.status}\`, ...)` cannot run. The doc comment about `409 business_details_missing` is nonetheless satisfied only because the earlier throw carries the code.
**Fix:** Remove the line.

### IN-05: `mobile/README.md` status line is stale and overstates

**File:** `mobile/README.md:185`
**Issue:** "Last checked: 2026-12-10, all checks passed" predates the Phase 4 packages (`expo-web-browser`, `expo-file-system`, `expo-sharing`) and the later test and audit changes. A reader can take it as the current result.
**Fix:** Update the date, or remove the line and rely on the Checks section.

### IN-06: Unvalidated `path` is appended to the API base URL for the in-app browser

**File:** `mobile/src/lib/payment.ts:51`
**Issue:** `openAuthSessionAsync(\`${apiBaseUrl()}${path}\`)` trusts the server's `path`. It comes from our own API, so this is not exploitable today. As defence in depth, a `path` like `@host/x` or `.evil.com` would change the destination host, and the page it opens is the one that handles card entry.
**Fix:** Require `/^\/pay\/[A-Za-z0-9_-]+$/` (or at least `startsWith("/")` and no `@`, `\` or `//`) before opening; otherwise treat it as `couldNotOpen`.

### IN-07: Home shows an error for the whole screen when only the fallback products request fails

**File:** `mobile/app/(app)/(tabs)/index.tsx:96-97`
**Issue:** `failed = home.isError || products.isError`. `/products?page_size=8` is used only as the fallback grid when nothing is featured, but a failure of that request hides the banners, product of the day, categories and featured products that loaded fine. It is also fetched on every Home visit even when featured items fill the grid.
**Fix:** Treat a products failure as an error only when `featured.length === 0`, and enable that query only when `home.data?.featured.length === 0`.

### IN-08: Duplicate `MeOut` types and a stray build artifact

**File:** `mobile/src/api/me.ts:9-17`, `mobile/src/auth/AuthProvider.tsx:27-39`; `admin/tsconfig.tsbuildinfo` (untracked)
**Issue:** Two different `MeOut` interfaces describe the same `GET /me` response, and they can drift (the AuthProvider one has more fields). `admin/tsconfig.tsbuildinfo` shows up as untracked and is not ignored, so it can be committed by accident.
**Fix:** Export one `MeOut` from `AuthProvider` (or a shared types module) and import it in `me.ts`. Add `*.tsbuildinfo` to `.gitignore`.

---

_Reviewed: 2026-12-11_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
