"""The full 19-table schema: lock-down, column types, trigram search and migration round trip."""

from __future__ import annotations

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.core.dbsecurity import LOCKDOWN_ROLES, RELATION_KINDS, lockdown_violations
from app.models import Base, Order
from app.models.profile import AccountRequest
from tests import dbutil

pytestmark = pytest.mark.db

EXPECTED_TABLES = {
    "profiles",
    "categories",
    "products",
    "product_images",
    "member_prices",
    "carts",
    "cart_items",
    "orders",
    "order_items",
    "payments",
    "promotions",
    "featured_products",
    "device_tokens",
    "audit_log",
    "business_settings",
    "invoices",
    "stock_movements",
    "account_requests",
    "number_counters",
}

MIGRATION_0004_TABLES = {"account_requests", "number_counters"}
MIGRATION_0002_TABLES = EXPECTED_TABLES - {"profiles"} - MIGRATION_0004_TABLES

MONEY_COLUMNS = [
    ("products", "price"),
    ("products", "mrp"),
    ("member_prices", "price"),
    ("orders", "subtotal"),
    ("orders", "gst_total"),
    ("orders", "total"),
    ("order_items", "unit_price"),
    ("order_items", "line_subtotal"),
    ("order_items", "line_gst"),
    ("order_items", "line_total"),
    ("payments", "amount"),
    ("invoices", "taxable_value"),
    ("invoices", "cgst"),
    ("invoices", "sgst"),
    ("invoices", "igst"),
    ("invoices", "total"),
    ("business_settings", "delivery_charge"),
]


def _script() -> ScriptDirectory:
    return ScriptDirectory.from_config(Config(str(dbutil.BACKEND_DIR / "alembic.ini")))


def _tables(conn, schema: str) -> set[str]:
    return {
        row[0]
        for row in conn.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = :s"), {"s": schema}
        )
    }


def _trgm_schema(conn) -> str:
    return conn.execute(
        text(
            "SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace "
            "WHERE e.extname = 'pg_trgm'"
        )
    ).scalar_one()


# ---- (a) tables and revision -------------------------------------------------------------


def test_all_19_tables_exist_and_revision_is_head(db_engine, db_schema):
    with db_engine.connect() as conn:
        assert EXPECTED_TABLES <= _tables(conn, db_schema)
        current = conn.execute(
            text(f'SELECT version_num FROM "{db_schema}".alembic_version')  # noqa: S608
        ).scalar_one()
        conn.rollback()
    assert current == _script().get_current_head()
    revision = _script().get_revision("0002")
    assert revision is not None
    assert revision.down_revision == "0001"


# ---- (b) lock-down ----------------------------------------------------------------------


def test_every_table_is_locked_down(db_engine, db_schema):
    with db_engine.connect() as conn:
        assert lockdown_violations(conn, db_schema) == []
        conn.rollback()


# ---- (c) lock-down check detects problems ------------------------------------------------


def test_lockdown_check_reports_unlocked_table_and_grants(db_engine, db_schema):
    with db_engine.connect() as conn:
        try:
            conn.execute(text("CREATE TABLE zz_unlocked (id integer)"))
            roles = {
                row[0]
                for row in conn.execute(
                    text("SELECT rolname FROM pg_roles WHERE rolname = ANY(:r)"),
                    {"r": list(LOCKDOWN_ROLES)},
                )
            }
            if "anon" in roles:
                conn.execute(text("GRANT SELECT ON products TO anon"))
            problems = lockdown_violations(conn, db_schema)
        finally:
            conn.rollback()
        assert lockdown_violations(conn, db_schema) == []
        conn.rollback()

    assert any("zz_unlocked" in p and "row level security" in p for p in problems)
    if "anon" in roles:
        assert any("products" in p and "anon" in p for p in problems)


def _api_roles(conn) -> set[str]:
    return {
        row[0]
        for row in conn.execute(
            text("SELECT rolname FROM pg_roles WHERE rolname = ANY(:r)"),
            {"r": list(LOCKDOWN_ROLES)},
        )
    }


def test_lockdown_check_covers_every_exposable_relation_kind():
    # Foreign tables cannot be created in the test database without installing an FDW
    # extension, so their coverage is pinned here: they go through the same query as views.
    assert set(RELATION_KINDS) == {"r", "p", "v", "m", "f"}
    assert RELATION_KINDS["f"] == "foreign table"


