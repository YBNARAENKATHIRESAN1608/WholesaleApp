# Phase 2: Catalogue, Stock & Admin Panel - Pattern Map

**Mapped:** 2026-12-09
**Files analyzed:** 22 (backend 17, admin frontend 5 groups)
**Analogs found:** 17 / 22 (all frontend files have no analog: `admin/` does not exist yet)

All analog paths are under `D:\WholesaleApp\backend\` and are tracked source (no gitignored mirrors).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `alembic/versions/0003_*.py` (new) | migration | batch/DDL | `alembic/versions/0002_catalogue_orders_settings.py` | exact |
| `app/models/engagement.py` (modify: 2 new BusinessSettings columns) | model | CRUD | same file, `BusinessSettings` lines 108-136 | exact |
| `app/models/catalogue.py` (modify: gst CHECK 0-40) | model | CRUD | same file line 49 | exact |
| `app/models/commerce.py` (modify: StockMovement reason CHECK) | model | CRUD | same file lines 184-188 | exact |
| `app/routers/admin_members.py` (new) | route | request-response CRUD | `app/routers/me.py` + `app/routers/admin.py` | role-match |
| `app/routers/admin_catalogue.py` (categories, products, images) | route | CRUD + file upload | `app/routers/admin.py` / `me.py` | role-match |
| `app/routers/admin_stock.py` | route | CRUD (transactional ledger) | `me.py` (service call + ApiError) | role-match |
| `app/routers/admin_csv.py` (import/export) | route | batch / file I/O | none close; `app/seed/__init__.py` for idempotent upsert | partial |
| `app/routers/admin_settings.py` | route | CRUD singleton | `me.py` `MeOut` / `PasswordChangeIn` | role-match |
| `app/routers/catalogue.py` (member: categories, products, search) | route | request-response, paging | `me.py` `read_me` | role-match |
| `app/routers/media.py` (`GET /media/{image_id}/{size}`) | route | file-I/O streaming | none; `webhooks.py` for raw-response style | partial |
| `app/main.py` (modify: mount routers, media rate limit) | config | wiring | same file lines 70-81 | exact |
| `app/core/ratelimit.py` (modify: media limiter) | middleware | request-response | `PasswordRateLimiter` + `enforce_password_rate_limit` lines 115-139 | exact |
| `app/core/config.py` (modify: media dir, limits, upload cap) | config | n/a | same file | exact |
| `app/services/members.py` (new, create/reset/deactivate) | service | CRUD + external API | `app/services/profiles.py` + `auth_admin.py` | role-match |
| `app/services/catalogue.py`, `stock.py`, `csv_io.py`, `images.py`, `audit.py` (new) | service | CRUD / transform | `app/services/profiles.py` (repository + `Depends(get_db)`) | role-match |
| `tests/test_admin_*.py`, `test_catalogue_*.py`, `test_media.py` (new) | test | request-response | `tests/test_deny_by_default.py`, `tests/conftest.py` (`db_client`, `make_profile`) | exact |
| `admin/` Vite app: auth/session, API client, layout, tables, forms, dialogs, toasts, image upload | component/store | n/a | NONE | no analog |

## Pattern Assignments

### Alembic 0003 (`alembic/versions/0003_*.py`)

**Analog:** `alembic/versions/0002_catalogue_orders_settings.py`

Header/revision style (lines 1-22):
```python
"""Catalogue, carts, ... 
Revision ID: 0002
Revises: 0001
...Revision 0001 is applied to the live database and is never edited.
"""
import sqlalchemy as sa
from alembic import op
revision = "0002"; down_revision = "0001"; branch_labels = None; depends_on = None
```
So 0003: `revision = "0003"`, `down_revision = "0002"`.

Lock-down helper to copy if any NEW table is added (lines 45-60): `_lock_down(table)` runs `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` then a `DO $$ ... REVOKE ALL ... FROM anon/authenticated/service_role`. Phase 2 adds columns only (no new table is required), so `_lock_down` is needed only if a table is added.

pg_trgm: ALREADY done in 0002 (line 111 `CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions`; lines 166-167 `ix_products_name_trgm`, `ix_products_sku_trgm`). Do NOT recreate; CONTEXT's "if not already exist" is satisfied. Never drop the extension in downgrade (line 475).

**Findings the planner MUST handle in 0003 (not in CONTEXT):**
- `stock_movements.reason` CHECK (`commerce.py` 184-188) allows only `'seed','admin_set','order_placed','order_cancelled','csv_import','adjustment'`. D-09 reasons `new_delivery, damaged, returned, count_correction, other` are rejected by the DB. 0003 must drop and recreate `ck_stock_movements_reason` to include them (or map reasons to `adjustment` plus note, a design decision). Update the model `__table_args__` in step.
- `ck_products_gst_rate_range` (`catalogue.py` line 49) is `BETWEEN 0 AND 28`; D-18 widens to 40: drop and recreate in 0003, edit the model to match.
- Add `low_stock_threshold` (int, default 10) and `payment_timeout_minutes` (int, default 30, CHECK 10..1440) to `business_settings` with `server_default`. Mirror in `BusinessSettings` (`engagement.py` after line 136) using the existing style `mapped_column(Integer, nullable=False, server_default=text("10"))`. Add CheckConstraint in `__table_args__` following `ck_business_settings_stock_reserve_at`.
- `tests/test_migrations.py` and `tests/test_schema.py` (353 lines) pin the schema; they will need updating for 0003 and the changed constraints.

### Admin routers (`app/routers/admin_*.py`)

**Analog:** `app/routers/admin.py` (admin mount) and `app/routers/me.py` (Pydantic + ApiError).

Router declaration (admin.py 5-10):
```python
from fastapi import APIRouter, Depends
from app.core.auth import require_admin
from app.services.profiles import Principal
router = APIRouter(prefix="/admin", tags=["admin"])

