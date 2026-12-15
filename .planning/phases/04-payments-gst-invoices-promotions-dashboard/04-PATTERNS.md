# Phase 4: Payments, GST Invoices, Promotions & Dashboard - Pattern Map

**Mapped:** 2026-12-11
**Files analyzed:** 52 (new or modified)
**Analogs found:** 49 / 52 (3 partial or none, see "No Analog Found")
**Inputs:** 04-CONTEXT.md, 04-UI-SPEC.md (no RESEARCH.md). All analog paths verified git-tracked (`git ls-files` over backend/app, backend/tests, backend/alembic, admin/src, mobile/app, mobile/src).

## Schema gaps the planner must resolve first (found while reading models)

The UI-SPEC "API Dependencies" table assumes fields that do NOT exist yet. Migration 0005 (forward-only; copy style of `backend/alembic/versions/0004_orders_requests_counters.py`) must add them, or the plan must derive them:

| Assumed by UI-SPEC | Exists today? | Where it is today |
|---|---|---|
| `orders.payment_due_at`, `paid_at`, `refunded_at`, `cancel_reason` | NO | `backend/app/models/commerce.py` `Order` (lines 56-110) has only `placed_at`, `cancelled_at`, timeline columns. `payment_due_at` can be derived as `placed_at + payment_timeout_minutes` (no column) but `paid_at`, `refunded_at`, `cancel_reason` ("expired") need columns or must come from `payments`/`audit_log`. |
| Payment failure text, attempts, admin note | NO | `Payment` (commerce.py 142-163) has `raw_event` JSONB only. Add `failure_reason`, `note`, `paid_at`, `refunded_at` or read from `raw_event`. |
| Invoice snapshot (seller, buyer, lines, words) | NO | `Invoice` (commerce.py 166-192) has totals and `pdf_path` only. Add `snapshot JSONB` column in 0005. |
| `stock_movements.reason = 'order_expired'` | NO | CHECK `ck_stock_movements_reason` (commerce.py 202-205) lacks it. 0005 must drop and recreate that constraint (D-08 needs `order_expired`). |
| `account_requests.privacy_accepted_at`, `privacy_notice_version` | NO | D-20, same 0005 migration. |
| `payment_method='credit'` handling | Column + CHECK exist | `ck_orders_payment_method` already allows `credit`. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` settings | NO | `backend/app/core/config.py` line ~125 has only `RAZORPAY_WEBHOOK_SECRET: SecretStr | None = None`. Add siblings. |

New table lock-down: copy `_lock_down()` from `0004_...py` lines 34-52 if any new table is created (none strictly needed; tables exist from 0001).

## File Classification

### Backend

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `backend/alembic/versions/0005_payments_invoices_promotions.py` (new) | migration | batch | `backend/alembic/versions/0004_orders_requests_counters.py` | exact |
| `backend/app/core/config.py` (mod: RAZORPAY_KEY_ID/SECRET, invoice/private dir) | config | n/a | same file line 125 (`RAZORPAY_WEBHOOK_SECRET`) | exact |
| `backend/app/models/commerce.py`, `models/profile.py` (mod: new columns) | model | CRUD | same files | exact |
| `backend/app/services/razorpay.py` (new: adapter Protocol + httpx impl + fake) | service | request-response (outbound HTTP) | `backend/app/services/auth_admin.py` (Protocol + Supabase httpx impl + Local fake + `build_*`) and `services/notifications.py` `build_notifier` | role-match |
| `backend/app/services/payments.py` (new: create session, mark_paid, mark_failed, mark_refunded, late payment) | service | CRUD, transactional, event-driven | `backend/app/services/orders.py` (`_cancel_order`, lock timeout wrapper) | role-match |
| `backend/app/services/order_expiry.py` (new: sweep) | service | batch | `services/orders.py` `_cancel_order` (stock restore loop, lines 372-423) | role-match |
| `backend/app/services/invoices.py` (new: snapshot, numbering, tax split) | service | transform + CRUD | `services/numbering.py` + `services/money.py` + `orders._place_order` step 3 | role-match |
| `backend/app/services/invoice_pdf.py` (new, ReportLab) | utility | transform / file-I/O | `services/orders_csv.py` (render from rows to bytes) and `services/images.py` `store_images` (atomic file write) | partial |
| `backend/app/services/amount_words.py` (new, or inside money.py) | utility | transform | `services/money.py` | role-match |
| `backend/app/services/promotions.py` (new) | service | CRUD | `services/catalogue.py` (member_visible_products) + `services/images.py` | role-match |
| `backend/app/services/dashboard.py` (new) and `services/audit_log.py` (list/filter) | service | CRUD (read) | `services/orders.py` `list_orders_admin`, `counters` | role-match |
| `backend/app/routers/payments.py` (new: payment-session, checkout page, confirm) | controller | request-response | `backend/app/routers/orders.py` (member router) + `routers/webhooks.py` | role-match |
| `backend/app/routers/webhooks.py` (mod: handle events) | controller | event-driven | same file | exact |
| `backend/app/routers/orders.py`, `admin_orders.py` (mod: payment fields, filters, invoice routes, mark-paid/refunded) | controller | request-response | same files | exact |
| `backend/app/routers/admin_promotions.py` (new) | controller | CRUD | `routers/admin_settings.py` (Pydantic + audit) and `routers/admin_images.py` (raw-body upload) | role-match |
| `backend/app/routers/admin_dashboard.py`, `admin_audit_log.py` (new) | controller | request-response (read) | `routers/admin_orders.py` (`/counters`, list with `Page[...]`) | exact |
| `backend/app/routers/admin_members.py` + `services/accounts.py` (mod: `credit_allowed`) | controller/service | CRUD | `admin_members.update_member` -> `accounts.update_account` | exact |
| `backend/app/routers/home.py` (mod: fill banners, POTD, featured) | controller | request-response | same file | exact |
| `backend/app/routers/account_requests.py`, `admin_account_requests.py` (mod: consent) | controller | CRUD | same files | exact |
| `backend/app/main.py` (mod: lifespan sweep, mount routers, razorpay adapter on `app.state`) | config | n/a | same file (`app.state.notifier`, `admin_only.include_router`) | exact |
| `backend/app/assets/fonts/*.ttf` (new) | asset | n/a | none | none |

### Backend tests

| File | Role | Analog |
|---|---|---|
| `backend/tests/fakes.py` (mod: `FakeRazorpay`) | test helper | `RecordingNotifier` / `SpyAuthAdmin` in same file |
| `backend/tests/conftest.py` (mod: razorpay fixture, `make_app(razorpay=...)`) | test config | same file `make_app` |
| `backend/tests/test_payments.py`, `test_webhooks_razorpay.py`, `test_order_expiry.py`, `test_invoices.py`, `test_invoice_pdf.py`, `test_promotions.py`, `test_home.py` (mod), `test_admin_dashboard.py`, `test_audit_log.py`, `test_audit_sweep.py` | test | `backend/tests/test_admin_orders.py` (db_client, make_order), `test_orders_race.py` (concurrency), `test_deny_by_default.py` (walkers), `test_home.py` |
| `backend/tests/test_deny_by_default.py` (mod: PUBLIC set stays 4; add new routes to expectations) | test | same file |
| `backend/tests/test_migrations.py` / `test_schema.py` (mod) | test | same files |

### Admin panel

| File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `admin/src/pages/dashboard/DashboardPage.tsx`, `api.ts`, `StatCard.tsx` | component/page | request-response, polling | `pages/orders/OrdersListPage.tsx` + `lib/counters.ts` (30 s refetch) | role-match |
| `admin/src/pages/promotions/PromotionsPage.tsx`, `BannersTab.tsx`, `FeaturedTab.tsx`, `FeaturedDialog.tsx`, `BannerFormPage.tsx`, `api.ts`, `BannerPreview.tsx`, `EntityPicker.tsx`, `SegmentedTabs.tsx`, `PromotionStatusBadge.tsx` | page/component | CRUD | `pages/categories/CategoriesPage.tsx` + `CategoryDialog.tsx` (dialog CRUD), `pages/products/ProductFormPage.tsx` + `PhotosCard.tsx` (form + `ImageUpload`) | role-match |
| `admin/src/pages/audit-log/AuditLogPage.tsx`, `AuditDetail.tsx`, `api.ts`; `admin/src/lib/auditLabels.ts` (+ test) | page | request-response | `pages/orders/OrdersListPage.tsx` (URL-state filters, DataTable, FilterBar) | exact |
| `admin/src/pages/orders/api.ts`, `OrdersListPage.tsx`, `OrderDetailPage.tsx`, new `PaymentCard.tsx`, `InvoiceCard.tsx`, `PaymentBadge.tsx` | page/component | CRUD | same files, `OrderStatus.tsx` (badge), `members/AccountAccessCard.tsx` (confirm + busy + toast) | exact |
| `admin/src/pages/members/MembersListPage.tsx`, `MemberFormPage.tsx`, new `PaymentOptionsCard.tsx` | component | CRUD | `members/AccountAccessCard.tsx` | exact |
| `admin/src/pages/requests/RequestDetailPage.tsx` (mod: consent row) | page | read | same file | exact |
| `admin/src/components/AppShell.tsx` (mod `NAV_ITEMS`), `Icon.tsx` (7 icons), `ImageUpload.tsx` (`maxFiles`), `router.tsx` (routes, index redirect), `auth/*` (login redirect target `/`) | shared | n/a | same files | exact |

### Mobile app

| File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `mobile/app/(app)/payment/[orderId].tsx` (rewrite) | screen | request-response + polling | same file (layout, BackHandler) | exact |
| `mobile/app/(app)/checkout.tsx`, `confirmation/[orderId].tsx`, `order/[id].tsx`, `(tabs)/orders.tsx`, `(tabs)/index.tsx` (mod) | screen | CRUD | same files | exact |
| `mobile/src/api/orders.ts` (mod: new fields, `usePaymentSession`, invoice download) | api hook | request-response | same file (`usePlaceOrder`, `useCancelOrder`) | exact |
| `mobile/src/api/catalogue.ts` (mod: `useHome` shape, already has fields) | api hook | read | same file lines 63-92 | exact |
| `mobile/src/components/status.tsx` (mod: credit chip, refunded icon) | component | n/a | same file | exact |
| `mobile/src/components/catalogue.tsx` (`BannerSlot` line 673 replace; add `ProductOfTheDay`, `DiscountTag`) | component | n/a | same file (`ProductCard`, `BannerSlot` stub) | exact |
| `mobile/src/components/checkout.tsx` or new `payment.tsx` (`PaymentOptionRow`, `PaymentResultView`, `InvoiceButton`) | component | n/a | `mobile/src/components/checkout.test.tsx` neighbours, `ui.tsx` (`Callout`, `Button`) | role-match |
| `mobile/app.json` (scheme already `wholesale`), `mobile/package.json` (in-app browser, file/share packages) | config | n/a | n/a, see 04-APPROVALS.md | n/a |

## Pattern Assignments

### Backend: error type and response style (applies everywhere)

Raise `ApiError(status, message, code, extra=...)` from `app.core.errors`. Codes are stable snake_case (`not_found`, `cart_invalid`, `busy_try_again`, `invalid_signature`). Member isolation returns plain 404.

---

### `backend/app/services/razorpay.py` (service, outbound request-response)

**Analog:** `backend/app/services/auth_admin.py` (Protocol at line 52, `LocalAuthAdmin` fake line 94, `build_auth_admin(settings, client)` line 456). Also `services/notifications.py` `build_notifier` (lines 289-302) which takes an `httpx.Client`.

**Pattern:** define `class RazorpayGateway(Protocol)` with `create_order(amount_paise, receipt, notes) -> dict`, plus `verify_checkout_signature(order_id, payment_id, signature) -> bool` and `verify_webhook(body, signature)` (or keep webhook verify in the router). Real impl uses `httpx.Client(timeout=...)` with HTTP basic auth (key id/secret from `SecretStr.get_secret_value()`), errors carry only method, path template and status (auth_admin.py module docstring lines 7-9). `build_razorpay(settings, client=None)` returns `None`/"unconfigured" gateway when keys are absent, which drives `payments_not_configured` (503, D-04). Store on `app.state.razorpay` in `create_app` the same way as `app.state.notifier` (`main.py` lines 94-96), accept an override param in `create_app(..., razorpay=None)` (main.py lines 64-70).

**Constant-time compare (copy from `routers/webhooks.py` lines 53-61):**
```python
secret_value = secret.get_secret_value() if secret is not None else ""
if not secret_value or not signature or not signature.isascii():
    raise ApiError(401, "Invalid signature", "invalid_signature")  # fail closed
expected = hmac.new(secret_value.encode("utf-8"), body, hashlib.sha256).hexdigest()
if not hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii")):
    raise ApiError(401, "Invalid signature", "invalid_signature")
```
Checkout signature is HMAC-SHA256 of `f"{order_id}|{payment_id}"` with the key secret, same ASCII-guard + `compare_digest` on bytes (WR-04 lesson in that comment).

---

### `backend/app/services/payments.py` and `order_expiry.py` (service, transactional)

**Analog:** `backend/app/services/orders.py`.

**Lock-timeout wrapper (lines 38-52, 359-369):** public function wraps `_impl` and converts lock timeouts to `_busy()`:
```python
def cancel_order(db, actor_id, order_id, *, member_id):
    try:
        return _cancel_order(db, actor_id, order_id, member_id=member_id)
    except OperationalError as exc:
        if not _is_lock_timeout(exc):
            raise
        db.rollback()
        raise _busy() from None
```
**Row lock, populate_existing (lines 376-387):**
```python
_set_lock_timeout(db)
stmt = select(Order).where(Order.id == order_id).with_for_update().execution_options(populate_existing=True)
order = db.execute(stmt).scalar_one_or_none()
if order is None:
    raise ApiError(404, "Not found", "not_found")
```
`mark_paid` (D-03): lock order, check amount (`Decimal`, paise equality) and currency, upsert `Payment` keyed by unique `razorpay_payment_id` (idempotent: second call is a no-op), set `order.payment_status="paid"`, `paid_at`, call `invoices.issue_for_order(db, order)` in the SAME transaction, `audit.record(...)`, one `db.commit()`. Late payment (D-09): order is `cancelled`, record payment paid, leave order/stock untouched, audit `payment.late`.

**Stock restore for expiry (lines 390-409):** reuse the loop (aggregate per product, `_lock_products(db, sorted(returned))`, add `StockMovement(reason="order_expired", ...)`). Sweep uses `select(Order).where(status=="placed", payment_method=="online", payment_status!="paid", placed_at < cutoff).with_for_update(skip_locked=True).limit(batch)`. Actor for audit is `None` (system; `audit.record` accepts `actor_id: UUID | None`, audit.py line 43). Needs the new `order_expired` reason in the CHECK (migration).

**Audit (lines 413-420):**
```python
audit.record(db, actor_id, "order.cancel", "order", str(order.id), {"order_no": order.order_no, "by": ...})
db.commit()
db.refresh(order)
```

**Money:** `services/money.py` `CENT`, `ROUND_HALF_UP`; line GST is already stored per line (`OrderItem.line_gst`). For CGST/SGST split (D-12) do NOT recompute from totals: per line `cgst = (line_gst / 2).quantize(CENT, ROUND_HALF_UP)`, `sgst = line_gst - cgst` (remainder on SGST), then sum.

---

### `backend/app/services/invoices.py` (service, transform + numbering)

**Analog:** `services/numbering.py` (read in full).

**Counter (lines 30-38):** `numbering.next_number(db, "invoice", at)` already supports kind `invoice` (CHECK `ck_number_counters_kind` allows it). Add a sibling formatter next to `format_order_no` (lines 41-43):
```python
def format_order_no(start_year: int, seq: int) -> str:
    return f"ORD/{start_year % 100:02d}-{(start_year + 1) % 100:02d}/{seq:05d}"
```
New `format_invoice_no(prefix, start_year, seq)` -> `f"{prefix}/{yy}-{yy+1}/{seq:04d}"` (CONTEXT D: `PREFIX/YY-YY/NNNN`, <= 16 chars). Call only inside the payment transaction (gap-free: a rollback rolls the counter back, numbering.py docstring lines 1-7).

Snapshot source: `BusinessSettings` (via the `_load` style in `admin_settings.py` lines 150-154), `Order` buyer fields, `OrderItem` rows (`hsn_code`, `gst_rate`, `line_*`). Missing business details (D-13) check: `legal_name`, `gstin`, `address`, `state_code` all non-empty; number still reserved.

---

### `backend/app/services/invoice_pdf.py` (utility, file-I/O)

**Analog (partial):** `services/images.py` `store_images` lines 115-133 for atomic write (temp file, `os.replace`), `resolve_media_path` lines 148-157 for path-escape guard (`is_relative_to(root)`); `services/orders_csv.py` for "rows in, bytes out" shape. No ReportLab precedent exists.

Use a private root outside `MEDIA_ROOT` (config: new `INVOICE_ROOT: Path`; `MEDIA_ROOT` is `config.py` line ~117). Store `Invoice.pdf_path` relative, resolve with a copy of `resolve_media_path`. Fail loudly when the font file is missing (UI-SPEC Surface D).

---

### `backend/app/routers/webhooks.py` (event-driven; modify)

**Analog:** itself. Keep `_read_capped_body` (lines 29-44) and signature check (47-61) untouched. Replace the final lines 63-68:
```python
try:
    event = json.loads(body).get("event")
except (ValueError, AttributeError):
    event = None
```
with a dispatch (`payment.captured`, `order.paid`, `payment.failed`, `refund.processed`) that calls `services.payments.*` through a `db: Session = Depends(get_db)` dependency. The route stays public (no `authenticate`); `test_deny_by_default.py` requires `PUBLIC_ROUTES` to remain exactly four routes (main.py lines 54-61). Webhook must return 200 for unknown events and for duplicates.

---

### `backend/app/routers/payments.py` (member controller + public checkout page)

**Analog:** `backend/app/routers/orders.py` for member routes.

**Router header, auth, ownership (lines 15-31, 156-163):**
```python
router = APIRouter(prefix="/orders", tags=["orders"])
@router.get("/{order_id}", response_model=OrderOut)
def read_order(order_id: UUID, principal: Principal = Depends(require_member), db: Session = Depends(get_db)):
    order = orders.get_member_order(db, principal.user_id, order_id)   # 404 for someone else's
    return OrderOut(**orders.order_out(db, order))
```
Mount under `protected` with `dependencies=[Depends(require_member)]` (main.py line 140). `POST /orders/{id}/payment-session` (member, returns one-time address) and `GET /orders/{id}/invoice` (member, owner only, 404 otherwise) go here/`orders.py`.

**The checkout HTML page and `POST` confirm are authenticated by the single-use session token, NOT a Supabase token.** This is a NEW public route group and conflicts with the deny-by-default test: `PUBLIC_ROUTES` (main.py 54-61) and `PUBLIC_UNAUTHENTICATED_STATUS` / `LIMITER_EXEMPT_PUBLIC` (test_deny_by_default.py lines 37-46) are pinned to exactly four routes, and `test_public_routes_are_exactly_the_four_reviewed_routes` (line 263) asserts equality. Planner must either (a) add the two checkout routes as reviewed public routes, update that test, and give them a rate limiter (copy `KeyedRateLimiter` use from main.py lines 103-108 and the limiter-dependency rule in test line 314), or (b) keep them authenticated. Option (a) is what D-01 requires; make the token hashed at rest and single-use (copy hashing approach from `account_requests.token_hash`, models/profile.py class `AccountRequest` line 54, and `routers/account_requests.py`).

Response headers per UI-SPEC Surface C (`Cache-Control: no-store`, CSP with nonce, etc.): copy header-setting style from `admin_orders.export_orders` (lines 114-121) which builds `Response(content=..., media_type=..., headers={...})`.

---

### `backend/app/routers/admin_orders.py` (modify) and invoice/mark-paid routes

**Analog:** itself.

**Filter dependency (lines 76-92):** add `payment: PaymentFilter | None = None` and widen `status` with `pending` (Placed or Confirmed) and thread both into `orders.OrderFilters` and `orders.list_orders_admin`; export CSV shares the same filters (lines 106-121) and `services/orders_csv.py` gains payment status, method, invoice number columns.

**Row model (lines 57-68):** add `invoice_number: str | None` and a `needs_review` flag. **Detail model (lines 52-54):** `AdminOrderOut(OrderOut)` gains `payment` row, `invoice`, `needs_review` + reason, `payment_due_at`, `paid_at`, `refunded_at`. `OrderOut` is in `routers/orders.py` lines 59-79 (member view gets the same fields minus admin-only note).

**New mutating route pattern (lines 142-170):**
```python
@router.post("/orders/{order_id}/status", response_model=AdminOrderOut)
def set_order_status(order_id: UUID, body: StatusIn, request: Request, background_tasks: BackgroundTasks,
                     principal: Principal = Depends(require_admin), db: Session = Depends(get_db)) -> AdminOrderOut:
    order = orders.transition_order(db, principal.user_id, order_id, body.status)
    out = AdminOrderOut(**orders.admin_order_out(db, order))
    ...
```
`POST /admin/orders/{id}/mark-paid` and `/mark-refunded`: body `model_config = ConfigDict(extra="forbid")` with `note: str | None = Field(None, max_length=200)` (copy `StatusIn` lines 37-40), service raises `ApiError(409, ..., "payment_changed")` when stale. Both audited via `audit.record`. Literal paths before `{order_id}` routes (comment at line 105). `GET /admin/orders/{id}/invoice` returns `Response(pdf_bytes, media_type="application/pdf", headers={"Content-Disposition": ..., "Cache-Control": "no-store"})`; `409 business_details_missing`.

---

### `backend/app/routers/admin_promotions.py` (controller, CRUD)

**Analog:** `routers/admin_settings.py` for Pydantic input (`ConfigDict(extra="forbid")`, `field_validator`, lines 80-148) and the audit-in-same-commit pattern (lines 224-236):
```python
after = {name: getattr(row, name) for name in _EDITABLE}
db.flush()
audit.record(db, principal.user_id, "settings.update", "business_settings", str(row.id),
             audit.changed_fields(before, after))
db.commit()
db.refresh(row)
```
Prefix `/admin/promotions`; `APIRouter(prefix=..., tags=["admin"])`; every handler `principal: Principal = Depends(require_admin)`; mounted via `admin_only.include_router(...)` in main.py (line 120-130) so `require_admin` is a parent dependency. Optimistic concurrency idiom: `expected_updated_at` + `ApiError(409, ..., "changed_elsewhere")` (admin_settings lines 190-195). Overlap rule for product of the day: `ApiError(409, "...", "overlap")`.

**Banner image upload:** copy `routers/admin_images.py` lines 54-78 (raw body, content-type allow-list, `read_capped_body(request, settings.MEDIA_MAX_IMAGE_BYTES, code="image_too_large")`, `run_in_threadpool(images.process_upload, data)`, then a save function). `services/images.py` `store_images` writes under `products/<product_id>/`; add a sibling `store_banner_image(media_root, promotion_id, ...)` writing under `promotions/<id>/`, with `delete_files` on rollback (images.py lines 183-200 shows the try/except cleanup). Serving: images are served through `routers/media.py` with auth; add a banner branch there and put `image_url` in the home payload (`catalogue.image_urls` is the URL helper used by `admin_images._image_out`).

**Dates:** whole days in India time. Use `orders.IST` (orders.py line 31) / `numbering.IST`: start = 00:00 IST, end = 23:59:59 IST, stored as UTC `DateTime(timezone=True)` (`Promotion.starts_at`, engagement.py 48-49).

---

### `backend/app/routers/home.py` (modify)

**Analog:** itself (lines 24-51). `BannerOut` and `HomeOut` already have final shape; replace the three empty literals. Reuse `catalogue.member_visible_products()` (orders.py line 149 uses it) so inactive/hidden products are excluded, and `catalogue_routes.ProductCard` for the card type. Add `discount_label` to POTD/featured items: `product_of_the_day: ProductCard | None` currently carries no label, so introduce `FeaturedCard(ProductCard)` with `discount_label: str | None` (mobile `catalogue.ts` lines 63-64 types must follow). Items filtered in SQL by `is_active`, `starts_at <= now`, `ends_at >= now or null` (India date semantics). Mobile `useHome` (catalogue.ts 83-92) already defaults missing keys to empty.

---

### `backend/app/routers/admin_members.py` + `services/accounts.py` (credit switch)

**Analog:** `admin_members.update_member` (lines 230-237) delegating to `accounts.update_account(db, principal, member_id, body)`; `MemberOut` already exposes `credit_allowed` (line 40). Add either a field on `MemberUpdateIn` or a dedicated `PATCH /admin/members/{id}/credit` with `{credit_allowed: bool}`. UI-SPEC says the switch saves at once and is separate from the form, so prefer the dedicated route. Audit `member.credit_on` / `member.credit_off` through `audit.record`. Place-order must then reject `payment_method="credit"` when the profile lacks it with `ApiError(403, ..., "credit_not_allowed")` (checked inside `_place_order` after `profile = db.get(Profile, member_id)`, orders.py line 137). `PlaceOrderIn` (orders router lines 36-42) gains `payment_method: Literal["online","credit"] = "online"`; credit orders also set no expiry and create the invoice on admin confirmation (D-10, hook into `_transition_order` for `confirmed`).

---

### `backend/app/main.py` (modify)

**Analog:** itself. Add routers to `admin_only` (lines 120-130) and `protected` (133-141); add a `lifespan` (create_app currently has none) that starts the 60 s sweep task only when `settings.ENV != "test"` and cancels it on shutdown. Default for sweep disabled in tests: add `SWEEP_ENABLED: bool` to Settings, default true, tests pass false via `make_settings`. Opportunistic sweep when orders are read: call `order_expiry.sweep(db, limit=...)` at the start of `list_member_orders` / admin list.

---

### Alembic `0005_*.py`

**Analog:** `0004_orders_requests_counters.py` (read in full).

Copy: module docstring declaring "Revisions 0001-0004 ... never edited", `revision = "0005"`, `down_revision = "0004"`, `NEW_TABLES = ()` constant (read by `scripts/check_supabase.py`), `op.add_column`, `op.create_check_constraint`, symmetrical `downgrade()` ("Only ever runs on test_ schemas"). To change `ck_stock_movements_reason`: `op.drop_constraint("ck_stock_movements_reason", "stock_movements", type_="check")` then `op.create_check_constraint(...)` with the full list plus `order_expired`; update the model's `__table_args__` (commerce.py lines 202-205) to match so `test_schema.py` stays green. Run test schema first (conftest `db_engine` migrates a fresh `test_` schema each session), then `check_supabase` before and after (per CONTEXT).

---

### Backend tests

**Analog:** `backend/tests/test_admin_orders.py`.

**Fixture/test shape (lines 18-78):**
```python
pytestmark = pytest.mark.db

@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")

@pytest.fixture
def admin_headers(admin, member_headers):
    return member_headers(admin)
...
def test_the_owner_opens_a_placed_order_and_confirms_it(db_client, db_session, admin, admin_headers, member, member_headers, make_order, tea):
    order = make_order(member, [(tea, 24)])
    ...
    rows = db_session.scalars(select(AuditLog).where(AuditLog.action == "order.status", AuditLog.entity_id == str(order.id))).all()
```
Use `make_order(member, [(product, qty)], status=..., payment_method="credit")` (conftest lines 266-324 pass `**fields` to `Order`). Reference numbers (CONTEXT specifics): `tea` price 100 x 24 + rice x 24 = 4680 + 234 = 4914; seller state 33 + buyer 33 -> CGST 117 + SGST 117; buyer state other -> IGST 234.

**Fake Razorpay:** add `class FakeRazorpay` to `tests/fakes.py` modelled on `RecordingNotifier` (lines 117-145: records calls, `fail=True` switch). Inject via `make_app(..., razorpay=FakeRazorpay())` by extending `make_app` in conftest.py lines 157-173 (it already forces a `RecordingNotifier` so tests never hit the network; do the same for the gateway). Webhook tests sign with `hmac.new(secret, body, sha256)` like `_sign` in test_deny_by_default.py lines 563-564 and pass `RAZORPAY_WEBHOOK_SECRET` through `make_app` overrides (as the `build` fixture does, line 246).

**Concurrency/idempotency:** copy approach from `tests/test_orders_race.py` for duplicate webhook + checkout-confirm racing `mark_paid`.

**Audit sweep test (D-19):** copy the route-walking helpers from `test_deny_by_default.py` (`_api_routes`, `_methods`, `_fill`, `_is_admin_path`, lines 69-90, 151-153). Walk every `/admin` route whose methods intersect `{"POST","PUT","PATCH","DELETE"}`, call it with an admin token on a seeded DB (or assert via an explicit registry mapping route -> expected action, failing when a route is not in the registry, in the same spirit as `PUBLIC_UNAUTHENTICATED_STATUS`). Add a canary test like `test_canary_a_unprotected_admin_route_is_caught_by_every_check` (line 395) proving the walker fails on a mutating route that writes no audit row.

**Update pinned assertions:** `test_the_walkers_see_every_known_route` (line 273) needs new route tuples; `/webhooks/razorpay` public expectation stays 401 unsigned.

---

### Admin: `admin/src/pages/orders/api.ts` + `OrdersListPage.tsx` (modify)

**Analog:** same files.

**URL-state filters (OrdersListPage.tsx lines 64-80, 119-137):** `readParams(search)` validates each query value against a known list via `known(value, options)`; `update(changes)` rewrites `URLSearchParams`; `clearFilters` resets. Add `payment` to `readParams`, `PAYMENT_OPTIONS`, `filterQuery` in api.ts (lines 96-110), and the `OrderListParams` type (lines 84-93). Add `{ value: "pending", label: "Pending (Placed or Confirmed)" }` to `STATUS_OPTIONS` (lines 38-46) and widen `OrderStatusValue`-typed `status` param to `OrderStatusValue | "pending"` in api.ts.

**Row types:** extend `AdminOrderRow` (api.ts 16-28) with `invoice_number: string | null`, `needs_review: boolean`; replace `paymentLabel` (OrdersListPage line 82) with a shared `PaymentBadge` component modelled on `pages/orders/OrderStatus.tsx`.

**Cache invalidation (api.ts lines 150-163):** call `invalidateOrders(client, id)` after mark-paid/refunded; also invalidate the dashboard key and `countersKey` (`lib/counters.ts`).

**Mutation helper pattern (api.ts lines 120-126):**
```ts
export function setOrderStatus(id: string, status: OrderStatusValue): Promise<AdminOrderOut> {
  return apiJson<AdminOrderOut>(`/admin/orders/${encodeURIComponent(id)}/status`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }),
  });
}
```
Invoice download: copy `exportOrdersCsv` (lines 133-148: `apiFetch`, `res.blob()`, `URL.createObjectURL`, hidden anchor with `download`, `revokeObjectURL` in `finally`). File name `INV-26-27-0001.pdf` (slashes to dashes).

---

### Admin: `PaymentCard.tsx`, `InvoiceCard.tsx`, mark paid/refunded dialogs

**Analog:** `admin/src/pages/members/AccountAccessCard.tsx`.

**Imports (lines 1-20)** show the conventions: `useQueryClient`, `Badge`, `Button`, `Callout`, `useConfirm`, `useToast`, `ApiError`, `genericMessage`. **Busy/error state + confirm + toast pattern (lines 60-96):** `const [busy, setBusy] = useState<Busy>(null)`, `const ok = await confirm({ title, body, confirmLabel, cancelLabel, destructive? })`, try/finally `setBusy(null)`, `failureMessage(error)` mapping `ApiError.code` to copy (lines 37-43). For the mark-paid/refunded dialogs that have a note field, use a form dialog like `pages/categories/CategoryDialog.tsx` (not `ConfirmDialog`, which has no input). Map `payment_changed` (409) to the "Reload order" Callout.

---

### Admin: `PaymentOptionsCard.tsx` (credit switch) in members

**Analog:** `AccountAccessCard.tsx` (confirm-before-turn-on, immediate save, `aria-busy`) plus `components/Switch.tsx`. Add `setMemberCredit(id, value)` to `pages/members/api.ts` beside `activateMember`/`deactivateMember`; use `putMemberChange`/`invalidateMembers` (imported at lines 11-20) after saving. Roll back the switch on failure with the toast copy from UI-SPEC B7.

---

### Admin: Dashboard

**Analog:** `OrdersListPage.tsx` for `useQuery` + `DataTable` + `PageHeader`; `admin/src/lib/counters.ts` for the 30 s visible-tab refetch (read it before writing the dashboard hook and reuse its `refetchInterval` rule, including `refetchIntervalInBackground: false`). `GET /admin/dashboard` returns the shape in UI-SPEC API table; router copies `admin_orders.read_counters` (lines 124-129) and extends `orders.counters(db)`.

States: `Skeleton`, `ErrorState`, `EmptyState` are in `admin/src/components/`; use them as `OrdersListPage` does (imports lines 4-11).

---

### Admin: Promotions pages

**Analog:** `pages/categories/CategoriesPage.tsx` + `CategoryDialog.tsx` + `api.ts` for list + dialog CRUD with `Switch`; `pages/products/ProductFormPage.tsx` + `PhotosCard.tsx` + `components/ImageUpload.tsx` for the image form and unsaved-changes guard (`hooks/useUnsavedChangesGuard.ts`, `hooks/usePageTitle.ts`). `ImageUpload` gains `maxFiles` prop (default 5). `EntityPicker`: closest existing is the member picker in `OrdersListPage` (`memberQuery` lines 106-117) but it uses a select; a new accessible combobox is required (no analog; see below). Tabs live in the URL: `useSearchParams` as in `OrdersListPage` line 88.

---

### Admin: Audit log

**Analog:** `OrdersListPage.tsx` (exact structure: `readParams`, `update`, `FilterBar`, `DataTable`, `Pagination`, reversed-date guard lines 95-96 and 103, and `REVERSED_DATES` copy line 49). `?entry={id}` dialog: copy dialog open/close and focus-return from `components/ConfirmDialog.tsx` / `SessionExpiredDialog.tsx`. `lib/auditLabels.ts`: single `Record<string,string>` map with fallback to the raw code. Test that lists every backend action: collect actions by grepping `audit.record(` calls in the backend (existing actions seen: `order.place`, `order.cancel`, `order.status`, `settings.update`, `product.image_add`) and keep a shared JSON/constant file, or have a backend endpoint expose `AUDIT_ACTIONS`; planner picks. Backend list route: copy `admin_orders.list_orders` (lines 95-102) with `Page[AuditRow]`, `paginate(...)` from `core/pagination.py`, `like_escape` for any search, and a join to `Profile.username` for `actor_username`. `entity_label` resolved per `entity_type` (order -> order_no; product -> name).

---

### Admin shell, router, login redirect

**`admin/src/components/AppShell.tsx` lines 22-30** (`NAV_ITEMS`): add `{ to: "/", label: "Dashboard", icon: "home" }` first (needs `end` matching so `/` is not active everywhere: `NavLink` takes `end`), `Promotions` (`tag`) and `Audit log` (`history`). The breadcrumb lookup at line 123 (`NAV_ITEMS.find(... === "/" + pathname.split("/")[1])`) needs a special case for `/`. **`router.tsx`:** replace line 47 `{ index: true, element: <Navigate to="/products" replace /> }` with `{ index: true, element: <DashboardPage /> }`; also line 25 (`RequirePasswordChange` redirects admin to `/products`) and the login success redirect in `auth/LoginPage.tsx` and `auth/ChangePasswordPage.tsx` must go to `/`. Add routes: `promotions`, `promotions/banners/new`, `promotions/banners/:bannerId`, `audit-log`. Tests that pin the old redirect: `auth/LoginPage.test.tsx`, `ChangePasswordPage.test.tsx`, `AppShell.test.tsx`.

**`Icon.tsx`:** add 7 icons following the existing `IconName` union and 24x24 stroke 1.75 convention.

---

### Mobile: `payment/[orderId].tsx` (rewrite)

**Analog:** itself (lines 1-81, read in full). Keep: `ScreenHeader title="Payment"` with no back button, `BackHandler` override (lines 23-29), `useSafeAreaInsets` layout, 64dp icon circle (lines 40-57), `PaymentChip`, `useOrder`. Replace the info Callout (line 64) and button (65) with the state machine from UI-SPEC A2 (ready, opening, checking, not-set-up, dismissed, failed, not-confirmed, ended, offline, server error). Polling: use TanStack Query `refetchInterval: 3000` while `checking`, stop after 10 reads, refetch on `AppState` "active". Offline: reuse `lib/online.ts` and `components/OfflineBanner.tsx`. Android back: ignore while checking; close browser only while it is open (`BackHandler` handler per state).

**API hook (add to `mobile/src/api/orders.ts`, copy `useCancelOrder` lines 141-151):**
```ts
export function usePaymentSession() {
  return useMutation({
    mutationFn: (id: string) => apiJson<{ url: string }>(`/orders/${encodeURIComponent(id)}/payment-session`, { method: "POST" }),
  });
}
```
Map `ApiError.code === "payments_not_configured"` to the not-set-up state (ApiError imported at orders.ts line 7; used at line 126). After the browser closes, `queryClient.invalidateQueries({ queryKey: orderKey(id) })` (orders.ts line 69). Deep link `wholesale://payment-result?order=...&result=...`: add a route file or handler under `mobile/app/` (scheme `wholesale` exists in `mobile/app.json`); the result only picks the first message, the server read decides.

In-app browser: package is decided in `04-APPROVALS.md` (`expo-web-browser` works in Expo Go; `openAuthSessionAsync` returns when the redirect deep link fires). No analog in repo; see No Analog.

**Order types:** extend `OrderOut` (orders.ts 24-45) and `OrderSummary` (48-56) with `payment_due_at`, `paid_at`, `refunded_at`, `cancel_reason`, `invoice: {number, date} | null`, and `payment_method` on the summary. `PaymentChip` (status.tsx lines 85-97, `PAYMENT_STATUS` table 29-34): add a "credit · unpaid" look; since credit is a method+status combination, change the prop to accept `{paymentStatus, paymentMethod}`; use `chip.placed` colours for blue, `chip.neutral` for refunded; icon names `card-outline`, `arrow-undo` per UI-SPEC (current refunded icon is `return-down-back-outline`). Remove `ComingSoonChip` (lines 99-102) and its test usage in `components/checkout.test.tsx`.

---

### Mobile: `checkout.tsx` and place order

**Analog:** `usePlaceOrder` (orders.ts 88-107): add `paymentMethod` to `PlaceOrderInput` and body; keep the Idempotency-Key header. Credit answer navigates to `/confirmation/{id}`; online to `/payment/{id}`. `credit_not_allowed` 403 handling: add to the existing error-code table in checkout.tsx. `GET /me` already returns `credit_allowed` (`routers/me.py` line 46); expose it through the existing auth/profile hook (see `mobile/src/auth/AuthProvider.tsx`).

### Mobile: Home, `BannerSlot`, `ProductOfTheDay`

**Analog:** `mobile/src/components/catalogue.tsx` (`BannerSlot` stub at line 673, `ProductCard`), `mobile/app/(app)/(tabs)/index.tsx` (line 110 `<BannerSlot banners={home.data?.banners ?? []} />`, line 82 featured title logic already present). `useHome` (catalogue.ts 83-92) already normalises `product_of_the_day`/`featured`. Add `DiscountTag` and a `discount_label` field on `ProductCardData`. Existing tests in `components/catalogue.test.tsx` (lines 146, 261, 282) show the fixtures for `home` to extend.

### Mobile: invoice download

**No in-repo analog for file save/share.** Use `apiFetch`-style authenticated request from `mobile/src/lib/api.ts` to fetch bytes, write with the approved file package, open share sheet. File name from invoice number with `/` replaced by `-`.

---

## Shared Patterns

### Authorization (deny by default)
**Source:** `backend/app/main.py` lines 117-141 and `core/auth.py`.
Admin routers mount under `admin_only = APIRouter(dependencies=[Depends(require_admin)])`; member routers under `protected` (+ `require_member`). Every new `/admin/*` router must be added to `admin_only` and each handler also takes `principal: Principal = Depends(require_admin)` (admin_orders.py lines 99, 148). `test_deny_by_default.py` walks all routes and will fail on a missing dependency, a public route not in `PUBLIC_ROUTES`, or a public route without a limiter.

### Audit on every admin mutation
**Source:** `backend/app/services/audit.py` lines 41-67.
`audit.record(db, actor_id, "<entity>.<verb>", "<entity_type>", str(entity_id), {details})` then ONE `db.commit()` so change and audit row are atomic. Never put secrets in details (keys containing `password|token|secret` are dropped). System actions use `actor_id=None`. Use `audit.changed_fields(before, after)` for edits. New actions to define: `payment.mark_paid`, `payment.mark_refunded`, `payment.paid`, `payment.late`, `order.expire`, `invoice.issue`, `member.credit_on/off`, `banner.create/update/delete/toggle`, `featured.create/update/delete/toggle`. The `admin/src/lib/auditLabels.ts` map must cover each.

### Money is Decimal, strings on the wire
**Source:** `services/money.py`; Pydantic `Decimal` fields in `routers/orders.py` lines 51-56; mobile `OrderOut` types money as `string`. Convert to paise with `int((total * 100).to_integral_exact())` for Razorpay; never float.

### Locking and lock timeout
**Source:** `services/orders.py` lines 38-64: `SET LOCAL lock_timeout`, `with_for_update()`, `execution_options(populate_existing=True)`, products locked in id order, order row before products, counter last. `mark_paid` order: order row, then number counter (via `next_number`). The sweep must follow the same order: order row (SKIP LOCKED), then products in id order.

### Error responses
**Source:** `core/errors.py` (`ApiError`), used as `raise ApiError(404, "Not found", "not_found")` (orders.py line 268). Admin UI maps `ApiError.code` through `lib/formErrors.ts` `genericMessage` (used in AccountAccessCard line 42 and OrdersListPage line 146).

### Timezone
**Source:** `numbering.IST` / `orders.IST` (`timezone(timedelta(hours=5, minutes=30))`), `numbering.financial_year(at)` lines 22-27. "Today" for the dashboard = IST midnight to UTC. Frontend formatting in `admin/src/lib/format.ts` and `mobile/src/lib/format.ts` (`formatDateTime`, `formatMoney`).

### Test DB conventions
**Source:** `tests/conftest.py`: `db_session` (savepoint-per-test), `db_client`, `make_member`, `make_product`, `make_order`, `member_headers`; mark with `pytestmark = pytest.mark.db`. Tests never touch the network: gateway and notifier are fakes injected through `make_app`.

---

## No Analog Found

| File | Role | Data Flow | Reason / what to use instead |
|---|---|---|---|
| `backend/app/assets/fonts/NotoSans-{Regular,Bold}.ttf` | asset | n/a | No bundled assets exist. Add OFL font files (rupee glyph U+20B9); renderer must raise if missing. |
| `backend/app/services/invoice_pdf.py` (ReportLab layout) | utility | transform | No PDF code yet; follow UI-SPEC Surface D. Use `services/orders_csv.py` only for the "rows to bytes" shape and `images.py` for atomic writes. |
| Checkout HTML page (inline HTML with nonce CSP) | controller | request-response | No server-rendered HTML exists. Return `HTMLResponse` with the headers listed in UI-SPEC Surface C; copy header dict style from `admin_orders.export_orders`. |
| `admin/src/pages/promotions/EntityPicker.tsx` | component | request-response | No accessible search-and-pick combobox yet; `FilterBar` selects are the nearest UI. Build to UI-SPEC B2 (arrow keys, Enter, Esc). |
| Mobile in-app browser, share sheet, deep-link result handler | hook/screen | event-driven | No `expo-web-browser`, file or share code in `mobile/src`. Packages governed by `04-APPROVALS.md`. |
| Lifespan background sweep task | config | batch | `create_app` has no lifespan or background loop. Use `contextlib.asynccontextmanager` lifespan with `asyncio.create_task` + `run_in_threadpool`; own session via `app.state.sessionmaker` (same approach as `build_notifier`'s `remove_tokens`, notifications.py lines 294-300). |

## Metadata

**Analog search scope:** `backend/app/{core,models,routers,services}`, `backend/tests`, `backend/alembic/versions`, `admin/src/{components,pages,lib,hooks,auth}`, `mobile/app`, `mobile/src/{api,components,lib}`.
**Files read in full or in targeted ranges:** webhooks.py, orders.py (service and router), admin_orders.py, admin_settings.py, admin_images.py, admin_members.py (part), home.py, main.py, numbering.py, audit.py, money.py, images.py (part), auth_admin.py (head), notifications.py (build_notifier), models commerce/engagement, 0004 migration, conftest.py, fakes.py, test_deny_by_default.py, test_admin_orders.py (head), admin orders api.ts, OrdersListPage.tsx (head), AccountAccessCard.tsx (head), router.tsx, AppShell NAV_ITEMS, mobile payment screen, mobile orders api, status.tsx.
**Pattern extraction date:** 2026-12-11
