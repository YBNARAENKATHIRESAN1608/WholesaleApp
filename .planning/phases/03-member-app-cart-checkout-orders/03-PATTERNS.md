# Phase 3: Member App, Cart, Checkout & Orders - Pattern Map

**Mapped:** 2026-12-10
**Files analyzed:** 38 new/modified (backend 17, admin 11, mobile 10 groups)
**Analogs found:** 33 with a match / 38 (mobile UI screens and push/e-mail senders have no analog)

All analog paths below were verified as git-tracked (`git ls-files`). No gitignored mirror paths are used.

## File Classification

### Backend

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `backend/alembic/versions/0004_orders_requests_counters.py` | migration | batch/DDL | `alembic/versions/0003_settings_thresholds_stock_reasons.py` + `0002` (`_lock_down`) | exact |
| `backend/app/models/commerce.py` (modify Order: confirmed_at.., idempotency_key) | model | CRUD | same file (`Order`, `Invoice`) | exact |
| `backend/app/models/engagement.py` (add AccountRequest, NumberCounter; DeviceToken exists) | model | CRUD | `models/commerce.py` `Payment`/`Cart` | role-match |
| `backend/app/models/profile.py` (add `email`) | model | CRUD | same file | exact |
| `backend/app/routers/cart.py` | route (member) | CRUD | `routers/catalogue.py` + `routers/me.py` | role-match |
| `backend/app/routers/orders.py` (member list/detail/place/cancel/reorder) | route (member) | CRUD/request-response | `routers/catalogue.py` | role-match |
| `backend/app/routers/admin_orders.py` (list, detail, transition, CSV) | route (admin) | CRUD + file export | `routers/admin_members.py` + `routers/admin_csv.py` | exact |
| `backend/app/routers/account_requests.py` (public POST + status GET) | route (public) | request-response | `routers/webhooks.py` (public + body cap) + `routers/me.py` (`password_router`) | partial |
| `backend/app/routers/admin_account_requests.py` | route (admin) | CRUD | `routers/admin_members.py` | exact |
| `backend/app/routers/devices.py` (register/remove push token) | route (member) | CRUD | `routers/me.py` | role-match |
| `backend/app/main.py` (mount routers, extend PUBLIC_ROUTES) | config | wiring | same file | exact |
| `backend/app/services/cart.py` | service | CRUD | `services/stock.py` + `services/catalogue.py` (`member_visible_products`) | role-match |
| `backend/app/services/orders.py` (place, cancel, transition, numbering) | service | CRUD, transactional | `services/stock.py::adjust_stock` | exact (lock + ledger + audit + commit) |
| `backend/app/services/account_requests.py` | service | CRUD + external call | `services/accounts.py::create_account` | exact |
| `backend/app/services/notifications.py` (Expo push, SMTP e-mail, no-op) | service | event-driven | none (see No Analog); error style from `auth_admin.py` | none |
| `backend/app/services/orders_csv.py` | service | file-I/O | `services/csv_products.py::_safe` / `export_products_csv` | exact |
| `backend/app/core/ratelimit.py` (add AccountRequestRateLimiter) | middleware | request-response | same file (`PasswordRateLimiter`, `enforce_password_rate_limit`) | exact |
| `backend/scripts/write_mobile_env.py` | utility script | file-I/O | `backend/scripts/write_admin_env.py` | exact |
| `backend/scripts/fix_demo_gstin.py` (D-23) | utility script | batch | `backend/scripts/seed.py`, `scripts/check_supabase.py` | role-match |
| `backend/tests/test_cart.py`, `test_orders.py`, `test_account_requests.py`, `test_admin_orders.py` | test | request-response | `tests/test_stock.py`, `tests/test_member_catalogue.py` | exact |
| `backend/tests/test_deny_by_default.py` (modify) | test | walker | same file | exact |
| `backend/tests/test_write_mobile_env.py` | test | - | `tests/test_write_admin_env.py` | exact |
| `backend/approved-packages.txt`, `constraints.txt` (modify, if new py pkg) | config | - | same files | exact |