def test_lockdown_check_reports_views_matviews_and_column_grants(db_engine, db_schema):
    with db_engine.connect() as conn:
        assert _api_roles(conn) == set(LOCKDOWN_ROLES)  # a Supabase database
        try:
            conn.execute(text("CREATE VIEW zz_view AS SELECT id, price FROM products"))
            conn.execute(text("CREATE MATERIALIZED VIEW zz_matview AS SELECT id FROM products"))
            conn.execute(text("GRANT SELECT ON zz_view TO anon"))
            conn.execute(text("GRANT SELECT ON zz_matview TO authenticated"))
            conn.execute(text("GRANT SELECT (gstin) ON profiles TO authenticated"))
            conn.execute(text("GRANT UPDATE (price) ON products TO service_role"))
            problems = lockdown_violations(conn, db_schema)
        finally:
            conn.rollback()
        assert lockdown_violations(conn, db_schema) == []
        conn.rollback()

    assert "view zz_view: role anon holds privileges" in problems
    assert "materialized view zz_matview: role authenticated holds privileges" in problems
    assert "table profiles: role authenticated holds column privileges" in problems
    assert "table products: role service_role holds column privileges" in problems


def test_lockdown_check_reports_executable_functions(db_engine, db_schema):
    with db_engine.connect() as conn:
        try:
            conn.execute(
                text("CREATE FUNCTION zz_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1'")
            )
            granted = lockdown_violations(conn, db_schema)  # PUBLIC can execute by default
            conn.execute(text("REVOKE EXECUTE ON FUNCTION zz_fn() FROM PUBLIC"))
            revoked = lockdown_violations(conn, db_schema)
            conn.execute(text("GRANT EXECUTE ON FUNCTION zz_fn() TO authenticated"))
            regranted = lockdown_violations(conn, db_schema)
        finally:
            conn.rollback()

    function_problems = [p for p in granted if "zz_fn()" in p]
    assert {p.split(": role ", 1)[1] for p in function_problems} == {
        f"{role} can execute it" for role in LOCKDOWN_ROLES
    }
    assert revoked == []
    assert [p for p in regranted if "zz_fn()" in p] == [
        next(p for p in function_problems if "role authenticated" in p)
    ]


def test_lockdown_check_reports_default_privileges_of_any_grantor(db_engine, db_schema):
    expected = (
        f"default privileges (r) set by anon for {db_schema}: role authenticated still granted"
    )
    with db_engine.connect() as conn:
        try:
            conn.execute(
                text(
                    f'ALTER DEFAULT PRIVILEGES FOR ROLE anon IN SCHEMA "{db_schema}" '
                    "GRANT SELECT ON TABLES TO authenticated"
                )
            )
            schema_level = lockdown_violations(conn, db_schema)
            # Ignoring a grantor only works for roles this connection cannot act for.
            ignored = lockdown_violations(
                conn, db_schema, ignored_default_acl_grantors=("anon",)
            )
        finally:
            conn.rollback()
        try:
            # Global default privileges (no IN SCHEMA) apply to this schema too. Rolled back.
            conn.execute(
                text(
                    "ALTER DEFAULT PRIVILEGES FOR ROLE anon "
                    "GRANT SELECT ON TABLES TO authenticated"
                )
            )
            global_level = lockdown_violations(conn, db_schema)
        finally:
            conn.rollback()
        assert lockdown_violations(conn, db_schema) == []
        conn.rollback()

    assert expected in schema_level
    assert expected in ignored
    assert (
        "default privileges (r) set by anon for all schemas: role authenticated still granted"
        in global_level
    )


# ---- (d) ids and timestamps -------------------------------------------------------------


def test_ids_are_uuid_and_every_table_has_timestamps(db_engine, db_schema):
    with db_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT table_name, column_name, data_type FROM information_schema.columns "
                "WHERE table_schema = :s AND column_name IN ('id', 'created_at', 'updated_at')"
            ),
            {"s": db_schema},
        ).all()
        conn.rollback()
    types = {(table, column): data_type for table, column, data_type in rows}
    for table in EXPECTED_TABLES:
        assert types.get((table, "id")) == "uuid", table
        assert types.get((table, "created_at")) == "timestamp with time zone", table
        assert types.get((table, "updated_at")) == "timestamp with time zone", table


# ---- (e) money --------------------------------------------------------------------------


