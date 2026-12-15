"""The audit log: the checked list of codes, the runtime guard and the read-only browse API
(ADM-03, D-19, T-04-70 to T-04-75) on a real test_ schema.
"""

from __future__ import annotations

import ast
import uuid
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.routing import iter_route_contexts

from app.models import AuditLog, Category, FeaturedProduct, Promotion
from app.services import audit
from app.services.audit_actions import AUDIT_ACTIONS, AUDIT_ENTITY_TYPES
from app.services.orders import IST

BACKEND = Path(__file__).resolve().parents[1]
WALKED_DIRS = ("app", "scripts")

# The 25 codes that existed before Phase 4, and the 23 that Phase 4 added.
PHASE_4_CODES = {
    "payment.paid",
    "payment.late",
    "payment.duplicate",
    "payment.failed",
    "payment.amount_mismatch",
    "payment.mark_paid",
    "payment.mark_refunded",
    "payment.refunded",
    "payment.refund_partial",
    "invoice.issue",
    "invoice.seller_filled",
    "order.expire",
    "member.credit_on",
    "member.credit_off",
    "banner.create",
    "banner.update",
    "banner.image",
    "banner.show",
    "banner.hide",
    "banner.delete",
    "featured.create",
    "featured.update",
    "featured.show",
    "featured.hide",
    "featured.delete",
}


# ---- the source walk (no database) --------------------------------------------------------------