### Admin

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `admin/src/pages/orders/OrdersListPage.tsx` | page | CRUD list | `pages/members/MembersListPage.tsx` | exact |
| `admin/src/pages/orders/OrderDetailPage.tsx` | page | CRUD detail + action | `pages/members/MemberFormPage.tsx`, `AccountAccessCard.tsx` | role-match |
| `admin/src/pages/orders/api.ts` | service (client) | request-response | `pages/members/api.ts` | exact |
| `admin/src/pages/orders/*.test.tsx` | test | - | `pages/members/MembersListPage.test.tsx` | exact |
| `admin/src/pages/requests/RequestsPage.tsx` + `api.ts` + test | page | CRUD | `MembersListPage.tsx` + `ConfirmDialog.tsx` | exact |
| `admin/src/pages/orders/exportOrdersCsv` (in api.ts) | utility | file download | `pages/import-export/api.ts::downloadProductsCsv` | exact |
| `admin/src/components/AppShell.tsx` (nav items + counter badges) | component | polling | same file (`NAV_ITEMS`) | exact |
| `admin/src/router.tsx` (add routes) | config | - | same file | exact |
| `admin/src/lib/format.ts` (reuse, maybe add order-status helpers) | utility | transform | same file | exact |
| `admin/src/pages/members/MemberFormPage.tsx` + `lib/gstin.ts` (check digit) | component/util | validation | `lib/phone.ts`, backend `accounts.normalise_gstin` | role-match |
| `admin/src/auth/AuthProvider.tsx` (AR-09 query clear on session end) | provider | event-driven | same file (`signOut`, `reauthLogout`, `SIGNED_OUT` handler) | exact |
| `admin/src/components/AuthImage.tsx` (IN-03 cache) | component | file-I/O | same file | exact |

### Mobile (new)

| New File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `mobile/src/lib/api.ts` | service client | request-response | `admin/src/lib/api.ts` | exact (port) |
| `mobile/src/lib/supabase.ts` (+ SecureStore chunk adapter) | config | session store | `admin/src/lib/supabase.ts` | role-match |
| `mobile/src/auth/AuthProvider.tsx` | provider | event-driven | `admin/src/auth/AuthProvider.tsx` | exact (port) |
| `mobile/src/lib/format.ts` | utility | transform | `admin/src/lib/format.ts` | exact (copy) |
| `mobile/app/(auth)/change-password.tsx` | screen | request-response | `admin/src/auth/ChangePasswordPage.tsx` (copy + error map) | role-match |
| `mobile/app/(auth)/login.tsx`, `request-account.tsx` | screen | request-response | `admin/src/auth/LoginPage.tsx` | role-match |
| `mobile/scripts/check-approved.mjs`, `check-secrets.mjs` | utility | build gate | `admin/scripts/check-approved.mjs`, `check-secrets.mjs` | exact |
| `mobile/src/test/*` (jest-expo setup, API mock) | test util | - | `admin/src/test/utils.tsx` (`mockApi`) | role-match |
| `mobile/app/(tabs)/*` home/categories/products/cart/orders/account screens | screen | CRUD | none in code; visual source is `docs/prototypes/WholesaleApp_Prototype_v5.html`; API shapes from `routers/catalogue.py` | none |

## Pattern Assignments

### `backend/alembic/versions/0004_*.py` (migration, DDL)

**Analog:** `0003` for header, `revision` chain, `downgrade()` guard; `0002` for `_lock_down` and table helpers.

**Header and revision pattern** (0003 lines 1-20):
```python
"""...
Revision ID: 0004
Revises: 0003
Revisions 0001..0003 are applied to the live database and are never edited. ...
"""
import sqlalchemy as sa
from alembic import op
revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None
```

**Lock down every NEW table** (0002 lines 45-60). New tables (`account_requests`, `number_counters`) must be locked down exactly like this, or `lockdown_violations` (tests/test_migrations.py line 34) fails. 0003 had no new table; 0004 does, so copy the helper (do not import it from 0002):
```python
def _lock_down(table: str) -> None:
    op.execute(f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY')
    op.execute(f"""DO $$ DECLARE r text; BEGIN
      FOREACH r IN ARRAY {_ROLES_SQL} LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
          EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM %I', current_schema(), '{table}', r);
        END IF; END LOOP; END $$""")
```
Also copy `_ROLES_SQL`, `_id`, `_timestamps`, `_money` helpers from 0002 (lines 63-70 onward). Call `_lock_down(t)` for each new table at the end of `upgrade()` (0002 line 469-470). Use `op.add_column` for `orders.confirmed_at/packed_at/dispatched_at/delivered_at/idempotency_key` and `profiles.email` (0003 lines 44-55 pattern: `server_default=sa.text(...)`, `nullable=False` only with a default). Unique `(member_id, idempotency_key)`: use `op.create_unique_constraint`. Add `order_status` check unchanged (already allows all six states). `downgrade()` must reverse in order and is test-schema only (0003 lines 78-79 docstring). `device_tokens` already exists (D-14 context), so do not recreate it.