def test_money_columns_are_numeric_12_2(db_engine, db_schema):
    with db_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT table_name, column_name, data_type, numeric_precision, numeric_scale "
                "FROM information_schema.columns WHERE table_schema = :s"
            ),
            {"s": db_schema},
        ).all()
        conn.rollback()
    columns = {(t, c): (dt, p, s) for t, c, dt, p, s in rows}
    for key in MONEY_COLUMNS:
        assert columns[key] == ("numeric", 12, 2), key
    # No floating point or "money" type is used anywhere in the schema.
    assert not [k for k, v in columns.items() if v[0] in {"real", "double precision", "money"}]


# ---- (f), (g) trigram search ------------------------------------------------------------


def test_trigram_indexes_exist(db_engine, db_schema):
    with db_engine.connect() as conn:
        defs = dict(
            conn.execute(
                text("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = :s"),
                {"s": db_schema},
            ).all()
        )
        conn.rollback()
    for name in ("ix_products_name_trgm", "ix_products_sku_trgm"):
        assert "gin_trgm_ops" in defs[name], name
        assert "USING gin" in defs[name]


def test_trigram_search_ranks_basmati_first_for_a_typo(db_session):
    schema = _trgm_schema(db_session.connection())
    db_session.execute(
        text(
            "INSERT INTO categories (id, slug, name) "
            "VALUES ('00000000-0000-0000-0000-0000000000c1', 'tea', 'Tea')"
        )
    )
    for sku, name in (("TEA-250", "Premium Tea"), ("RIC-BAS", "Basmati Rice")):
        db_session.execute(
            text(
                "INSERT INTO products (category_id, sku, name, price, gst_rate) "
                "VALUES ('00000000-0000-0000-0000-0000000000c1', :sku, :name, 10, 5)"
            ),
            {"sku": sku, "name": name},
        )
    top = db_session.execute(
        text(
            f'SELECT name FROM products ORDER BY "{schema}".similarity(name, :q) DESC LIMIT 1'  # noqa: S608
        ),
        {"q": "basmti"},
    ).scalar_one()
    assert top == "Basmati Rice"


# ---- (h) migration round trip -----------------------------------------------------------


def test_downgrade_to_0001_and_upgrade_again(test_database_url):
    from app.core.db import make_engine

    schema = dbutil.new_schema_name()
    engine = make_engine(test_database_url, schema, pool_size=1, max_overflow=0)
    try:
        with engine.connect() as conn:
            dbutil.create_schema(conn, schema)
            dbutil.migrate(conn, schema)
            assert _tables(conn, schema) >= EXPECTED_TABLES

            dbutil.downgrade(conn, schema, "0001")
            after = _tables(conn, schema)
            assert not (after & (MIGRATION_0002_TABLES | MIGRATION_0004_TABLES))
            assert "profiles" in after
            conn.rollback()

            dbutil.migrate(conn, schema)
            assert _tables(conn, schema) >= EXPECTED_TABLES
            assert lockdown_violations(conn, schema) == []
            conn.rollback()
    finally:
        with engine.connect() as conn:
            dbutil.drop_schema(conn, schema)
        engine.dispose()


# ---- (i) models and migrations agree ----------------------------------------------------


def test_models_match_the_19_tables():
    assert set(Base.metadata.tables) == EXPECTED_TABLES


# ---- (j) migration 0003 ------------------------------------------------------------------

REASONS_0003 = [
    "seed",
    "admin_set",
    "order_placed",
    "order_cancelled",
    "csv_import",
    "adjustment",
    "new_delivery",
    "damaged",
    "returned",
    "count_correction",
    "other",
]

_CATEGORY_ID = "00000000-0000-0000-0000-0000000000c3"
_PRODUCT_ID = "00000000-0000-0000-0000-0000000000a3"


def _insert_product(executor, gst_rate="5") -> None:
    executor.execute(
        text("INSERT INTO categories (id, slug, name) VALUES (:id, 'zz-cat', 'ZZ')"),
        {"id": _CATEGORY_ID},
    )
    executor.execute(
        text(
            "INSERT INTO products (id, category_id, sku, name, price, gst_rate) "
            "VALUES (:pid, :cid, 'ZZ-1', 'ZZ product', 10, :gst)"
        ),
        {"pid": _PRODUCT_ID, "cid": _CATEGORY_ID, "gst": gst_rate},
    )


