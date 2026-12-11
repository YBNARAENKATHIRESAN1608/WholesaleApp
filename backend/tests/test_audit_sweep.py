"""ADM-03, D-19, ROADMAP SC 5: every mutating /admin route leaves an audit row.

The sweep walks the routes of a freshly built app, so a route added later fails
``test_every_mutating_admin_route_has_a_recipe`` until it is registered in ``RECIPES``. Each
recipe seeds what it needs, sends one real, valid request on a ``test_`` schema and names the audit
action (and the entity) the route must have written. The canary proves both checks bite: an extra
mutating route that writes nothing is reported as unregistered, and once registered as "no audit
row".
"""

from __future__ import annotations

import csv
import io
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from decimal import Decimal

import pytest
from fastapi import APIRouter, Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.db import get_db
from app.models import BusinessSettings, Category, Product, Profile
from app.models.engagement import AuditLog
from app.models.profile import AccountRequest
from app.services import audit
from app.services.audit_actions import AUDIT_ACTIONS
from app.services.auth_admin import member_email
from tests.test_admin_account_requests import valid_body
from tests.test_admin_images import make_image
from tests.test_admin_members import MEMBER
from tests.test_admin_payments import paid_row
from tests.test_admin_settings import VALID as SETTINGS
from tests.test_deny_by_default import _api_routes, _methods

pytestmark = pytest.mark.db

MUTATING = {"POST", "PUT", "PATCH", "DELETE"}
OK_STATUSES = {200, 201, 204}
Route = tuple[str, str]
Outcome = tuple  # (response, expected audit action, expected entity id or None)

CSV_HEADER = [
    "sku", "name", "category_slug", "description", "unit", "pack_size", "hsn_code", "moq",
    "qty_step", "price", "mrp", "gst_rate", "stock_qty", "is_active", "version",
]


# ---- the walk ---------------------------------------------------------------------------------


def mutating_admin_routes(app: FastAPI) -> set[Route]:
    """Every (method, path) under /admin that can change something."""
    return {
        (method, route.path)
        for route in _api_routes(app)
        if route.path.startswith("/admin")
        for method in _methods(route)
        if method in MUTATING
    }


def registry_problems(routes: set[Route], recipes: dict) -> list[str]:
    problems = [f"no recipe for {m} {p}" for m, p in sorted(routes - set(recipes))]
    problems += [f"recipe for a route that does not exist: {m} {p}" for m, p in
                 sorted(set(recipes) - routes)]
    return problems


# ---- what a recipe works with -----------------------------------------------------------------


@dataclass
class Ctx:
    client: TestClient
    db: Session
    admin: Profile
    headers: dict
    auth_admin: object
    make_member: Callable
    make_product: Callable
    make_order: Callable
    before: set = field(default_factory=set)

    def call(self, method: str, url: str, **kwargs):
        """A request that seeds data: sent as the admin, not part of the check."""
        headers = {**self.headers, **kwargs.pop("headers", {})}
        return self.client.request(method, url, headers=headers, **kwargs)

    def act(self, method: str, url: str, **kwargs):
        """The request under test. The audit rows that exist now are remembered first."""
        self.before = set(self.db.scalars(select(AuditLog.id)))
        return self.call(method, url, **kwargs)

    def new_rows(self) -> list[AuditLog]:
        return [row for row in self.db.scalars(select(AuditLog)) if row.id not in self.before]


def audit_problem(ctx: Ctx, outcome: Outcome) -> str | None:
    """None when the request wrote the expected audit row, else a one-line reason."""
    response, action, entity_id = outcome
    if response.status_code not in OK_STATUSES:
        return f"answered {response.status_code}: {response.text[:200]}"
    if action not in AUDIT_ACTIONS:
        return f"expects {action!r}, which is not in AUDIT_ACTIONS"
    written = [
        row for row in ctx.new_rows()
        if row.action == action and (entity_id is None or row.entity_id == entity_id)
    ]
    if not written:
        seen = sorted((row.action, row.entity_id) for row in ctx.new_rows())
        return f"no audit row {action!r} for entity {entity_id!r}; new rows: {seen}"
    return None


# ---- recipes ----------------------------------------------------------------------------------