---

### `backend/app/services/orders.py` (service, transactional CRUD)

**Analog:** `backend/app/services/stock.py::adjust_stock` (lines 27-83). Copy the lock, check, ledger, audit, single commit shape.

**Imports** (stock.py 9-21):
```python
from sqlalchemy import exists, select
from sqlalchemy.orm import Session
from app.core.errors import ApiError
from app.models import Product, Profile, StockMovement
from app.services import audit
from app.services.catalogue import now_utc
```

**Row lock pattern** (lines 39-47). For orders lock ALL cart products in id order in one statement:
```python
product = db.execute(
    select(Product).where(Product.id == product_id)
    .with_for_update()
    .execution_options(populate_existing=True)
).scalar_one_or_none()
if product is None:
    raise ApiError(404, "Product not found", "not_found")
```
Phase 3 variant: `select(Product).where(Product.id.in_(ids)).order_by(Product.id).with_for_update().execution_options(populate_existing=True)` (D-06).

**Ledger + audit + one commit** (lines 65-83):
```python
product.stock_qty = new_stock
db.add(StockMovement(product_id=product.id, change=delta, stock_after=new_stock,
    reason=reason, actor_id=actor_id, note=..., created_at=now_utc()))   # add order_id=order.id, reason "order_placed"/"order_cancelled"
audit.record(db, actor_id, "stock.adjust", "product", str(product.id), {...})
db.commit()
db.refresh(product)
```
Use `reason="order_placed"` / `"order_cancelled"` (allowed in `ck_stock_movements_reason`, `models/commerce.py` 184-189). Never write `stock_qty` outside a locked row; `adjust_stock` docstring says nothing else in the admin API changes it, extend that discipline to orders service only.

**Errors:** `ApiError(409, msg, code)` for conflicts (invalid transition, insufficient stock: `stock_negative` at line 61), `ApiError(404, "Not found", "not_found")` for another member's cart/order (D-10, SEC-03). Member-visible product check: reuse `catalogue.member_visible_products()` (catalogue.py 522-539) and re-check `price`, `moq`, `qty_step` inside the lock.

**Money:** `Decimal` only, per-line GST `quantize(Decimal("0.01"), ROUND_HALF_UP)`; models use `Numeric(12, 2)` (commerce.py 83-85, 116-121). Order of ops for D-05 reference: 24 x tea + 24 x rice = 4680 + 234 = 4914.

**Order number:** `ORD/YY-YY/NNNNN` from `number_counters` upsert (`INSERT ... ON CONFLICT (key) DO UPDATE SET value = number_counters.value + 1 RETURNING value`), financial year from `Asia/Kolkata` (IST constant exists in `routers/admin_csv.py` line 28: `timezone(timedelta(hours=5, minutes=30))`).

**Post-commit side effects** (D-11, D-12): call `notifications.*` after `db.commit()` inside try/except that logs the exception class only (matches `accounts.create_account` line 184 logging style and `ratelimit.py` line 176 "class name only").

---

### `backend/app/routers/orders.py` and `cart.py` (member routes)

**Analog:** `backend/app/routers/catalogue.py` (lines 1-26, 106-147).

**Imports/header** (catalogue.py 9-24):
```python
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session
from app.core.auth import get_current_user
from app.core.db import get_db
from app.core.pagination import Page, PageParams, member_page_params
from app.services.profiles import Principal
router = APIRouter(tags=["catalogue"])
```
Handler shape (lines 117-125): `principal: Principal = Depends(get_current_user)`, `db: Session = Depends(get_db)`, return `response_model=Page[...]`. Never take `member_id` from the client; always `principal.user_id`, and filter every query by it (SEC-03). Money in responses is `Decimal` serialised as a string. Response models must not expose `stock_qty` (catalogue.py docstring 1-4); expose `stock_status`.

**Request bodies (D-19):** `model_config = ConfigDict(extra="ignore")` on cart and order bodies; all others `extra="forbid"` (admin_members.py line 61 shows `extra="forbid"`).

**Mounting:** register under the `protected` parent in `main.py` (line 102-106) so `get_current_user` and the must-change gate apply:
```python
protected.include_router(cart.router)
protected.include_router(orders.router)
protected.include_router(devices.router)
```