def _insert_movement(executor, reason: str) -> None:
    executor.execute(
        text(
            "INSERT INTO stock_movements (product_id, change, stock_after, reason) "
            "VALUES (:pid, 5, 5, :reason)"
        ),
        {"pid": _PRODUCT_ID, "reason": reason},
    )


def test_revision_0003_follows_0002():
    revision = _script().get_revision("0003")
    assert revision is not None
    assert revision.down_revision == "0002"


def test_settings_defaults_and_ranges(db_session):
    db_session.execute(text("INSERT INTO business_settings (singleton) VALUES (true)"))
    row = db_session.execute(
        text("SELECT low_stock_threshold, payment_timeout_minutes FROM business_settings")
    ).one()
    assert tuple(row) == (10, 10)

    for column, value in (
        ("payment_timeout_minutes", 9),
        ("payment_timeout_minutes", 1441),
        ("low_stock_threshold", -1),
        ("low_stock_threshold", 100001),
    ):
        with pytest.raises(IntegrityError), db_session.begin_nested():
            db_session.execute(text(f"UPDATE business_settings SET {column} = {value}"))  # noqa: S608
    for column, value in (
        ("payment_timeout_minutes", 10),
        ("payment_timeout_minutes", 1440),
        ("low_stock_threshold", 0),
        ("low_stock_threshold", 100000),
    ):
        with db_session.begin_nested():
            db_session.execute(text(f"UPDATE business_settings SET {column} = {value}"))  # noqa: S608


def test_every_stock_reason_is_accepted_and_bogus_is_refused(db_session):
    _insert_product(db_session)
    for reason in REASONS_0003:
        with db_session.begin_nested():
            _insert_movement(db_session, reason)
    with pytest.raises(IntegrityError), db_session.begin_nested():
        _insert_movement(db_session, "bogus")


def test_gst_rate_goes_up_to_40(db_session):
    _insert_product(db_session, gst_rate="40.00")
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.execute(text("UPDATE products SET gst_rate = 40.01"))


def test_downgrade_to_0002_and_upgrade_again(test_database_url):
    from app.core.db import make_engine

    schema = dbutil.new_schema_name()
    engine = make_engine(test_database_url, schema, pool_size=1, max_overflow=0)
    try:
        with engine.connect() as conn:
            dbutil.create_schema(conn, schema)
            dbutil.migrate(conn, schema)

            dbutil.downgrade(conn, schema, "0002")
            columns = {
                row[0]
                for row in conn.execute(
                    text(
                        "SELECT column_name FROM information_schema.columns "
                        "WHERE table_schema = :s AND table_name = 'business_settings'"
                    ),
                    {"s": schema},
                )
            }
            assert "low_stock_threshold" not in columns
            assert "payment_timeout_minutes" not in columns
            conn.rollback()

            _insert_product(conn)
            with pytest.raises(IntegrityError):
                _insert_movement(conn, "new_delivery")
            conn.rollback()

            dbutil.migrate(conn, schema)
            assert lockdown_violations(conn, schema) == []
            conn.rollback()
    finally:
        with engine.connect() as conn:
            dbutil.drop_schema(conn, schema)
        engine.dispose()


# ---- (k) migration 0004 ------------------------------------------------------------------


def test_revision_0004_follows_0003_and_is_head():
    revision = _script().get_revision("0004")
    assert revision is not None
    assert revision.down_revision == "0003"
    assert _script().get_current_head() == "0004"


def test_0004_columns_exist_and_are_nullable(db_engine, db_schema):
    with db_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT table_name, column_name, data_type, is_nullable "
                "FROM information_schema.columns WHERE table_schema = :s "
                "AND ((table_name = 'orders' AND column_name IN ('confirmed_at', 'packed_at', "
                "'dispatched_at', 'delivered_at', 'idempotency_key', 'cancelled_at')) "
                "OR (table_name = 'profiles' AND column_name = 'email'))"
            ),
            {"s": db_schema},
        ).all()
        conn.rollback()
    columns = {(t, c): (dt, nullable) for t, c, dt, nullable in rows}
    for name in ("confirmed_at", "packed_at", "dispatched_at", "delivered_at", "cancelled_at"):
        assert columns[("orders", name)] == ("timestamp with time zone", "YES"), name
    assert columns[("orders", "idempotency_key")] == ("text", "YES")
    assert columns[("profiles", "email")] == ("text", "YES")