RECIPES: dict[Route, Callable[[Ctx], Outcome]] = {}


def recipe(method: str, path: str):
    def register(fn: Callable[[Ctx], Outcome]):
        RECIPES[(method, path)] = fn
        return fn

    return register


def _login_member(ctx: Ctx) -> Profile:
    """A member who also has a login, for the routes that talk to the auth service."""
    user_id = ctx.auth_admin.create_user(member_email("sweep.member"), "Old-Passw0rd-xyz")
    return ctx.make_member(id=user_id, username="sweep.member", must_change_password=False)


def _submit_request(ctx: Ctx) -> str:
    response = ctx.client.post("/account-requests", json=valid_body())
    assert response.status_code == 201, response.text
    return str(ctx.db.scalars(
        select(AccountRequest.id).where(AccountRequest.username == "lakshmi.stores")
    ).one())


def _category(ctx: Ctx, name: str = "Sweep Category") -> Category:
    row = Category(slug=f"sweep-{uuid.uuid4().hex[:8]}", name=name)
    ctx.db.add(row)
    ctx.db.flush()
    return row


@recipe("PUT", "/admin/settings")
def _settings_update(ctx: Ctx) -> Outcome:
    response = ctx.act("PUT", "/admin/settings", json=SETTINGS)
    return response, "settings.update", str(ctx.db.scalar(select(BusinessSettings.id)))


@recipe("POST", "/admin/members")
def _member_create(ctx: Ctx) -> Outcome:
    response = ctx.act("POST", "/admin/members", json=MEMBER)
    body = response.json() if response.status_code == 201 else {"member": {}}
    return response, "member.create", body["member"].get("id")


@recipe("POST", "/admin/members/{member_id}/reset-password")
def _member_reset(ctx: Ctx) -> Outcome:
    member = _login_member(ctx)
    response = ctx.act("POST", f"/admin/members/{member.id}/reset-password")
    return response, "member.reset_password", str(member.id)


@recipe("PATCH", "/admin/members/{member_id}")
def _member_update(ctx: Ctx) -> Outcome:
    member = ctx.make_member()
    response = ctx.act(
        "PATCH", f"/admin/members/{member.id}", json={"business_name": "Renamed Traders"}
    )
    return response, "member.update", str(member.id)


@recipe("POST", "/admin/members/{member_id}/deactivate")
def _member_deactivate(ctx: Ctx) -> Outcome:
    member = _login_member(ctx)
    response = ctx.act("POST", f"/admin/members/{member.id}/deactivate")
    return response, "member.deactivate", str(member.id)


@recipe("POST", "/admin/members/{member_id}/activate")
def _member_activate(ctx: Ctx) -> Outcome:
    member = _login_member(ctx)
    assert ctx.call("POST", f"/admin/members/{member.id}/deactivate").status_code == 200
    response = ctx.act("POST", f"/admin/members/{member.id}/activate")
    return response, "member.activate", str(member.id)


@recipe("PATCH", "/admin/members/{member_id}/credit")
def _member_credit(ctx: Ctx) -> Outcome:
    member = ctx.make_member()
    response = ctx.act("PATCH", f"/admin/members/{member.id}/credit", json={"credit_allowed": True})
    return response, "member.credit_on", str(member.id)


@recipe("POST", "/admin/account-requests/{request_id}/approve")
def _request_approve(ctx: Ctx) -> Outcome:
    request_id = _submit_request(ctx)
    response = ctx.act("POST", f"/admin/account-requests/{request_id}/approve")
    return response, "account_request.approve", request_id


@recipe("POST", "/admin/account-requests/{request_id}/reject")
def _request_reject(ctx: Ctx) -> Outcome:
    request_id = _submit_request(ctx)
    response = ctx.act(
        "POST", f"/admin/account-requests/{request_id}/reject",
        json={"reason": "We could not match your GSTIN."},
    )
    return response, "account_request.reject", request_id


@recipe("POST", "/admin/categories")
def _category_create(ctx: Ctx) -> Outcome:
    response = ctx.act("POST", "/admin/categories", json={"name": "Sweep Rice"})
    return response, "category.create", response.json().get("id")