---

### `backend/app/routers/admin_orders.py` (admin route + CSV)

**Analog:** `routers/admin_members.py` (list/detail/transition) and `routers/admin_csv.py` (export).

**List with filters + paging** (admin_members.py 163-173):
```python
@router.get("", response_model=Page[MemberOut])
def list_members(q: str | None = Query(None, max_length=200), role: Role | None = None,
    sort: str = "-created_at", params: PageParams = Depends(member_page_params),
    _principal: Principal = Depends(require_admin), db: Session = Depends(get_db)) -> Page[MemberOut]:
```
Use `page_params` (25 default) and `parse_sort(value, allowed_dict, default)` from `core/pagination.py` lines 76-100 for the sort allow-list; escape search text with `like_escape` (line 71). Status filter via `Literal[...]`. Date range via `date | None` query params.

**Action route** (admin_members.py 231-245): `POST /{order_id}/status` body `{"status": "confirmed"}` with `ConfigDict(extra="forbid")`; invalid transition -> `ApiError(409, ..., "invalid_transition")`.

**Mount before/after:** under `admin_only` in `main.py` (lines 91-99). Mount any literal path (`/admin/orders/export.csv`, `/admin/orders/new-count`) BEFORE `/admin/orders/{id}`, as main.py line 95 comment explains for products.

**CSV export** (admin_csv.py 39-50):
```python
return Response(content=data, media_type="text/csv; charset=utf-8",
    headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"})
```
with `export_file_name(now)` in IST (lines 31-36; name it `orders-YYYYMMDD-HHMM.csv`).

---

### `backend/app/services/orders_csv.py` (CSV writer, injection-safe)

**Analog:** `services/csv_products.py` lines 92-117. Reuse `_safe`; ideally import it (rename to public or move to a shared `core/csvsafe.py`) instead of copying:
```python
def _safe(text: str) -> str:
    if text.startswith(DANGEROUS_PREFIXES) or text.startswith("'"):
        return "'" + text
    return text
...
buffer = io.StringIO(newline="")
writer = csv.writer(buffer)
writer.writerow(COLUMNS)
```
Wrap every free-text cell (business name, notes, address, product name) in `_safe`. UTF-8 with BOM, like `export_products_csv` (docstring line 110).

---

### `backend/app/services/account_requests.py` and routers (AUTH-08)

**Analog (service):** `services/accounts.py::create_account` (lines 125-187).

**Core pattern to copy:** advisory lock on username, existing-username 409, create auth user, catch the three `AuthAdmin*` errors, insert rows, commit, on failure delete the auth user:
```python
db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"user:{username}"})
if db.scalar(select(Profile.id).where(Profile.username == username)) is not None:
    raise ApiError(409, "Username already exists", "username_taken")
try:
    user_id = auth_admin.create_user(email, temp)
except AuthAdminUserExists: user_id = _adopt_orphan(...)
except AuthAdminWeakPassword:
    raise ApiError(502, "Account service refused the password", "auth_policy") from None
except AuthAdminError:
    raise ApiError(502, "Account service unavailable", "auth_unavailable") from None
...
except Exception:
    db.rollback()
    try: auth_admin.delete_user(user_id)
    except AuthAdminError: logger.warning("Orphan auth user %s left after a failed create", user_id)
    raise
```
Differences for D-13: the password is the requester's own (no `generate_temporary_password`), `auth_admin.set_banned(user_id, True)` right after create (Protocol already has `set_banned`, auth_admin.py line 77), `Profile(is_active=False, must_change_password=False, role="member")` (role fixed server-side, never from the body, so requests can never create admins), plus an `AccountRequest` row with a hashed status token. Reuse `normalise_username/phone/gstin` (accounts.py 50-76), `member_email` (auth_admin.py 31-33), `audit.record`. Accept: `auth_admin.set_banned(id, False)` + `profile.is_active = True` (mirror `activate_account`, accounts.py 352). Reject: `auth_admin.delete_user` then set status `rejected` + reason (mirror deactivate ordering).

**Token hashing:** `core/tokens.py` is JWT verification only; use `secrets.token_urlsafe(32)` + `hashlib.sha256(...).hexdigest()` stored, `hmac.compare_digest` on lookup (webhook test at test_deny_by_default.py 467-468 uses `hmac`).