def _literals(node: ast.expr, function: ast.AST | None) -> set[str] | None:
    """Every string the expression can be, or ``None`` when it cannot be read from the source."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return {node.value}
    if isinstance(node, ast.IfExp):
        body, orelse = _literals(node.body, function), _literals(node.orelse, function)
        return None if body is None or orelse is None else body | orelse
    if isinstance(node, ast.Name) and function is not None:
        found: set[str] = set()
        for assigned in _assigned_values(function, node.id):
            values = _literals(assigned, function)
            if values is None:
                return None
            found |= values
        return found or None
    return None


def _assigned_values(function: ast.AST, name: str) -> list[ast.expr]:
    values: list[ast.expr] = []
    for node in ast.walk(function):
        if not isinstance(node, ast.Assign):
            continue
        for target in node.targets:
            if isinstance(target, ast.Name) and target.id == name:
                values.append(node.value)
            elif (
                isinstance(target, ast.Tuple)
                and isinstance(node.value, ast.Tuple)
                and len(target.elts) == len(node.value.elts)
            ):
                for element, value in zip(target.elts, node.value.elts, strict=True):
                    if isinstance(element, ast.Name) and element.id == name:
                        values.append(value)
    return values


def _is_audit_call(call: ast.Call) -> str | None:
    """``"record"`` for ``audit.record(...)``, ``"row"`` for ``_audit_row(...)``, else ``None``."""
    func = call.func
    if (
        isinstance(func, ast.Attribute)
        and func.attr == "record"
        and isinstance(func.value, ast.Name)
        and func.value.id == "audit"
    ):
        return "record"
    if isinstance(func, ast.Name) and func.id == "_audit_row":
        return "row"
    return None


def audit_codes_in_source(source: str) -> list[tuple[int, set[str] | None, bool]]:
    """``(line, codes, forwarder)`` for each audit call. ``codes`` is ``None`` when the action
    is not a literal; ``forwarder`` is true inside ``_audit_row``, which forwards its argument."""
    tree = ast.parse(source)
    found: list[tuple[int, set[str] | None, bool]] = []

    def visit(node: ast.AST, function: ast.AST | None) -> None:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            function = node
        if isinstance(node, ast.Call) and _is_audit_call(node):
            action = None
            if len(node.args) > 2:
                action = node.args[2]
            else:
                action = next((k.value for k in node.keywords if k.arg == "action"), None)
            forwarder = isinstance(function, ast.FunctionDef) and function.name == "_audit_row"
            codes = _literals(action, function) if action is not None else None
            found.append((node.lineno, codes, forwarder))
        for child in ast.iter_child_nodes(node):
            visit(child, function)

    visit(tree, None)
    return found


def test_every_audit_call_in_the_source_uses_a_listed_code():
    codes_seen: set[str] = set()
    problems: list[str] = []
    for folder in WALKED_DIRS:
        for path in sorted((BACKEND / folder).rglob("*.py")):
            source = path.read_text(encoding="utf-8")
            if "audit" not in source:
                continue
            for line, codes, forwarder in audit_codes_in_source(source):
                where = f"{path.relative_to(BACKEND)}:{line}"
                if codes is None:
                    if not forwarder:  # only _audit_row may pass an action through a variable
                        problems.append(f"{where}: the audit action is not a string literal")
                    continue
                codes_seen |= codes
                problems.extend(
                    f"{where}: {code!r} is not in AUDIT_ACTIONS"
                    for code in sorted(codes - AUDIT_ACTIONS)
                )
    assert not problems, "\n".join(problems)
    assert len(codes_seen) >= 25, f"the walk found only {len(codes_seen)} codes: it is not walking"


def test_the_walk_catches_an_unlisted_code_and_a_hidden_action():
    snippet = (
        "from app.services import audit\n"
        "def good(db):\n"
        "    action = 'order.status' if db else 'order.cancel'\n"
        "    audit.record(db, None, action, 'order', None)\n"
        "def bad(db):\n"
        "    audit.record(db, None, 'made.up', 'order', None)\n"
        "def hidden(db, name):\n"
        "    audit.record(db, None, name, 'order', None)\n"
        "def _audit_row(db, actor, action, product):\n"
        "    audit.record(db, actor, action, 'product', None)\n"
        "def caller(db):\n"
        "    _audit_row(db, None, 'product.import_create', None)\n"
    )

    found = {line: (codes, forwarder) for line, codes, forwarder in audit_codes_in_source(snippet)}

    assert found[4] == ({"order.status", "order.cancel"}, False)
    assert found[6] == ({"made.up"}, False)
    assert found[8] == (None, False)  # not a literal, and not inside the forwarder
    assert found[10] == (None, True)  # the forwarder is the one allowed exception
    assert found[12] == ({"product.import_create"}, False)


def test_the_list_holds_the_25_old_codes_and_the_phase_4_codes():
    assert len(AUDIT_ACTIONS) == 50
    assert PHASE_4_CODES <= AUDIT_ACTIONS
    assert len(AUDIT_ACTIONS - PHASE_4_CODES) == 25
    assert AUDIT_ENTITY_TYPES == (
        "order",
        "payment",
        "invoice",
        "product",
        "category",
        "profile",
        "account_request",
        "banner",
        "featured_product",
        "business_settings",
    )


# ---- the runtime guard --------------------------------------------------------------------------


@pytest.mark.db
def test_record_refuses_an_unknown_action_and_accepts_a_listed_one(db_session):
    with pytest.raises(ValueError, match="unknown audit action"):
        audit.record(db_session, None, "made.up", "order", None, {})

    entry = audit.record(db_session, None, "order.status", "order", None, {"to": "packed"})

    assert entry.action == "order.status"
    assert entry.details == {"to": "packed"}


# ---- the browse API -----------------------------------------------------------------------------

@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def staff(make_profile):
    return make_profile(role="admin", username="aarav")


@pytest.fixture
def admin_headers(admin, member_headers):
    return member_headers(admin)


def add_entry(
    db_session,
    *,
    actor=None,
    action="order.status",
    entity_type="order",
    entity_id=None,
    details=None,
    created_at=None,
) -> AuditLog:
    row = AuditLog(
        actor_id=actor.id if actor is not None else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        details=details or {},
        created_at=created_at or datetime.now(IST),
    )
    db_session.add(row)
    db_session.flush()
    return row


def get_log(client, headers, **params):
    return client.get("/admin/audit-log", params=params, headers=headers)


@pytest.mark.db
def test_the_log_lists_every_entry_newest_first_with_actor_and_label(
    db_client, db_session, admin, staff, admin_headers, make_member, make_order, make_product
):
    member = make_member()
    product = make_product(name="Premium Tea", unit="250 g", price=Decimal("100.00"))
    order = make_order(member, [(product, 12)])
    now = datetime.now(IST)
    oldest = add_entry(
        db_session, actor=admin, action="order.status", entity_id=order.id,
        details={"from": "placed", "to": "confirmed"}, created_at=now - timedelta(hours=3),
    )
    middle = add_entry(
        db_session, actor=staff, action="product.update", entity_type="product",
        entity_id=product.id, created_at=now - timedelta(hours=2),
    )
    newest = add_entry(
        db_session, actor=None, action="payment.paid", entity_type="payment",
        entity_id=order.id, details={"order_no": order.order_no},
        created_at=now - timedelta(hours=1),
    )

    response = get_log(db_client, admin_headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["page_size"] == 25
    assert body["total"] == 3
    listed = [item["id"] for item in body["items"]]
    assert listed == [str(newest.id), str(middle.id), str(oldest.id)]
    system, by_staff, by_owner = body["items"]
    assert system["actor_id"] is None and system["actor_username"] is None
    assert system["entity_label"] == order.order_no and system["entity_exists"] is True
    assert system["details"] == {"order_no": order.order_no}
    assert by_staff["actor_username"] == "aarav"
    assert by_staff["entity_label"] == "Premium Tea 250 g"
    assert by_owner["actor_username"] == "owner"
    assert by_owner["entity_label"] == order.order_no
    assert by_owner["details"] == {"from": "placed", "to": "confirmed"}
    assert set(by_owner) == {
        "id", "created_at", "actor_id", "actor_username", "action", "entity_type",
        "entity_id", "entity_label", "entity_exists", "details",
    }  # fmt: skip


@pytest.mark.db
def test_the_oldest_first_sort_and_paging(db_client, db_session, admin, admin_headers):
    now = datetime.now(IST)
    rows = [
        add_entry(db_session, actor=admin, created_at=now - timedelta(minutes=index))
        for index in range(26)
    ]

    first = get_log(db_client, admin_headers).json()
    second = get_log(db_client, admin_headers, page=2).json()
    oldest_first = get_log(db_client, admin_headers, sort="created_at").json()

    assert first["total"] == 26
    assert len(first["items"]) == 25
    assert [item["id"] for item in second["items"]] == [str(rows[25].id)]
    assert oldest_first["items"][0]["id"] == str(rows[25].id)
    assert get_log(db_client, admin_headers, sort="id").status_code == 422


@pytest.mark.db
def test_filters_by_actor_action_and_entity_type(
    db_client, db_session, admin, staff, admin_headers, make_member, make_order, make_product
):
    member = make_member()
    product = make_product()
    order = make_order(member, [(product, 12)])
    by_owner = add_entry(db_session, actor=admin, action="order.status", entity_id=order.id)
    by_staff = add_entry(
        db_session, actor=staff, action="product.update", entity_type="product",
        entity_id=product.id,
    )
    by_system = add_entry(
        db_session, actor=None, action="payment.paid", entity_type="payment", entity_id=order.id
    )

    def ids(**params) -> list[str]:
        response = get_log(db_client, admin_headers, **params)
        assert response.status_code == 200, response.text
        return [item["id"] for item in response.json()["items"]]

    assert ids(actor=str(staff.id)) == [str(by_staff.id)]
    assert ids(actor="system") == [str(by_system.id)]
    assert ids(action="order.status") == [str(by_owner.id)]
    assert ids(entity_type="product") == [str(by_staff.id)]
    assert ids(actor=str(admin.id), entity_type="payment") == []
    system_row = get_log(db_client, admin_headers, actor="system").json()["items"][0]
    assert system_row["actor_username"] is None
    assert get_log(db_client, admin_headers, entity_type="nonsense").status_code == 422
    assert get_log(db_client, admin_headers, actor="not-a-user").status_code == 422
    assert get_log(db_client, admin_headers, action="x" * 65).status_code == 422


@pytest.mark.db
def test_the_india_date_range_is_inclusive_and_a_reversed_range_is_refused(
    db_client, db_session, admin, admin_headers
):
    late_that_day = add_entry(
        db_session, actor=admin, created_at=datetime(2026, 3, 10, 23, 59, tzinfo=IST)
    )
    next_midnight = add_entry(
        db_session, actor=admin, created_at=datetime(2026, 3, 11, 0, 0, tzinfo=IST)
    )
    first_minute = add_entry(
        db_session, actor=admin, created_at=datetime(2026, 3, 10, 0, 0, tzinfo=IST)
    )
    before = add_entry(
        db_session, actor=admin, created_at=datetime(2026, 3, 9, 23, 59, tzinfo=IST)
    )

    def ids(**params) -> set[str]:
        response = get_log(db_client, admin_headers, **params)
        assert response.status_code == 200, response.text
        return {item["id"] for item in response.json()["items"]}

    assert ids(**{"from": "2026-03-10", "to": "2026-03-10"}) == {
        str(late_that_day.id),
        str(first_minute.id),
    }
    assert ids(**{"from": "2026-03-11"}) == {str(next_midnight.id)}
    assert ids(to="2026-03-09") == {str(before.id)}

    reversed_range = get_log(db_client, admin_headers, **{"from": "2026-03-11", "to": "2026-03-10"})
    assert reversed_range.status_code == 422
    assert reversed_range.json()["code"] == "invalid_date_range"


@pytest.mark.db
def test_labels_for_every_kind_of_entity_and_for_a_row_that_is_gone(
    db_client, db_session, admin, admin_headers, make_member, make_order, make_product
):
    member = make_member()
    product = make_product(name="Basmati Rice", unit="5 kg")
    order = make_order(member, [(product, 12)])
    parent = Category(slug=f"fruit-{uuid.uuid4().hex[:6]}", name="Fruit")
    db_session.add(parent)
    db_session.flush()
    child = Category(slug=f"apple-{uuid.uuid4().hex[:6]}", name="Apples", parent_id=parent.id)
    banner = Promotion(title="Diwali Sale")
    db_session.add_all([child, banner])
    db_session.flush()
    featured = FeaturedProduct(product_id=product.id, kind="featured")
    db_session.add(featured)
    db_session.flush()
    gone_banner_id = uuid.uuid4()
    settings_id = uuid.uuid4()
    entries = {
        "order": add_entry(db_session, actor=admin, entity_id=order.id),
        "product": add_entry(
            db_session, actor=admin, action="product.update", entity_type="product",
            entity_id=product.id,
        ),
        "category": add_entry(
            db_session, actor=admin, action="category.update", entity_type="category",
            entity_id=child.id,
        ),
        "top_category": add_entry(
            db_session, actor=admin, action="category.update", entity_type="category",
            entity_id=parent.id,
        ),
        "profile": add_entry(
            db_session, actor=admin, action="member.update", entity_type="profile",
            entity_id=member.id,
        ),
        "banner": add_entry(
            db_session, actor=admin, action="banner.create", entity_type="banner",
            entity_id=banner.id,
        ),
        "featured": add_entry(
            db_session, actor=admin, action="featured.create", entity_type="featured_product",
            entity_id=featured.id,
        ),
        "settings": add_entry(
            db_session, actor=admin, action="settings.update", entity_type="business_settings",
            entity_id=settings_id,
        ),
        "gone": add_entry(
            db_session, actor=admin, action="banner.delete", entity_type="banner",
            entity_id=gone_banner_id,
        ),
        "no_entity": add_entry(
            db_session, actor=admin, action="product.import", entity_type="product"
        ),
    }

    listed = get_log(db_client, admin_headers, page_size=100).json()["items"]
    items = {item["id"]: item for item in listed}

    def label(key: str) -> str | None:
        return items[str(entries[key].id)]["entity_label"]

    assert label("order") == order.order_no
    assert label("product") == "Basmati Rice 5 kg"
    assert label("category") == "Fruit / Apples"
    assert label("top_category") == "Fruit"
    assert label("profile") == member.username
    assert label("banner") == "Diwali Sale"
    assert label("featured") == "Basmati Rice"
    assert label("settings") == "Business settings"
    assert label("gone") is None
    assert items[str(entries["gone"].id)]["entity_exists"] is False
    assert label("no_entity") is None
    assert items[str(entries["no_entity"].id)]["entity_exists"] is False
    assert items[str(entries["order"].id)]["entity_exists"] is True


@pytest.mark.db
def test_an_invoice_is_labelled_with_its_number(
    db_client, db_session, admin, admin_headers, make_member, make_order, make_product
):
    from app.models import Invoice

    member = make_member()
    order = make_order(member, [(make_product(), 12)])
    invoice = Invoice(
        invoice_no="INV/26-27/0001",
        order_id=order.id,
        financial_year=2026,
        seq=1,
        tax_type="cgst_sgst",
        taxable_value=order.subtotal,
        cgst=Decimal("0.00"),
        sgst=Decimal("0.00"),
        igst=Decimal("0.00"),
        total=order.total,
        snapshot={},
    )
    db_session.add(invoice)
    db_session.flush()
    entry = add_entry(
        db_session, actor=admin, action="invoice.issue", entity_type="invoice", entity_id=invoice.id
    )

    item = get_log(db_client, admin_headers, entity_type="invoice").json()["items"][0]

    assert item["id"] == str(entry.id)
    assert item["entity_label"] == "INV/26-27/0001"


@pytest.mark.db
def test_a_secret_never_reaches_the_stored_details(db_client, db_session, admin, admin_headers):
    audit.record(
        db_session,
        admin.id,
        "member.reset_password",
        "profile",
        str(admin.id),
        {"username": "ramesh", "temporary_password": "hunter2", "api_token": "abc"},
    )
    db_session.flush()

    item = get_log(db_client, admin_headers, action="member.reset_password").json()["items"][0]

    assert item["details"] == {"username": "ramesh"}


@pytest.mark.db
def test_the_filter_choices_and_one_entry(db_client, db_session, admin, staff, admin_headers):
    add_entry(db_session, actor=staff)
    add_entry(db_session, actor=admin)
    add_entry(db_session, actor=admin)
    add_entry(db_session, actor=None, action="payment.paid", entity_type="payment")
    entry = add_entry(db_session, actor=staff, details={"note": "hello"})

    options = db_client.get("/admin/audit-log/filters", headers=admin_headers)

    assert options.status_code == 200, options.text
    body = options.json()
    assert [actor["username"] for actor in body["actors"]] == ["aarav", "owner"]
    assert body["actors"][0]["id"] == str(staff.id)
    assert body["actions"] == sorted(AUDIT_ACTIONS)
    assert body["entity_types"] == list(AUDIT_ENTITY_TYPES)

    one = db_client.get(f"/admin/audit-log/{entry.id}", headers=admin_headers)
    assert one.status_code == 200
    assert one.json()["id"] == str(entry.id)
    assert one.json()["actor_username"] == "aarav"
    assert one.json()["details"] == {"note": "hello"}
    missing = db_client.get(f"/admin/audit-log/{uuid.uuid4()}", headers=admin_headers)
    assert missing.status_code == 404
    assert missing.json()["code"] == "not_found"


@pytest.mark.db
def test_the_audit_log_has_no_write_route(db_client, db_app, admin_headers):
    methods: set[str] = set()
    paths: set[str] = set()
    # FastAPI keeps included routers lazy, so ``db_app.routes`` alone would see none of them.
    for route in iter_route_contexts(db_app.routes):
        if route.path.startswith("/admin/audit-log"):
            paths.add(route.path)
            methods |= set(route.methods)

    assert paths == {"/admin/audit-log", "/admin/audit-log/filters", "/admin/audit-log/{entry_id}"}
    assert methods <= {"GET", "HEAD"}
    entry_id = uuid.uuid4()
    for verb in ("post", "put", "patch", "delete"):
        response = getattr(db_client, verb)(f"/admin/audit-log/{entry_id}", headers=admin_headers)
        assert response.status_code in (404, 405), (verb, response.status_code)


@pytest.mark.db
def test_a_member_and_an_anonymous_caller_are_refused_on_every_audit_log_route(
    db_client, make_member, member_headers
):
    headers = member_headers(make_member())
    for path in (
        "/admin/audit-log",
        "/admin/audit-log/filters",
        f"/admin/audit-log/{uuid.uuid4()}",
    ):
        assert db_client.get(path, headers=headers).status_code == 403, path
        assert db_client.get(path).status_code == 401, path