@recipe("PATCH", "/admin/categories/{category_id}")
def _category_update(ctx: Ctx) -> Outcome:
    category = _category(ctx)
    response = ctx.act("PATCH", f"/admin/categories/{category.id}", json={"name": "Renamed"})
    return response, "category.update", str(category.id)


@recipe("POST", "/admin/products")
def _product_create(ctx: Ctx) -> Outcome:
    leaf = ctx.make_product().category_id
    response = ctx.act(
        "POST", "/admin/products",
        json={
            "sku": "SWEEP-1", "name": "Sweep Product", "category_id": str(leaf), "unit": "1 kg",
            "moq": 1, "qty_step": 1, "price": "50.00", "gst_rate": "5",
        },
    )
    return response, "product.create", response.json().get("id")


@recipe("PATCH", "/admin/products/{product_id}")
def _product_update(ctx: Ctx) -> Outcome:
    product = ctx.make_product()
    response = ctx.act("PATCH", f"/admin/products/{product.id}", json={"price": "55.00"})
    return response, "product.update", str(product.id)


@recipe("POST", "/admin/products/{product_id}/stock-adjustments")
def _stock_adjust(ctx: Ctx) -> Outcome:
    product = ctx.make_product()
    response = ctx.act(
        "POST", f"/admin/products/{product.id}/stock-adjustments",
        json={"mode": "add", "quantity": 5, "reason": "new_delivery"},
    )
    return response, "stock.adjust", str(product.id)


def _import_file(ctx: Ctx) -> bytes:
    slug = ctx.db.get(Category, ctx.make_product().category_id).slug
    cells = dict.fromkeys(CSV_HEADER, "")
    cells.update(
        sku="SWEEP-CSV-1", name="Imported Tea", category_slug=slug, unit="500 g", moq="1",
        qty_step="1", price="50.00", gst_rate="5", stock_qty="24", is_active="true",
    )
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(CSV_HEADER)
    writer.writerow([cells[name] for name in CSV_HEADER])
    return buffer.getvalue().encode("utf-8")


@recipe("POST", "/admin/products/import")
def _product_import(ctx: Ctx) -> Outcome:
    response = ctx.act(
        "POST", "/admin/products/import?dry_run=false", content=_import_file(ctx),
        headers={"Content-Type": "text/csv"},
    )
    created = ctx.db.scalar(select(Product.id).where(Product.sku == "SWEEP-CSV-1"))
    return response, "product.import_create", None if created is None else str(created)


def _upload(ctx: Ctx, product: Product):
    return ctx.call(
        "POST", f"/admin/products/{product.id}/images", content=make_image((300, 200)),
        headers={"Content-Type": "image/jpeg"},
    )


@recipe("POST", "/admin/products/{product_id}/images")
def _image_add(ctx: Ctx) -> Outcome:
    product = ctx.make_product()
    response = ctx.act(
        "POST", f"/admin/products/{product.id}/images", content=make_image((300, 200)),
        headers={"Content-Type": "image/jpeg"},
    )
    return response, "product.image_add", str(product.id)


@recipe("PUT", "/admin/products/{product_id}/images/order")
def _image_reorder(ctx: Ctx) -> Outcome:
    product = ctx.make_product()
    first = _upload(ctx, product).json()["id"]
    second = _upload(ctx, product).json()["id"]
    response = ctx.act(
        "PUT", f"/admin/products/{product.id}/images/order",
        json={"image_ids": [second, first]},
    )
    return response, "product.image_reorder", str(product.id)


@recipe("DELETE", "/admin/products/{product_id}/images/{image_id}")
def _image_remove(ctx: Ctx) -> Outcome:
    product = ctx.make_product()
    image_id = _upload(ctx, product).json()["id"]
    response = ctx.act("DELETE", f"/admin/products/{product.id}/images/{image_id}")
    return response, "product.image_remove", str(product.id)


def _placed_order(ctx: Ctx, **fields):
    member = ctx.make_member()
    product = ctx.make_product(price=Decimal("100.00"))
    return ctx.make_order(member, [(product, 24)], **fields)


@recipe("POST", "/admin/orders/{order_id}/status")
def _order_status(ctx: Ctx) -> Outcome:
    order = _placed_order(ctx)
    response = ctx.act("POST", f"/admin/orders/{order.id}/status", json={"status": "confirmed"})
    return response, "order.status", str(order.id)