**Body schema:** copy `_AccountFields` validators (admin_members.py 58-109): `_blank_to_none`, `_max_length`, phone/state/gstin validators, `extra="forbid"`. Add honeypot field that must be empty (reject with generic 422), `Field(max_length=...)` on every string.

**Public route and body cap analog:** `routers/webhooks.py` (public, size-capped before parsing; same 413 code `payload_too_large` produced by `core/body.py::read_capped_body`, lines 15-37). For JSON, declare `max_body_size` the way admin_csv.py line 53 does (`@router.post("/import", max_body_size=...)`) or call `read_capped_body` then `model_validate_json`.

**Mount outside `protected`** like `webhooks.router` in main.py line 86, and add to `PUBLIC_ROUTES` (main.py line 44):
```python
PUBLIC_ROUTES = frozenset({("GET", "/health"), ("POST", "/webhooks/razorpay"),
    ("POST", "/account-requests"), ("GET", "/account-requests/status")})
```

**Rate limit (strict per IP, 5/hour):** add a limiter class beside `MediaRateLimiter` (ratelimit.py 155-165) and a dependency beside `enforce_password_rate_limit` (168-179), fail closed on storage error:
```python
host = request.client.host if request.client else "unknown"
try: allowed = request.app.state.requests_limiter.hit(host)
except Exception as exc:
    logger.error("... rate limit check failed (%s)", type(exc).__name__)
    raise ApiError(503, "Rate limiting unavailable", "rate_limit_unavailable") from None
if not allowed: raise ApiError(429, "Too many requests", "rate_limited")
```
Wire in `create_app` next to lines 80-81 (`app.state.password_limiter = ...`) and add a `RATE_LIMIT_ACCOUNT_REQUEST` setting in `core/config.py` (validated at startup like the others, ratelimit.py docstring 22-23).

---

### `backend/tests/test_deny_by_default.py` (modify)

The walkers treat `PUBLIC_ROUTES` as the allowed open set but `find_open_routes` (lines 69-88) accepts ONLY `/health` as 200 and everything else as 401. Both new public routes will fail this walker. Update deliberately:
- Line 228-229 `test_public_routes_are_exactly_...` expected set -> add the two account-request routes (rename the test).
- `find_open_routes` line 77-81: add a branch so account-request routes are expected to answer `422` (empty `json={}` body) or `400/422` for the GET without a token header, not 401; keep every other route at 401.
- `_is_public` (line 112) already derives from `PUBLIC_ROUTES`, so the must-change/authenticate walkers skip them automatically.
- Keep a canary: a non-public route added to the app must still be flagged (existing `test_canary_a_non_admin_open_route_is_caught`, line 391).
- Extend `test_the_walkers_see_every_known_route` (line 232-241) with `("GET", "/cart")`, `("GET", "/admin/orders")`.

---

### `backend/tests/test_cart.py`, `test_orders.py` (DB tests)

**Analog:** `backend/tests/test_stock.py` lines 34-86; fixtures in `tests/conftest.py` (`db_session`, `db_client`, `make_profile`, `make_token`, lines 89-190).

```python
db = pytest.mark.db
@pytest.fixture
def admin(make_profile): return make_profile(role="admin", username="owner")
@pytest.fixture
def admin_headers(admin, make_token): return {"Authorization": f"Bearer {make_token(admin.id)}"}
@pytest.fixture
def categories(db_session): ...   # parent + leaf Category, db_session.add + flush
```
Member headers the same way with `make_profile(username="ramesh")`. For the race test (two members, last units) use two sessions, not `db_session` override (`db_app` overrides `get_db` with the single test session, conftest line 169), so build a dedicated pair of sessions from `db_engine`. Cross-member 404 tests per D-10. Isolated `test_` schema, run with `--require-db`.

---

### `backend/scripts/write_mobile_env.py`

**Analog:** `backend/scripts/write_admin_env.py` (whole file, 110 lines). Copy structure; change only:
- `TARGET = BACKEND_DIR.parent / "mobile" / ".env"` (D-03; or `.env.local`)
- keys `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` (publishable key), `EXPO_PUBLIC_API_BASE_URL=http://<LAN-IP>:8000`
- keep `is_public_key` allow-list (lines 52-54), the service-key equality refusal (85-86), the line-break refusal (91-92), and "never print values" (102).
- LAN IP: take as `argv[1]` or detect via a UDP connect trick, and validate with `ipaddress.ip_address(...).is_private`; refuse anything else.
- Test: `tests/test_write_mobile_env.py` copies the importlib loading and fake `SimpleNamespace` settings from `tests/test_write_admin_env.py` lines 1-30. Also add `.env` pattern check that mobile env is gitignored (root `.gitignore` already ignores `.env.*`; confirm plain `mobile/.env` is covered).