@router.get("/session")
def admin_session(principal: Principal = Depends(require_admin)) -> dict[str, str]:
```
Mounting (main.py 74-78): admin routers are included under the protected parent with `dependencies=[Depends(require_admin)]`, which makes the deny-by-default walkers pass automatically:
```python
protected = APIRouter(dependencies=[Depends(get_current_user)])
protected.include_router(me.router)
protected.include_router(admin.router, dependencies=[Depends(require_admin)])
app.include_router(protected)
```
Add each new admin router with the same `include_router(..., dependencies=[Depends(require_admin)])` line, and add `from app.routers import ...` at main.py line 26. Use `principal: Principal = Depends(require_admin)` in handlers that need the actor id (stock `actor_id`, `audit_log.actor_id`).

Schemas (me.py 33-69): `BaseModel`, `ConfigDict(from_attributes=True)` for `*Out`, `Field(min_length=..., max_length=...)`, `field_validator` with `@classmethod`; return `Model.model_validate(orm_obj)`. Money: use `Decimal` in schemas (never float).

Errors (me.py 72-74, 99-102, 112-113; errors.py 16-28): raise `ApiError(status, "message", "machine_code")`. Body is always `{"detail", "code"}`. Use for D-03 (`ApiError(409, "...", "last_admin")`, `"cannot_modify_self"`), duplicate SKU/username (409), stock below zero (422), bad image (415/422), oversize upload (413). Never echo user input in messages (validation handler errors.py 49-56 strips `input`).

External-call error mapping (me.py 104-122): catch `AuthAdminUserExists / AuthAdminWeakPassword / AuthAdminRateLimited / AuthAdminError` and map to ApiError with `from None`, nothing from upstream passed on.

Responses with no body: `status_code=204` and `return Response(status_code=204)` (me.py 77, 131).

### Member accounts service (`app/services/members.py`)

**Analog:** `app/services/auth_admin.py` (Protocol adapter) and `app/services/profiles.py`.

Use the app-state adapter: `request.app.state.auth_admin` (me.py 103). Interface (auth_admin.py 52-65): `create_user(email, password) -> UUID`, `update_password(user_id, password)`, `find_user_id`, `verify_password`, `revoke_other_sessions(access_token)`. Email via `member_email(username)` (line 31). Exceptions at lines 36-49.

GAP: `revoke_other_sessions` takes the caller's own access token, so it cannot sign out ANOTHER user on admin reset or deactivate (D-13/D-14). Planner needs a new Protocol method (for example `sign_out_user(user_id)`) implemented in BOTH `SupabaseAuthAdmin` and `LocalAuthAdmin` plus the test fake. D-14 does not need it (the `is_active` check in `authenticate()` handles it, auth.py 38-39).

Temp password: generate with `secrets` (already imported in auth_admin.py line 17, `secrets.token_bytes`); return once in the response body; never log (logger calls in me.py 124 log only user id). Set `must_change_password=True` on the profile.

Repository pattern (profiles.py 17-64): `Protocol` + `DbProfileRepository(session)` + factory `def get_x_repository(db: Session = Depends(get_db))`. Extend `ProfileRepository` for list/create/update, and keep the `commit()` ownership inside the repo method as in `mark_password_changed` (lines 53-60). Copy this shape for catalogue/stock repositories so tests can swap an in-memory fake (see `tests/fakes.py`).

### Stock adjustment (`app/services/stock.py`, route)

**Analog:** model `StockMovement` (`commerce.py` 177-205) plus `update(Profile)...values(...)` style (profiles.py 53-60).

Single transaction: lock the row (`select(Product).where(...).with_for_update()`), compute `new = stock_qty + change`, reject `< 0` with `ApiError(422, ..., "stock_below_zero")`, set `products.stock_qty`, insert `StockMovement(product_id, change, stock_after, reason, actor_id=principal.user_id, note)`, insert audit row, one `session.commit()`. Constraints in the DB back this up: `change <> 0`, `stock_after >= 0`, `stock_qty >= 0`.

Status calc (D-21): `out_of_stock` if `stock_qty < moq`; `low_stock` if `stock_qty <= low_stock_threshold`; else `in_stock`. Member responses return the status only, never `stock_qty`.

### Audit log writes (`app/services/audit.py`)

**Analog:** `AuditLog` model (`engagement.py` 91-105): fields `actor_id, action, entity_type, entity_id (Text), details (JSONB dict)`. Never put passwords or temp passwords in `details`.

### Member catalogue routes (`app/routers/catalogue.py`)

**Analog:** `me.py` `read_me` (lines 49-57): `principal: Principal = Depends(get_current_user)`, repo dependency, `response_model=...`. Mount like `me.router` under `protected` (main.py 76). Do NOT add to `PUBLIC_ROUTES` (main.py 31).

Search: `pg_trgm` indexes on `products.name` and `.sku` exist (0002 166-167). Use `func.similarity` / `%` operator or `word_similarity`; "basmti" must hit "Basmati Rice". Note the extension lives in the `extensions` schema, which is on the connection search_path (db.py line 61), so unqualified `similarity()` resolves. Filter `is_active` rows and inactive categories; paging via `limit/offset` with a max page size.

Seed data for tests: `app/seed/__init__.py` (idempotent, flush-only, caller owns the transaction, line 1-5) and `app/seed/data.py` (11 categories, 16 products).

### Media route (`app/routers/media.py`)

**Analog:** none for file serving. Use `FastAPI FileResponse`. Mount under `protected` (authenticated, D-19). Resolve file path from the DB row (`ProductImage.full_path / thumb_path`, `catalogue.py` 82-83), never from the URL, and validate that `size in {"thumb","full"}`; no path joins from request input. Add a separate, higher media rate limit (D-20).

Rate limit analog (ratelimit.py 115-139): a `PasswordRateLimiter`-style class built from settings (`parse(settings.RATE_LIMIT_...)`, `MovingWindowRateLimiter`), stored on `app.state` in main.py (line 67), enforced via a dependency that fails closed with `ApiError(503, ..., "rate_limit_unavailable")` and returns `ApiError(429, "Too many requests", "rate_limited")`. The app-wide limit (`AppWideSlowAPIMiddleware`, 73-105) still applies to every path; the media bypass must be designed explicitly (for example exempt `/media/` in the middleware and apply the media limiter instead). New settings belong in `app/core/config.py` (rate strings are validated at startup there).

### Image upload (Pillow)

No analog. Planner uses RESEARCH.md. Requires approved packages (Pillow, python-multipart): update `approved-packages.txt` and `constraints.txt` only with explicit user approval (CONTEXT). Keep an upload size cap and reject non-images; files stored under a configured media dir, never a request-derived name.

### CSV import / export (`app/services/csv_io.py`)

No close analog. UTF-8 with BOM (`utf-8-sig`), same columns for export and import, SKU upsert, validate all rows first then apply in one transaction (D-10 to D-12). For the upsert-by-key loop and "flush, never commit, caller owns transaction" convention, see `app/seed/__init__.py`. Stock changes made by CSV must write `StockMovement` rows (reason `csv_import` already allowed by the CHECK).

### Tests

**Analogs:** `tests/test_deny_by_default.py`, `tests/conftest.py`, `tests/fakes.py`, `tests/dbutil.py`.

DB-backed API test fixtures (conftest.py 166-189): `db_app` (overrides `get_db` with the rolled-back `db_session`), `db_client` (TestClient), `make_profile(**fields)` (flushes a Profile), `make_token(sub)`, `make_app(**overrides)` (local auth, `DATABASE_URL=None`). Typical call:
```python
token = make_token(admin_id)
response = client.get("/admin/session", headers={"Authorization": f"Bearer {token}"})
assert response.status_code == 403 and response.json()["code"] == "admin_required"
```
(test_deny_by_default.py 283-307: admin ok, must-change refused `password_change_required`, inactive refused `account_inactive`.) Run DB tests with `--require-db`; they use an isolated `test_` schema migrated through Alembic, so 0003 is exercised automatically.

Walkers (test_deny_by_default.py 182-227): iterate all routes of a built app; new routes are checked automatically. If a new admin route is not under `require_admin`, or a new member route is open, the suite fails. Also pins `PUBLIC_ROUTES == {health, razorpay webhook}` (line 182-183): do not touch it. Note the walker tests use the fake repo (`InMemoryProfileRepository`, `use_fake_repo`, `add_profile`) so any new repository dependency used by a route must be overridable or the route must tolerate it; check `tests/fakes.py` (77 lines) before wiring new dependencies.

D-14 test to add: deactivated member with a valid unexpired token gets 403 `account_inactive` on every route (copy `test_inactive_admin_is_refused`).

## Shared Patterns

### Deny-by-default mounting
**Source:** `app/main.py` 74-78 (above). Apply to every new router.

### Error contract
**Source:** `app/core/errors.py` 16-28 (`ApiError`) and 105-109 (`register_error_handlers`). All errors are `{"detail", "code"}`; unexpected errors become a generic 500 inside CORS.

### Session and transactions
**Source:** `app/core/db.py` 69-75 (`get_db` yields a per-request `Session`; `expire_on_commit=False` set in main.py line 62). Repositories commit explicitly; uncommitted work rolls back on close.

### Money and IDs
**Source:** `app/models/catalogue.py` 67-69 (`Numeric(12, 2)` to `Decimal`, `uuid_pk()`); never float.

### Secrets and logging
No temp passwords, tokens or service keys in logs or audit details (me.py 124 logs only the user id). Never read or print `backend/.env`.

### CORS
`ADMIN_ORIGIN` single origin; allowed methods GET, POST, PUT, PATCH, DELETE; headers Authorization, Content-Type only (main.py 88-95). File upload via multipart needs no extra header; if `X-` custom headers are added to the admin client, extend `allow_headers`.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `admin/` (Vite + React + TS app: Supabase session, API client, layout shell, DataTable, forms, dialogs, toasts, image upload, CSV screens, Vitest tests) | frontend | request-response | The `admin/` folder does not exist; use RESEARCH.md and 02-UI-SPEC.md |
| `app/routers/media.py` file serving | route | file streaming | No file-serving route exists |
| Pillow image processing | service | transform | No image code exists |
| CSV parse/validate/apply | service | batch | No CSV code exists (seed is the nearest idempotent-insert reference) |
| Cross-user session sign-out in `AuthAdmin` | service | external API | `revoke_other_sessions` only handles the caller's own token |

## Metadata

**Analog search scope:** `backend/app`, `backend/alembic/versions`, `backend/tests`, `backend/scripts` (47 Python files, about 8.4k lines listed)
**Files read in full or in part:** main.py, routers/admin.py, routers/me.py, core/auth.py, core/errors.py, core/ratelimit.py, core/db.py, models/catalogue.py, models/commerce.py (StockMovement), models/engagement.py (AuditLog, BusinessSettings), services/profiles.py, services/auth_admin.py (1-130), alembic 0002 (headers, trgm), tests/conftest.py, tests/test_deny_by_default.py (partial), seed/__init__.py (head)
**Pattern extraction date:** 2026-12-09