def _order(member_id, order_no, key=None) -> Order:
    return Order(
        order_no=order_no,
        member_id=member_id,
        subtotal=0,
        gst_total=0,
        total=0,
        delivery_address="1 Test Street",
        idempotency_key=key,
    )


def test_idempotency_key_is_unique_per_member(db_session, make_member):
    first, second = make_member(), make_member()
    db_session.add(_order(first.id, "ORD-T-1", "key-12345678"))
    db_session.flush()

    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.add(_order(first.id, "ORD-T-2", "key-12345678"))
        db_session.flush()
    # The same key for a different member, and any number of orders without a key, are fine.
    with db_session.begin_nested():
        db_session.add(_order(second.id, "ORD-T-3", "key-12345678"))
        db_session.add(_order(first.id, "ORD-T-4"))
        db_session.add(_order(first.id, "ORD-T-5"))
        db_session.flush()


def test_idempotency_key_length_is_checked(db_session, make_member):
    member = make_member()
    for key in ("short", "x" * 65):
        with pytest.raises(IntegrityError), db_session.begin_nested():
            db_session.add(_order(member.id, f"ORD-L-{len(key)}", key))
            db_session.flush()
    with db_session.begin_nested():
        db_session.add(_order(member.id, "ORD-L-OK", "x" * 64))
        db_session.flush()


def _request(username, status="pending", suffix="t") -> AccountRequest:
    return AccountRequest(
        username=username,
        business_name="Test Traders",
        contact_name="Owner",
        phone="9876543210",
        email="owner@example.com",
        address="1 Test Street",
        state="Tamil Nadu",
        state_code="33",
        status=status,
        token_hash=f"hash-{suffix}-{username}-{status}",
    )


def test_only_one_pending_account_request_per_username(db_session):
    db_session.add(_request("newshop"))
    db_session.flush()
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.add(_request("newshop", suffix="again"))
        db_session.flush()
    # A decided request does not block a new one, nor another username.
    with db_session.begin_nested():
        db_session.add(_request("newshop", status="rejected"))
        db_session.add(_request("othershop"))
        db_session.flush()


def test_account_request_status_is_checked(db_session):
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.add(_request("badstatus", status="maybe"))
        db_session.flush()


def test_number_counters_are_unique_per_kind_and_year(db_session):
    insert = text(
        "INSERT INTO number_counters (kind, financial_year, last_seq) VALUES (:k, :fy, :n)"
    )
    db_session.execute(insert, {"k": "order", "fy": "2026-27", "n": 1})
    db_session.execute(insert, {"k": "invoice", "fy": "2026-27", "n": 1})
    for params in (
        {"k": "order", "fy": "2026-27", "n": 2},  # duplicate (kind, year)
        {"k": "other", "fy": "2026-27", "n": 1},  # unknown kind
        {"k": "order", "fy": "2027-28", "n": 0},  # sequence must be positive
    ):
        with pytest.raises(IntegrityError), db_session.begin_nested():
            db_session.execute(insert, params)


def test_downgrade_to_0003_and_upgrade_again(test_database_url):
    from app.core.db import make_engine

    schema = dbutil.new_schema_name()
    engine = make_engine(test_database_url, schema, pool_size=1, max_overflow=0)
    try:
        with engine.connect() as conn:
            dbutil.create_schema(conn, schema)
            dbutil.migrate(conn, schema)

            dbutil.downgrade(conn, schema, "0003")
            assert not (_tables(conn, schema) & MIGRATION_0004_TABLES)
            columns = {
                (row[0], row[1])
                for row in conn.execute(
                    text(
                        "SELECT table_name, column_name FROM information_schema.columns "
                        "WHERE table_schema = :s AND table_name IN ('orders', 'profiles')"
                    ),
                    {"s": schema},
                )
            }
            for gone in ("confirmed_at", "packed_at", "dispatched_at", "delivered_at",
                         "idempotency_key"):
                assert ("orders", gone) not in columns, gone
            assert ("profiles", "email") not in columns
            assert ("orders", "cancelled_at") in columns  # from 0002, untouched
            conn.rollback()

            dbutil.migrate(conn, schema)
            assert _tables(conn, schema) >= EXPECTED_TABLES
            assert lockdown_violations(conn, schema) == []
            conn.rollback()
    finally:
        with engine.connect() as conn:
            dbutil.drop_schema(conn, schema)
        engine.dispose()