---

### `backend/scripts/fix_demo_gstin.py` (D-23)

**Analog:** `backend/scripts/seed.py` and `scripts/check_supabase.py` (script entry/engine pattern); audit via `services/audit.record`. Guard: `UPDATE ... WHERE gstin = <old seed value>` only; if rowcount 0 print "nothing to do"; write `audit.record(db, None, "member.gstin_fix", "profile", id, {...})`; commit. Run once between check_supabase runs.

---

### Admin `pages/orders/OrdersListPage.tsx` + `api.ts`

**Analog:** `admin/src/pages/members/MembersListPage.tsx` (all 244 lines) and `members/api.ts`.

**Imports** (MembersListPage 1-21): `keepPreviousData, useQuery`, `Link, useSearchParams`, `Badge, Button, CellText, DataTable, EmptyState, FilterBar, PageHeader, Pagination`, `formatDateTime`, `usePageTitle`.

**URL-driven list state** (lines 45-64 `known()` and `readParams`; 78-85 `update()`; 99-111 the "past last page" effect). Copy verbatim, swapping filters to `status` (select), `member` (select/search) and date range (`from`, `to`). `FilterBar` currently takes `search` and `selects` (lines 184-197); a date-range filter is new, so extend `FilterBar` (or add two date inputs beside it) rather than inventing a second filter pattern.

**Query + table** (lines 72-76, 198-234): `useQuery({ queryKey: orderKeys.list(params), queryFn, placeholderData: keepPreviousData })`, `DataTable` with `columns: Column<OrderOut>[]`, `loading={query.isPending}`, `fetching={...}`, `emptyState`.

**API client** (members/api.ts 26-72): `Page<T>` interface (copy, or import once to a shared `lib/types.ts`), `URLSearchParams` builder skipping undefined, `apiJson<Page<OrderOut>>("/admin/orders?...")`, and `orderKeys = { list: (p) => ["orders", p] as const, one: (id) => ["order", id] as const }`. Writes use `send("POST", body)` helper (lines 95-101) and `invalidateMembers`-style invalidation (175-181): `client.invalidateQueries({ queryKey: ["orders"] })`, plus the new-orders counter key.

**Status buttons / confirm:** use `ConfirmDialog` / `useConfirm` from `components/ConfirmDialog.tsx` (lines 13-33): labels must be verb + noun ("Confirm order", "Keep order as placed"), `destructive` for cancel.

**Money/date display:** `formatMoney`, `formatDateTime` from `lib/format.ts` (strings only, no arithmetic on the browser; lines 1-48).

**CSV export:** copy `downloadProductsCsv` + `exportStamp` (import-export/api.ts 82-116): `apiFetch(...)`, `res.blob()`, `URL.createObjectURL`, hidden anchor click, `revokeObjectURL` in `finally`; file `orders-${exportStamp()}.csv`.

**Tests:** `MembersListPage.test.tsx` lines 1-70: `vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase())`, `mockApi({ "GET /admin/session": adminSession, "GET /admin/orders": handler })`, `renderRoutes("/orders")`, assert the last request's `URLSearchParams`.

---

### Admin sidebar counters (`components/AppShell.tsx`, `router.tsx`)

**Analog:** same files. Add to `NAV_ITEMS` (AppShell 19-25; update the stale comment "No Orders ... until those phases exist"):
```ts
{ to: "/orders", label: "Orders", icon: "box" /* add a cart/receipt icon in Icon.tsx */ },
{ to: "/requests", label: "Requests", icon: "users" },
```
Counter badge: `useQuery({ queryKey: ["orders","new-count"], queryFn: ..., refetchInterval: 30_000, refetchIntervalInBackground: false })` inside `AppShell`, rendered with `Badge` next to the nav label. Because AppShell is only mounted for signed-in admins (router.tsx lines 35-42), polling stops on sign-out. Add routes in `router.tsx` children (lines 43-53): `{ path: "orders", ... }`, `{ path: "orders/:orderId", ... }`, `{ path: "requests", ... }` BEFORE the `*` catch-all.

### Admin AR-09 / IN-03 carry-overs