@recipe("POST", "/admin/orders/{order_id}/mark-paid")
def _order_mark_paid(ctx: Ctx) -> Outcome:
    order = _placed_order(ctx, status="confirmed")
    response = ctx.act(
        "POST", f"/admin/orders/{order.id}/mark-paid",
        json={"expected_payment_state": "pending", "note": "Bank transfer"},
    )
    return response, "payment.mark_paid", str(order.id)


@recipe("POST", "/admin/orders/{order_id}/mark-refunded")
def _order_mark_refunded(ctx: Ctx) -> Outcome:
    order = _placed_order(ctx, status="confirmed", payment_status="paid")
    ctx.db.add(paid_row(order))
    ctx.db.flush()
    response = ctx.act(
        "POST", f"/admin/orders/{order.id}/mark-refunded",
        json={"expected_payment_state": "paid", "note": "Refunded from the app"},
    )
    return response, "payment.mark_refunded", str(order.id)


def _banner(ctx: Ctx) -> str:
    response = ctx.call("POST", "/admin/promotions/banners", json={"title": "Sweep banner"})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _featured(ctx: Ctx) -> str:
    response = ctx.call(
        "POST", "/admin/promotions/featured",
        json={"product_id": str(ctx.make_product().id), "kind": "featured"},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


@recipe("POST", "/admin/promotions/banners")
def _banner_create(ctx: Ctx) -> Outcome:
    response = ctx.act("POST", "/admin/promotions/banners", json={"title": "Diwali offer"})
    return response, "banner.create", response.json().get("id")


@recipe("PATCH", "/admin/promotions/banners/{banner_id}")
def _banner_update(ctx: Ctx) -> Outcome:
    banner_id = _banner(ctx)
    response = ctx.act(
        "PATCH", f"/admin/promotions/banners/{banner_id}", json={"title": "New title"}
    )
    return response, "banner.update", banner_id


@recipe("PUT", "/admin/promotions/banners/{banner_id}/image")
def _banner_image(ctx: Ctx) -> Outcome:
    banner_id = _banner(ctx)
    response = ctx.act(
        "PUT", f"/admin/promotions/banners/{banner_id}/image", content=make_image((300, 150)),
        headers={"Content-Type": "image/jpeg"},
    )
    return response, "banner.image", banner_id


@recipe("DELETE", "/admin/promotions/banners/{banner_id}")
def _banner_delete(ctx: Ctx) -> Outcome:
    banner_id = _banner(ctx)
    response = ctx.act("DELETE", f"/admin/promotions/banners/{banner_id}")
    return response, "banner.delete", banner_id


@recipe("POST", "/admin/promotions/featured")
def _featured_create(ctx: Ctx) -> Outcome:
    response = ctx.act(
        "POST", "/admin/promotions/featured",
        json={"product_id": str(ctx.make_product().id), "kind": "featured"},
    )
    return response, "featured.create", response.json().get("id")


@recipe("PATCH", "/admin/promotions/featured/{featured_id}")
def _featured_update(ctx: Ctx) -> Outcome:
    featured_id = _featured(ctx)
    response = ctx.act(
        "PATCH", f"/admin/promotions/featured/{featured_id}", json={"discount_label": "7% OFF"}
    )
    return response, "featured.update", featured_id


@recipe("DELETE", "/admin/promotions/featured/{featured_id}")
def _featured_delete(ctx: Ctx) -> Outcome:
    featured_id = _featured(ctx)
    response = ctx.act("DELETE", f"/admin/promotions/featured/{featured_id}")
    return response, "featured.delete", featured_id


# ---- fixtures ---------------------------------------------------------------------------------


@pytest.fixture
def media_root(tmp_path):
    root = tmp_path / "media"
    root.mkdir()
    return root


@pytest.fixture
def app(make_app, db_session, media_root) -> FastAPI:
    application = make_app(DATABASE_URL=None, MEDIA_ROOT=media_root)
    application.dependency_overrides[get_db] = lambda: db_session
    return application


@pytest.fixture
def make_ctx(db_session, make_profile, make_token, local_auth_admin, make_member, make_product,
             make_order):
    def _make(application: FastAPI) -> Ctx:
        admin = make_profile(role="admin", username="the.owner")
        return Ctx(
            client=TestClient(application),
            db=db_session,
            admin=admin,
            headers={"Authorization": f"Bearer {make_token(admin.id)}"},
            auth_admin=local_auth_admin,
            make_member=make_member,
            make_product=make_product,
            make_order=make_order,
        )

    return _make


@pytest.fixture
def ctx(make_ctx, app) -> Ctx:
    return make_ctx(app)


# ---- the sweep --------------------------------------------------------------------------------


def test_the_walk_finds_the_mutating_admin_routes(app):
    """Guards against a vacuous walk: the planned 27 routes are there."""
    routes = mutating_admin_routes(app)
    assert len(routes) >= 27
    assert ("PUT", "/admin/settings") in routes
    assert ("POST", "/admin/orders/{order_id}/mark-refunded") in routes


def test_every_mutating_admin_route_has_a_recipe(app):
    assert registry_problems(mutating_admin_routes(app), RECIPES) == []


@pytest.mark.parametrize("route", sorted(RECIPES), ids=lambda route: f"{route[0]} {route[1]}")
def test_every_mutating_admin_route_writes_its_audit_row(ctx, route):
    problem = audit_problem(ctx, RECIPES[route](ctx))
    assert problem is None, f"{route[0]} {route[1]}: {problem}"


def test_a_csv_dry_run_writes_no_audit_row_and_changes_no_product(ctx):
    data = _import_file(ctx)
    ctx.before = set(ctx.db.scalars(select(AuditLog.id)))
    products = set(ctx.db.scalars(select(Product.id)))

    response = ctx.call(
        "POST", "/admin/products/import?dry_run=true", content=data,
        headers={"Content-Type": "text/csv"},
    )

    assert response.status_code == 200, response.text
    assert response.json()["valid"] is True
    assert response.json()["summary"]["create"] == 1
    assert ctx.new_rows() == []
    assert set(ctx.db.scalars(select(Product.id))) == products
    assert ctx.db.scalar(select(Product.id).where(Product.sku == "SWEEP-CSV-1")) is None


# ---- canary: the sweep must catch a route that does not audit ----------------------------------


def _canary_router() -> APIRouter:
    router = APIRouter(dependencies=[Depends(require_admin)])

    def writes_nothing() -> dict:
        return {"changed": True}

    def writes_for_another_entity(db: Session = Depends(get_db)) -> dict:
        audit.record(db, None, "settings.update", "business_settings", "another-entity")
        db.commit()
        return {"changed": True}

    router.add_api_route("/admin/zz-canary", writes_nothing, methods=["POST"])
    router.add_api_route(
        "/admin/zz-canary-elsewhere", writes_for_another_entity, methods=["POST"]
    )
    return router


def test_canary_a_mutating_admin_route_without_a_recipe_is_reported(app):
    assert registry_problems(mutating_admin_routes(app), RECIPES) == []
    app.include_router(_canary_router())

    problems = registry_problems(mutating_admin_routes(app), RECIPES)

    assert problems == [
        "no recipe for POST /admin/zz-canary",
        "no recipe for POST /admin/zz-canary-elsewhere",
    ]


def test_canary_a_registered_route_that_writes_no_audit_row_is_reported(app, make_ctx):
    app.include_router(_canary_router())
    ctx = make_ctx(app)

    def nothing(c: Ctx) -> Outcome:
        return c.act("POST", "/admin/zz-canary"), "settings.update", None

    def elsewhere(c: Ctx) -> Outcome:
        return c.act("POST", "/admin/zz-canary-elsewhere"), "settings.update", "the-entity"

    assert audit_problem(ctx, nothing(ctx)).startswith("no audit row 'settings.update'")
    # A row of the right action but for another entity does not satisfy the recipe either.
    assert audit_problem(ctx, elsewhere(ctx)).startswith("no audit row 'settings.update'")
    # With the entity left open the same row counts: the check is only as loose as the recipe.
    ctx.before = set(ctx.db.scalars(select(AuditLog.id)))
    response = ctx.call("POST", "/admin/zz-canary-elsewhere")
    assert audit_problem(ctx, (response, "settings.update", None)) is None
