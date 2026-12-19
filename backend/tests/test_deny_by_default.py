"""SEC-01 / SEC-02: no route is reachable without a login, every /admin route is admin-only.

The walkers iterate the routes of a freshly built app, so a route added later is covered
automatically. The canaries prove that each walker really fails on the mistake it guards.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import re

import pytest
from fastapi import APIRouter, Depends, FastAPI
from fastapi.routing import APIRoute, RouteContext, iter_route_contexts
from fastapi.testclient import TestClient
from starlette.routing import Route

from app.core.auth import authenticate, get_current_user, require_admin
from app.core.ratelimit import (
    enforce_account_request_rate_limit,
    enforce_payment_page_rate_limit,
    enforce_request_status_rate_limit,
)
from app.main import PUBLIC_ROUTES
from tests.fakes import InMemoryProfileRepository, add_profile, use_fake_repo

PLACEHOLDER_UUID = "00000000-0000-4000-8000-000000000000"
DOCS_PATHS = {"/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json"}
BODY_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
SKIPPED_METHODS = {"HEAD", "OPTIONS"}
WEBHOOK_SECRET = "whsec_test_secret"  # noqa: S105

# What each reviewed public route answers to a request with no token and an empty body (D-13).
# Everything not listed here must answer 401. The submit route has no database in these apps, so
# it gets as far as its database dependency: 503 db_unavailable. The two /pay routes behave the
# same way: they pass their limiter, then need the database the walker apps do not have.
PUBLIC_UNAUTHENTICATED_STATUS = {
    ("GET", "/health"): 200,
    ("POST", "/webhooks/razorpay"): 401,  # unsigned
    ("GET", "/account-requests/status"): 401,  # no status token
    ("POST", "/account-requests"): 503,  # passes its rate limiter, then needs the database
    ("GET", "/pay/{token}"): 503,  # passes its rate limiter, then needs the database
    ("POST", "/pay/{token}/confirm"): 503,  # passes its rate limiter, then needs the database
}

# Public routes that must depend on a rate limiter: the liveness probe and the webhook (which
# is authenticated by its HMAC signature) are the two that do not.
LIMITER_EXEMPT_PUBLIC = {("GET", "/health"), ("POST", "/webhooks/razorpay")}
ACCOUNT_REQUEST_LIMITERS = {
    ("POST", "/account-requests"): enforce_account_request_rate_limit,
    ("GET", "/account-requests/status"): enforce_request_status_rate_limit,
}
PAYMENT_PAGE_LIMITERS = {
    ("GET", "/pay/{token}"): enforce_payment_page_rate_limit,
    ("POST", "/pay/{token}/confirm"): enforce_payment_page_rate_limit,
}
LIMITERS = frozenset(ACCOUNT_REQUEST_LIMITERS.values()) | frozenset(PAYMENT_PAGE_LIMITERS.values())

PRODUCTION = {
    "ENV": "production",
    "AUTH_MODE": "supabase",
    "SUPABASE_URL": "https://example.supabase.co",
    "SUPABASE_SERVICE_ROLE_KEY": "dummy",
    "ADMIN_ORIGIN": "https://admin.example.com",
}


# ---- walker helpers ---------------------------------------------------------------------


def _fill(path: str) -> str:
    return re.sub(r"\{[^}]+\}", PLACEHOLDER_UUID, path)


def _contexts(app: FastAPI) -> list[RouteContext]:
    """Every route of the app, with routers included through ``include_router`` resolved.

    FastAPI 0.165 keeps included routers lazy (``app.routes`` holds opaque ``_IncludedRouter``
    entries), so a plain ``app.routes`` walk would silently see none of them.
    """
    return list(iter_route_contexts(app.routes))


def _api_routes(app: FastAPI) -> list[RouteContext]:
    return [ctx for ctx in _contexts(app) if isinstance(ctx.original_route, APIRoute)]


def _methods(route: RouteContext) -> list[str]:
    return sorted(m for m in route.methods if m not in SKIPPED_METHODS)


def _request(client: TestClient, method: str, path: str, token: str | None = None):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    kwargs = {"json": {}} if method in BODY_METHODS else {}
    return client.request(method, _fill(path), headers=headers, **kwargs)


def find_open_routes(app: FastAPI) -> list[str]:
    """Routes that answer a request without a token, other than the reviewed public ones."""
    client = TestClient(app, raise_server_exceptions=False)
    problems: list[str] = []
    for route in _contexts(app):
        if isinstance(route.original_route, APIRoute):
            for method in _methods(route):
                response = _request(client, method, route.path)
                expected = PUBLIC_UNAUTHENTICATED_STATUS.get((method, route.path), 401)
                ok = response.status_code == expected
                if not ok:
                    problems.append(f"{method} {route.path} -> {response.status_code}")
        elif isinstance(route.original_route, Route) and route.path in DOCS_PATHS:
            continue  # FastAPI's own docs routes; the hardening tests prove them absent
        else:
            name = type(route.original_route).__name__
            problems.append(f"{name} {route.path} is not an API route")
    return problems


def flattened_calls(route: RouteContext) -> set:
    calls: set = set()

    def walk(dependant) -> None:
        for sub in dependant.dependencies:
            calls.add(sub.call)
            walk(sub)

    walk(route.dependant)
    return calls


def routes_missing(app: FastAPI, dependency, predicate) -> list[str]:
    """API routes selected by ``predicate`` whose dependency tree lacks ``dependency``."""
    return [
        f"{','.join(_methods(route))} {route.path}"
        for route in _api_routes(app)
        if predicate(route) and dependency not in flattened_calls(route)
    ]


def _is_public(route: RouteContext) -> bool:
    return all((m, route.path) in PUBLIC_ROUTES for m in _methods(route))


def public_routes_without_limiter(app: FastAPI, public=None) -> list[str]:
    """Public routes (other than the liveness probe and the signed webhook) that do not depend
    on one of the rate limiters. ``public`` lets a canary widen the set."""
    public = PUBLIC_ROUTES if public is None else public
    problems = []
    for route in _api_routes(app):
        for method in _methods(route):
            key = (method, route.path)
            if key in public and key not in LIMITER_EXEMPT_PUBLIC:
                if not (LIMITERS & flattened_calls(route)):
                    problems.append(f"{method} {route.path}")
    return problems


def _is_admin_path(route: RouteContext) -> bool:
    return route.path.startswith("/admin")


def _is_password_change(route: RouteContext) -> bool:
    """POST /me/password: the one authenticated route that must work during a temporary password."""
    return _methods(route) == ["POST"] and route.path == "/me/password"


def _is_gated(route: RouteContext) -> bool:
    return not _is_public(route) and not _is_password_change(route)


def routes_open_to_must_change(app: FastAPI, token: str) -> list[str]:
    """Every gated route must refuse a temporary-password holder: 403 password_change_required."""
    client = TestClient(app, raise_server_exceptions=False)
    problems: list[str] = []
    gated = [route for route in _api_routes(app) if _is_gated(route)]
    if not gated:
        problems.append("no gated route exists, the walk would be empty")
    for route in gated:
        for method in _methods(route):
            response = _request(client, method, route.path, token)
            try:
                code = response.json().get("code")
            except ValueError:
                code = None
            if response.status_code != 403 or code != "password_change_required":
                problems.append(f"{method} {route.path} -> {response.status_code} {code}")
    return problems


def admin_routes_not_forbidden(app: FastAPI, member_token: str) -> list[str]:
    """Every /admin route must answer a member with 403 admin_required.

    Also run with a member who still holds a temporary password: the role check must win over
    the must-change gate, or the admin panel would send that member to its password screen.
    """
    client = TestClient(app, raise_server_exceptions=False)
    problems: list[str] = []
    admin_routes = [route for route in _api_routes(app) if _is_admin_path(route)]
    if not admin_routes:
        problems.append("no /admin route exists, the walk would be empty")
    for route in admin_routes:
        for method in _methods(route):
            response = _request(client, method, route.path, member_token)
            try:
                code = response.json().get("code")
            except ValueError:
                code = None
            if response.status_code != 403 or code != "admin_required":
                problems.append(f"{method} {route.path} -> {response.status_code} {code}")
    return problems


# ---- fixtures ---------------------------------------------------------------------------


@pytest.fixture
def repo():
    return InMemoryProfileRepository()


@pytest.fixture
def member_id(repo):
    return add_profile(repo, username="ramesh")


@pytest.fixture
def admin_id(repo):
    return add_profile(repo, username="owner", role="admin")


@pytest.fixture
def member_token(make_token, member_id):
    return make_token(member_id)


@pytest.fixture
def must_change_token(make_token, repo):
    """A token for an admin who still holds a temporary password."""
    user_id = add_profile(repo, username="newadmin", role="admin", must_change_password=True)
    return make_token(user_id)


@pytest.fixture
def must_change_member_token(make_token, repo):
    """A token for a member who still holds a temporary password."""
    user_id = add_profile(repo, username="newmember", must_change_password=True)
    return make_token(user_id)


@pytest.fixture
def build(make_app, repo):
    def _build(**overrides) -> FastAPI:
        app = make_app(RAZORPAY_WEBHOOK_SECRET=WEBHOOK_SECRET, **overrides)
        use_fake_repo(app, repo)
        return app

    return _build


@pytest.fixture(params=["development", "production"])
def app(request, build):
    if request.param == "production":
        return build(**PRODUCTION)
    return build(ENV="development")


# ---- the public set ---------------------------------------------------------------------


def test_public_routes_are_exactly_the_six_reviewed_routes():
    assert PUBLIC_ROUTES == {
        ("GET", "/health"),
        ("POST", "/webhooks/razorpay"),
        ("POST", "/account-requests"),
        ("GET", "/account-requests/status"),
        ("GET", "/pay/{token}"),
        ("POST", "/pay/{token}/confirm"),
    }
    assert len(PUBLIC_ROUTES) == 6
    assert set(PUBLIC_UNAUTHENTICATED_STATUS) == PUBLIC_ROUTES


def test_the_walkers_see_every_known_route(app):
    """Guards against a vacuous walk (for example included routers not being resolved)."""
    seen = {(m, r.path) for r in _api_routes(app) for m in _methods(r)}
    assert seen >= {
        ("GET", "/health"),
        ("POST", "/webhooks/razorpay"),
        ("GET", "/me"),
        ("POST", "/me/password"),
        ("GET", "/admin/session"),
        ("GET", "/cart"),
        ("POST", "/orders"),
        ("GET", "/home"),
        ("PUT", "/me/device"),
        ("GET", "/admin/orders"),
        ("GET", "/admin/account-requests"),
        ("POST", "/admin/account-requests/{request_id}/approve"),
        ("POST", "/admin/account-requests/{request_id}/reject"),
        ("POST", "/account-requests"),
        ("GET", "/account-requests/status"),
        ("GET", "/pay/{token}"),
        ("POST", "/pay/{token}/confirm"),
        ("POST", "/orders/{order_id}/payment-session"),
        ("GET", "/me/notifications"),
        ("GET", "/me/notifications/unread-count"),
        ("POST", "/me/notifications/read"),
    }


def test_the_open_set_of_a_real_app_equals_public_routes(app):
    open_set = {
        (method, route.path) for route in _api_routes(app) for method in _methods(route)
        if (method, route.path) in PUBLIC_ROUTES
    }
    assert open_set == PUBLIC_ROUTES


# ---- walkers over the real app ----------------------------------------------------------


def test_no_route_answers_without_a_token(app):
    assert find_open_routes(app) == []


def test_every_non_public_route_depends_on_authenticate(app):
    assert routes_missing(app, authenticate, lambda r: not _is_public(r)) == []


def test_every_account_request_route_depends_on_its_rate_limiter(app):
    """D-13: the limiter is a dependency of each route, and the first one, so it runs before
    anything that reads the database or the body."""
    found = {}
    for route in _api_routes(app):
        for method in _methods(route):
            if (method, route.path) in ACCOUNT_REQUEST_LIMITERS:
                found[(method, route.path)] = route
    assert set(found) == set(ACCOUNT_REQUEST_LIMITERS)
    for key, limiter in ACCOUNT_REQUEST_LIMITERS.items():
        assert limiter in flattened_calls(found[key]), key
        assert found[key].dependant.dependencies[0].call is limiter, key
    assert public_routes_without_limiter(app) == []


def test_every_payment_page_route_has_its_rate_limiter_first(app):
    """The member's checkout page and its confirm call: the limiter runs before the database, the
    body and the signature check (T-04-25)."""
    found = {}
    for route in _api_routes(app):
        for method in _methods(route):
            if (method, route.path) in PAYMENT_PAGE_LIMITERS:
                found[(method, route.path)] = route
    assert set(found) == set(PAYMENT_PAGE_LIMITERS)
    for key, limiter in PAYMENT_PAGE_LIMITERS.items():
        assert found[key].dependant.dependencies[0].call is limiter, key
    assert public_routes_without_limiter(app) == []


def test_no_public_route_depends_on_authenticate(app):
    """A public route must not be quietly authenticated: it would then be public on paper only."""
    assert [
        f"{','.join(_methods(route))} {route.path}"
        for route in _api_routes(app)
        if _is_public(route) and authenticate in flattened_calls(route)
    ] == []


def test_every_route_except_password_change_depends_on_get_current_user(app):
    """Phase 1 advisory: the must-change gate is proven over every route, not just /admin."""
    assert routes_missing(app, get_current_user, _is_gated) == []


def test_a_temporary_password_holder_is_refused_everywhere_else(app, must_change_token):
    assert routes_open_to_must_change(app, must_change_token) == []


def test_password_change_is_the_only_authenticate_only_route(app):
    exempt = [
        f"{','.join(_methods(route))} {route.path}"
        for route in _api_routes(app)
        if not _is_public(route) and get_current_user not in flattened_calls(route)
    ]
    assert exempt == ["POST /me/password"]


def test_every_admin_route_depends_on_require_admin(app):
    assert routes_missing(app, require_admin, _is_admin_path) == []


def test_a_member_token_is_refused_on_every_admin_route(app, member_token):
    assert admin_routes_not_forbidden(app, member_token) == []


def test_a_must_change_member_is_refused_as_non_admin_on_every_admin_route(
    app, must_change_member_token
):
    """UAT item 7: role before password state on /admin, including GET /admin/session."""
    assert admin_routes_not_forbidden(app, must_change_member_token) == []


def test_a_must_change_member_is_still_held_at_the_gate_off_admin(
    app, must_change_member_token
):
    """Outside /admin the must-change gate is unchanged for members."""
    client = TestClient(app, raise_server_exceptions=False)
    problems = []
    for route in _api_routes(app):
        if not _is_gated(route) or _is_admin_path(route):
            continue
        for method in _methods(route):
            response = _request(client, method, route.path, must_change_member_token)
            code = response.json().get("code")
            if response.status_code != 403 or code != "password_change_required":
                problems.append(f"{method} {route.path} -> {response.status_code} {code}")
    assert problems == []


def test_there_is_at_least_one_admin_route(app):
    assert any(_is_admin_path(route) for route in _api_routes(app))


# ---- canaries: the walkers must catch mistakes -------------------------------------------


def test_canary_a_unprotected_admin_route_is_caught_by_every_check(build, member_token):
    app = build(ENV="development")
    app.add_api_route("/admin/canary-open", lambda: {"open": True}, methods=["GET"])

    assert any("/admin/canary-open" in p for p in find_open_routes(app))
    assert routes_missing(app, authenticate, lambda r: not _is_public(r)) == [
        "GET /admin/canary-open"
    ]
    assert routes_missing(app, require_admin, _is_admin_path) == ["GET /admin/canary-open"]
    assert any("/admin/canary-open" in p for p in admin_routes_not_forbidden(app, member_token))


def test_canary_b_member_only_admin_route_is_caught_by_the_admin_checks(build, member_token):
    app = build(ENV="development")
    sneaky = APIRouter(dependencies=[Depends(get_current_user)])
    sneaky.add_api_route("/admin/canary-member-only", lambda: {"ok": True}, methods=["GET"])
    app.include_router(sneaky)

    # Authenticated, so the no-token walker and the authenticate check are satisfied ...
    assert find_open_routes(app) == []
    assert routes_missing(app, authenticate, lambda r: not _is_public(r)) == []
    # ... but it is not admin-only, and both admin checks say so.
    assert routes_missing(app, require_admin, _is_admin_path) == [
        "GET /admin/canary-member-only"
    ]
    assert any(
        "/admin/canary-member-only" in p for p in admin_routes_not_forbidden(app, member_token)
    )


def test_canary_must_change_gate_before_the_role_check_is_caught(
    build, member_token, must_change_member_token
):
    """The Phase 2 bug: an /admin route behind get_current_user first, then require_admin."""
    app = build(ENV="development")
    wrong_order = APIRouter(dependencies=[Depends(get_current_user)])
    wrong_order.add_api_route(
        "/admin/canary-gate-order",
        lambda: {"ok": True},
        methods=["GET"],
        dependencies=[Depends(require_admin)],
    )
    app.include_router(wrong_order)

    # It depends on require_admin and refuses a plain member, so the older checks pass ...
    assert routes_missing(app, require_admin, _is_admin_path) == []
    assert admin_routes_not_forbidden(app, member_token) == []
    # ... but a temporary-password member is told to change the password, and the walk says so.
    assert admin_routes_not_forbidden(app, must_change_member_token) == [
        "GET /admin/canary-gate-order -> 403 password_change_required"
    ]


def test_canary_authenticate_only_route_is_caught_by_the_must_change_checks(
    build, must_change_token
):
    app = build(ENV="development")
    sneaky = APIRouter(dependencies=[Depends(authenticate)])
    sneaky.add_api_route("/canary-authenticate-only", lambda: {"ok": True}, methods=["GET"])
    app.include_router(sneaky)

    # Authenticated, so the no-token walker and the authenticate check are satisfied ...
    assert find_open_routes(app) == []
    assert routes_missing(app, authenticate, lambda r: not _is_public(r)) == []
    # ... but a temporary-password holder gets through, and both must-change checks say so.
    assert routes_missing(app, get_current_user, _is_gated) == ["GET /canary-authenticate-only"]
    assert any(
        "/canary-authenticate-only" in p for p in routes_open_to_must_change(app, must_change_token)
    )


def test_canary_a_non_admin_open_route_is_caught(build):
    app = build(ENV="development")
    app.add_api_route("/orders-oops", lambda: {"open": True}, methods=["GET"])
    assert any("/orders-oops" in p for p in find_open_routes(app))
    assert routes_missing(app, authenticate, lambda r: not _is_public(r)) == ["GET /orders-oops"]


def test_canary_a_public_route_without_a_limiter_is_caught(build):
    app = build(ENV="development")
    app.add_api_route("/canary-public", lambda: {"open": True}, methods=["GET"])
    widened = PUBLIC_ROUTES | {("GET", "/canary-public")}

    assert public_routes_without_limiter(app) == []  # not in the reviewed set: not its business
    assert public_routes_without_limiter(app, widened) == ["GET /canary-public"]
    # The two walkers that find an unreviewed open route report it as well.
    assert any("/canary-public" in p for p in find_open_routes(app))


def test_canary_a_public_route_that_only_has_the_wrong_dependency_is_caught(build):
    app = build(ENV="development")
    sneaky = APIRouter(dependencies=[Depends(get_current_user)])
    sneaky.add_api_route("/canary-public-auth", lambda: {"ok": True}, methods=["GET"])
    app.include_router(sneaky)
    widened = PUBLIC_ROUTES | {("GET", "/canary-public-auth")}

    assert public_routes_without_limiter(app, widened) == ["GET /canary-public-auth"]


def test_a_mounted_sub_application_is_reported(build):
    app = build(ENV="development")
    app.mount("/static-oops", FastAPI())
    assert any("Mount" in p for p in find_open_routes(app))


def test_admin_walker_reports_an_empty_admin_route_set(make_app, member_token):
    bare = FastAPI()
    assert admin_routes_not_forbidden(bare, member_token) != []


# ---- admin gate -------------------------------------------------------------------------


def test_admin_reads_the_admin_session(build, repo, make_token):
    admin_id = add_profile(repo, username="owner", role="admin")
    client = TestClient(build(ENV="development"))
    token = make_token(admin_id)
    response = client.get("/admin/session", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert response.json() == {"user_id": str(admin_id), "username": "owner", "role": "admin"}


def test_admin_who_must_change_password_is_refused(build, repo, make_token):
    admin_id = add_profile(repo, username="owner", role="admin", must_change_password=True)
    client = TestClient(build(ENV="development"))
    token = make_token(admin_id)
    response = client.get("/admin/session", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 403
    assert response.json()["code"] == "password_change_required"


def test_inactive_admin_is_refused(build, repo, make_token):
    admin_id = add_profile(repo, username="owner", role="admin", is_active=False)
    client = TestClient(build(ENV="development"))
    token = make_token(admin_id)
    response = client.get("/admin/session", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 403
    assert response.json()["code"] == "account_inactive"


def test_admin_session_without_a_token_is_401(build):
    response = TestClient(build(ENV="development")).get("/admin/session")
    assert response.status_code == 401


def test_member_with_a_temporary_password_is_refused_on_admin_session(
    build, must_change_member_token
):
    response = TestClient(build(ENV="development")).get(
        "/admin/session", headers={"Authorization": f"Bearer {must_change_member_token}"}
    )
    assert response.status_code == 403
    assert response.json() == {"detail": "Admin access required", "code": "admin_required"}


def test_member_is_refused_on_admin_session(build, member_token):
    response = TestClient(build(ENV="development")).get(
        "/admin/session", headers={"Authorization": f"Bearer {member_token}"}
    )
    assert response.status_code == 403
    assert response.json() == {"detail": "Admin access required", "code": "admin_required"}


# ---- webhook ----------------------------------------------------------------------------

MiB = 1_048_576


def _sign(body: bytes, secret: str = WEBHOOK_SECRET) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def test_webhook_without_a_signature_is_401(build):
    response = TestClient(build(ENV="development")).post("/webhooks/razorpay", content=b"{}")
    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid signature", "code": "invalid_signature"}


def test_webhook_with_a_wrong_signature_is_401(build):
    body = b'{"event":"payment.captured"}'
    response = TestClient(build(ENV="development")).post(
        "/webhooks/razorpay",
        content=body,
        headers={"X-Razorpay-Signature": _sign(body, "another-secret")},
    )
    assert response.status_code == 401
    assert response.json()["code"] == "invalid_signature"


def test_webhook_with_a_signature_for_other_bytes_is_401(build):
    response = TestClient(build(ENV="development")).post(
        "/webhooks/razorpay",
        content=b'{"event":"payment.captured"}',
        headers={"X-Razorpay-Signature": _sign(b'{"event":"payment.failed"}')},
    )
    assert response.status_code == 401


@pytest.mark.parametrize(
    "signature",
    [bytes([0xE9]) + b"abc", bytes([0xE9]) * 64, bytes([0xFF]) + b"0" * 63],
)
def test_webhook_with_a_non_ascii_signature_is_401_not_500(build, signature, caplog):
    body = b'{"event":"payment.captured"}'
    client = TestClient(build(ENV="development"), raise_server_exceptions=False)
    with caplog.at_level("ERROR"):
        response = client.post(
            "/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": signature}
        )
    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid signature", "code": "invalid_signature"}
    assert not [r for r in caplog.records if r.levelname == "ERROR"]  # no traceback flood


def test_webhook_secret_unset_fails_closed_even_with_a_signature(make_app, repo):
    app = make_app(ENV="development")  # RAZORPAY_WEBHOOK_SECRET not set
    use_fake_repo(app, repo)
    body = b"{}"
    for secret in ("", "x", WEBHOOK_SECRET):
        response = TestClient(app).post(
            "/webhooks/razorpay",
            content=body,
            headers={"X-Razorpay-Signature": _sign(body, secret)},
        )
        assert response.status_code == 401


def test_webhook_with_the_correct_signature_needs_the_database(build):
    # A verified delivery that cannot be stored must make Razorpay retry (D-03): with no database
    # the answer is 503 db_unavailable, never 401 (signature fine) and never a silent 200.
    body = b'{"event":"payment.captured","payload":{}}'
    response = TestClient(build(ENV="development")).post(
        "/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": _sign(body)}
    )
    assert response.status_code == 503
    assert response.json() == {"detail": "Database not configured", "code": "db_unavailable"}


def test_webhook_content_length_above_1_mib_is_413(build):
    body = b"x" * (MiB + 1)
    response = TestClient(build(ENV="development")).post(
        "/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": _sign(body)}
    )
    assert response.status_code == 413
    assert response.json() == {"detail": "Payload too large", "code": "payload_too_large"}


def test_webhook_body_of_exactly_1_mib_is_read(build):
    body = b"x" * MiB
    response = TestClient(build(ENV="development")).post(
        "/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": _sign(body)}
    )
    # Read in full and verified (not 413, not 401); it then reaches the database dependency.
    assert response.status_code == 503
    assert response.json()["code"] == "db_unavailable"


def test_webhook_chunked_body_above_1_mib_is_413(build):
    def chunks():
        for _ in range(3):
            yield b"x" * 600_000

    response = TestClient(build(ENV="development")).post(
        "/webhooks/razorpay", content=chunks(), headers={"X-Razorpay-Signature": "00"}
    )
    assert response.status_code == 413


def _call_asgi(app, headers: list[tuple[bytes, bytes]], receive) -> tuple[int, bytes]:
    sent: list[dict] = []

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "path": "/webhooks/razorpay",
        "raw_path": b"/webhooks/razorpay",
        "query_string": b"",
        "root_path": "",
        "scheme": "http",
        "headers": headers,
        "client": ("203.0.113.9", 4000),
        "server": ("testserver", 80),
    }
    asyncio.run(app(scope, receive, send))
    status = next(m["status"] for m in sent if m["type"] == "http.response.start")
    body = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
    return status, body


def test_webhook_rejects_an_oversized_content_length_before_reading(build):
    calls = []

    async def receive():
        calls.append(1)
        raise AssertionError("the body must not be read")

    status, _ = _call_asgi(
        build(ENV="development"),
        [(b"content-length", str(MiB + 1).encode()), (b"host", b"testserver")],
        receive,
    )
    assert status == 413
    assert calls == []


def test_webhook_rejects_a_malformed_content_length_before_reading(build):
    async def receive():
        raise AssertionError("the body must not be read")

    status, _ = _call_asgi(
        build(ENV="development"),
        [(b"content-length", b"not-a-number"), (b"host", b"testserver")],
        receive,
    )
    assert status == 413


def test_webhook_stops_reading_a_stream_once_it_passes_1_mib(build):
    calls = []

    async def receive():
        calls.append(1)
        return {"type": "http.request", "body": b"x" * 400_000, "more_body": True}

    status, _ = _call_asgi(build(ENV="development"), [(b"host", b"testserver")], receive)
    assert status == 413
    assert len(calls) == 3  # 400 KB x 3 passes 1 MiB; never an unbounded read