**Analog:** `AuthProvider.tsx`. `signOut` (236-240) and `reauthLogout` (202-212) already call `queryClient.clear()`; the gaps are session ends that skip them: the `SIGNED_OUT` listener (123-130) and the `onSessionExpired` branch (155-168, `signOut({scope:"local"})` then `setState`), and `checkAdminSession` 403/401 (86-91). Add `queryClient.clear()` to each (listener effect must include `queryClient` in deps). IN-03: `components/AuthImage.tsx` (read before editing; use `Cache-Control: private/no-store` in `routers/media.py` and revoke blob URLs on unmount).

---

### Mobile `src/lib/api.ts` (port of admin client)

**Analog:** `admin/src/lib/api.ts` (98 lines). Port: same `ApiError` (3-15), same 401 -> `refreshSession()` once -> session-expired listener -> normal error flow (50-92), same body parsing of `{detail, code}` (82-90). Change only `baseUrl()` to `process.env.EXPO_PUBLIC_API_BASE_URL` and the thrown message for network failure. Keep `apiJson` 204 handling (94-98). Always `fetch` with a timeout (`AbortController`), since LAN requests may hang.

### Mobile `src/lib/supabase.ts`

**Analog:** `admin/src/lib/supabase.ts` (28 lines): `requireEnv` helper, `createClient(url, anonKey, { auth: { storage, storageKey, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } })`, `toEmail = username => `${username.trim().toLowerCase()}@members.invalid``. Replace `window.sessionStorage` with a SecureStore adapter implementing `getItem/setItem/removeItem` that chunks values above ~1800 bytes (`key.0`, `key.1`, `key.count`) per D-01. Required mobile env: `process.env.EXPO_PUBLIC_*` must be referenced as literal property access for Expo inlining (do not index dynamically as `requireEnv` does with `import.meta.env[name]`). Pass names explicitly.

### Mobile `src/auth/AuthProvider.tsx`

**Analog:** `admin/src/auth/AuthProvider.tsx`. Reuse: `AuthStatus` states (change `"admin"` to `"member"`), `MESSAGES` copy (20-26), `signInNotice` (54-60), `checkSession` (71-95; call `/me` instead of `/admin/session`, map 403 `password_change_required` to `needs-password-change`, 403 other -> signOut local), start-up `getSession` effect (106-121), `onAuthStateChange` SIGNED_OUT (123-130), `signIn`/`signOut` with `queryClient.clear()` (214-240). Drop dirty-form re-auth dialog (not needed in the app) but on session end ALWAYS `queryClient.clear()` and clear the image cache (AR-09/IN-03 apply to mobile too). Add: after login register push token (guarded by `isRunningInExpoGo()` + lazy `import()` per D-17); on sign-out DELETE the device token BEFORE `supabase.auth.signOut`.

### Mobile forced password change

**Analog:** `admin/src/auth/ChangePasswordPage.tsx` lines 16-72: reuse `COPY`, `byteLength` (35), zod `schema` (37-53), `messageFor(error)` mapping of `ApiError` codes (`invalid_current_password`, `password_unchanged`, `weak_password`, `rate_limited`, 502) to copy. The call is `POST /me/password` `{current_password, new_password}` -> 204 (backend me.py 77-131).

### Mobile `src/lib/format.ts`

**Analog:** `admin/src/lib/format.ts`. Copy `formatMoney`, `formatQty`, `formatDateTime`, `formatGst` verbatim. CAUTION: Hermes `Intl` support for `en-IN` and `formatToParts` varies on Android Expo Go; add a small unit test with the D-05 example and fall back to manual lakh grouping if `Intl` is lacking. Keep money as strings, never float arithmetic.

### Mobile `scripts/check-approved.mjs` / `check-secrets.mjs`

**Analog:** `admin/scripts/check-approved.mjs` (APPROVED list, exact-version regex `^\d+\.\d+\.\d+$` line 59, install-script allow-list, lockfile scan) and `admin/scripts/check-secrets.mjs` (`PATTERNS`, JWT role decode, `findSecrets` export). Differences: the source of truth file becomes `.planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md`; `check-secrets` must scan the Metro/Expo export output (`npx expo export --platform android` -> `dist/`) and also `app.json`/`.env` public vars; add patterns for `EXPO_PUBLIC_.*SERVICE`. The mobile approved list will be long (Expo SDK 57 transitive pins), so keep it generated from `package.json` + the approvals doc, and allow install scripts only by named exception with a reason (as in lines 36-53).

---

## Shared Patterns

### Authorization and deny-by-default
**Source:** `backend/app/main.py` lines 88-106.
**Apply to:** every new router.
Admin routers mount under `admin_only` (`Depends(require_admin)`), member routers under `protected` (`Depends(get_current_user)`). Never mount a new router with `app.include_router` bare. Only the account-request routes are public, and only through `PUBLIC_ROUTES`.

### Error contract
**Source:** `backend/app/core/errors.py` lines 16-40.
**Apply to:** all backend code. Raise `ApiError(status, "Message", "snake_code")`; body is `{detail, code}`; clients branch on `code`. 404 not 403 for another member's rows.

### Audit trail
**Source:** `backend/app/services/audit.py::record` (lines 41-57).
**Apply to:** every admin mutation, status transition, account-request accept/reject, GSTIN fix script.
```python
audit.record(db, actor.user_id, "order.status", "order", str(order.id), {"from": old, "to": new})
db.commit()   # one commit makes the change and its audit row atomic
```
Keys containing `password`, `token`, `secret` are dropped (line 19), so never rely on logging a status token or push token there.

### Pagination, search and sort
**Source:** `backend/app/core/pagination.py` (`page_params`, `member_page_params`, `paginate`, `parse_sort`, `like_escape`).
**Apply to:** admin orders list, requests list, member orders list. Always a deterministic `ORDER BY` with `id` tiebreaker.

### Rate limiting (fail closed)
**Source:** `backend/app/core/ratelimit.py` lines 142-179.
**Apply to:** `POST /account-requests` (and a status-poll limit). Moving-window limiter, 503 on storage error, 429 on exceed.

### Capped body reading
**Source:** `backend/app/core/body.py::read_capped_body`.
**Apply to:** public `POST /account-requests` (small cap such as 8 KiB).

### Post-commit best-effort side effects (new, no direct analog)
Pattern: commit first, then call notifier in `try/except Exception: logger.warning("...(%s)", type(exc).__name__)`; never log recipients, bodies, tokens (D-11 "no content").

### Frontend API access
**Source:** `admin/src/lib/api.ts` (`apiJson`, `apiFetch`, `ApiError`).
**Apply to:** all admin and mobile data calls. Pages never call `fetch` directly.

### Frontend list/page structure
**Source:** `admin/src/pages/members/MembersListPage.tsx` + `members/api.ts` keys.
**Apply to:** Orders and Requests pages. Query-key factories with params, `keepPreviousData`, URL-state filters, `DataTable`/`EmptyState`/`Pagination`.

### Test harness
Backend: `tests/conftest.py` fixtures, `@pytest.mark.db`, test_ schema. Admin: `test/utils.tsx::mockApi/renderRoutes`, `vi.mock` of `lib/supabase`. Public-route walker: `tests/test_deny_by_default.py`.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `backend/app/services/notifications.py` (Expo push HTTP, SMTP e-mail) | service | event-driven | No outbound notification code exists. Use `httpx.Client` as in `services/auth_admin.py::SupabaseAuthAdmin` (timeouts, `_safe_message`, never include secrets in errors) and `smtplib` from stdlib (no new package). Build a `Protocol` + `build_*` factory like `AuthAdmin`/`build_auth_admin` (auth_admin.py 52, 452) with a no-op implementation and a fake in `tests/fakes.py`. |
| `mobile/app/(tabs)/*` screens, cart bar, product detail | screen | CRUD | No React Native code exists. Visual source: `docs/prototypes/WholesaleApp_Prototype_v5.html` and `03-UI-SPEC.md`; data shapes from `backend/app/routers/catalogue.py` (`ProductCard`, `ProductDetail`, `CategoryNode`). |
| `mobile/` Expo Router layout, SecureStore chunk adapter, push-token registration | config/provider | event-driven | New stack; follow `03-RESEARCH.md`. |
| `mobile` test setup (jest-expo, RN Testing Library) | test | - | Admin uses Vitest/jsdom; only the `mockApi` idea ports. |
| Order-status timeline UI | component | transform | No timeline component in admin; compose from `Badge` and `formatDateTime`. |

## Metadata

**Analog search scope:** `backend/app/{core,models,routers,services}`, `backend/alembic/versions`, `backend/tests`, `backend/scripts`, `admin/src/{auth,components,lib,pages,test}`, `admin/scripts`.
**Files scanned:** about 190 tracked files listed; 30 read in full or in part.
**Pattern extraction date:** 2026-12-10
