"""Catalogue, carts, orders, payments, invoices, stock ledger, promotions and settings.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-08

Adds the remaining 16 tables (with ``profiles`` from 0001 that makes 17), the ``pg_trgm``
extension for typo-tolerant product search, and the Supabase API lock-down of every new table.
Revision 0001 is applied to the live database and is never edited.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

_ROLES_SQL = "ARRAY['anon', 'authenticated', 'service_role']"

# Tables created by this revision, in foreign-key order.
TABLES = (
    "categories",
    "products",
    "product_images",
    "member_prices",
    "carts",
    "cart_items",
    "orders",
    "order_items",
    "payments",
    "invoices",
    "stock_movements",
    "promotions",
    "featured_products",
    "device_tokens",
    "audit_log",
    "business_settings",
)


def _lock_down(table: str) -> None:
    """Enable RLS (no policies) and strip every API-role privilege from ``table``."""
    op.execute(f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY')
    op.execute(
        f"""
        DO $$
        DECLARE r text;
        BEGIN
          FOREACH r IN ARRAY {_ROLES_SQL} LOOP
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
              EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM %I', current_schema(), '{table}', r);
            END IF;
          END LOOP;
        END $$
        """
    )


# ---- column helpers ----------------------------------------------------------------------


def _id(table: str) -> list:
    return [
        sa.Column("id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.PrimaryKeyConstraint("id", name=f"pk_{table}"),
    ]


def _timestamps() -> list:
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def _fk(table: str, column: str, target: str, ondelete: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        [column],
        [f"{target}.id"],
        name=f"fk_{table}_{column}_{target}",
        ondelete=ondelete,
    )


def _money(name: str, *, nullable: bool = False, default_zero: bool = False) -> sa.Column:
    return sa.Column(
        name,
        sa.Numeric(12, 2),
        nullable=nullable,
        server_default=sa.text("0") if default_zero else None,
    )


def _true() -> sa.TextClause:
    return sa.text("true")


# ---- upgrade -----------------------------------------------------------------------------


def upgrade() -> None:
    op.execute("CREATE SCHEMA IF NOT EXISTS extensions")
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions")
    # pg_trgm may already live elsewhere; qualify the operator class with where it really is.
    trgm_schema = op.get_bind().execute(
        sa.text(
            "SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace "
            "WHERE e.extname = 'pg_trgm'"
        )
    ).scalar_one()
    trgm_ops = f'"{trgm_schema}".gin_trgm_ops'

    op.create_table(
        "categories",
        *_id("categories"),
        sa.Column("parent_id", sa.Uuid(), nullable=True),
        sa.Column("slug", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("icon", sa.Text(), nullable=True),
        sa.Column("image_path", sa.Text(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=_true(), nullable=False),
        *_timestamps(),
        _fk("categories", "parent_id", "categories", "RESTRICT"),
        sa.UniqueConstraint("slug", name="uq_categories_slug"),
    )
    op.create_index("ix_categories_parent_id", "categories", ["parent_id"])

    op.create_table(
        "products",
        *_id("products"),
        sa.Column("category_id", sa.Uuid(), nullable=False),
        sa.Column("sku", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("unit", sa.Text(), nullable=True),
        sa.Column("pack_size", sa.Text(), nullable=True),
        sa.Column("hsn_code", sa.String(length=8), nullable=True),
        sa.Column("icon", sa.Text(), nullable=True),
        sa.Column("moq", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("qty_step", sa.Integer(), server_default=sa.text("1"), nullable=False),
        _money("price"),
        _money("mrp", nullable=True),
        sa.Column("gst_rate", sa.Numeric(5, 2), nullable=False),
        sa.Column("stock_qty", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=_true(), nullable=False),
        *_timestamps(),
        _fk("products", "category_id", "categories", "RESTRICT"),
        sa.UniqueConstraint("sku", name="uq_products_sku"),
        sa.CheckConstraint("moq > 0", name="ck_products_moq_positive"),
        sa.CheckConstraint("qty_step > 0", name="ck_products_qty_step_positive"),
        sa.CheckConstraint("price >= 0", name="ck_products_price_non_negative"),
        sa.CheckConstraint("mrp >= 0", name="ck_products_mrp_non_negative"),
        sa.CheckConstraint("gst_rate BETWEEN 0 AND 28", name="ck_products_gst_rate_range"),
        sa.CheckConstraint("stock_qty >= 0", name="ck_products_stock_non_negative"),
    )
    op.create_index("ix_products_category_id", "products", ["category_id"])
    op.execute(f"CREATE INDEX ix_products_name_trgm ON products USING gin (name {trgm_ops})")
    op.execute(f"CREATE INDEX ix_products_sku_trgm ON products USING gin (sku {trgm_ops})")

    op.create_table(
        "product_images",
        *_id("product_images"),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("full_path", sa.Text(), nullable=False),
        sa.Column("thumb_path", sa.Text(), nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default=sa.text("0"), nullable=False),
        *_timestamps(),
        _fk("product_images", "product_id", "products", "CASCADE"),
    )
    op.create_index("ix_product_images_product_id", "product_images", ["product_id"])

    op.create_table(
        "member_prices",
        *_id("member_prices"),
        sa.Column("member_id", sa.Uuid(), nullable=False),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        _money("price"),
        *_timestamps(),
        _fk("member_prices", "member_id", "profiles", "CASCADE"),
        _fk("member_prices", "product_id", "products", "CASCADE"),
        sa.UniqueConstraint("member_id", "product_id", name="uq_member_prices_member_product"),
        sa.CheckConstraint("price >= 0", name="ck_member_prices_price_non_negative"),
    )
    op.create_index("ix_member_prices_product_id", "member_prices", ["product_id"])

    op.create_table(
        "carts",
        *_id("carts"),
        sa.Column("member_id", sa.Uuid(), nullable=False),
        *_timestamps(),
        _fk("carts", "member_id", "profiles", "CASCADE"),
        sa.UniqueConstraint("member_id", name="uq_carts_member_id"),
    )

    op.create_table(
        "cart_items",
        *_id("cart_items"),
        sa.Column("cart_id", sa.Uuid(), nullable=False),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        *_timestamps(),
        _fk("cart_items", "cart_id", "carts", "CASCADE"),
        _fk("cart_items", "product_id", "products", "RESTRICT"),
        sa.UniqueConstraint("cart_id", "product_id", name="uq_cart_items_cart_product"),
        sa.CheckConstraint("quantity > 0", name="ck_cart_items_quantity_positive"),
    )
    op.create_index("ix_cart_items_product_id", "cart_items", ["product_id"])

    op.create_table(
        "orders",
        *_id("orders"),
        sa.Column("order_no", sa.Text(), nullable=False),
        sa.Column("member_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.Text(), server_default="placed", nullable=False),
        sa.Column("payment_method", sa.Text(), server_default="online", nullable=False),
        sa.Column("payment_status", sa.Text(), server_default="pending", nullable=False),
        _money("subtotal"),
        _money("gst_total"),
        _money("total"),
        sa.Column("delivery_address", sa.Text(), nullable=False),
        sa.Column("buyer_state_code", sa.String(length=2), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "placed_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
        _fk("orders", "member_id", "profiles", "RESTRICT"),
        sa.UniqueConstraint("order_no", name="uq_orders_order_no"),
        sa.CheckConstraint(
            "status IN ('placed', 'confirmed', 'packed', 'dispatched', 'delivered', 'cancelled')",
            name="ck_orders_status",
        ),
        sa.CheckConstraint(
            "payment_method IN ('online', 'credit')", name="ck_orders_payment_method"
        ),
        sa.CheckConstraint(
            "payment_status IN ('pending', 'paid', 'failed', 'refunded')",
            name="ck_orders_payment_status",
        ),
        sa.CheckConstraint("subtotal >= 0", name="ck_orders_subtotal_non_negative"),
        sa.CheckConstraint("gst_total >= 0", name="ck_orders_gst_total_non_negative"),
        sa.CheckConstraint("total >= 0", name="ck_orders_total_non_negative"),
    )
    op.create_index("ix_orders_member_created", "orders", ["member_id", "created_at"])
    op.create_index("ix_orders_status", "orders", ["status"])

    op.create_table(
        "order_items",
        *_id("order_items"),
        sa.Column("order_id", sa.Uuid(), nullable=False),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("sku", sa.Text(), nullable=False),
        sa.Column("product_name", sa.Text(), nullable=False),
        sa.Column("unit", sa.Text(), nullable=True),
        sa.Column("hsn_code", sa.String(length=8), nullable=True),
        _money("unit_price"),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("gst_rate", sa.Numeric(5, 2), nullable=False),
        _money("line_subtotal"),
        _money("line_gst"),
        _money("line_total"),
        *_timestamps(),
        _fk("order_items", "order_id", "orders", "CASCADE"),
        _fk("order_items", "product_id", "products", "RESTRICT"),
        sa.CheckConstraint("quantity > 0", name="ck_order_items_quantity_positive"),
    )
    op.create_index("ix_order_items_order_id", "order_items", ["order_id"])
    op.create_index("ix_order_items_product_id", "order_items", ["product_id"])

    op.create_table(
        "payments",
        *_id("payments"),
        sa.Column("order_id", sa.Uuid(), nullable=False),
        sa.Column("provider", sa.Text(), server_default="razorpay", nullable=False),
        sa.Column("razorpay_order_id", sa.Text(), nullable=True),
        sa.Column("razorpay_payment_id", sa.Text(), nullable=True),
        _money("amount"),
        sa.Column("currency", sa.String(length=3), server_default="INR", nullable=False),
        sa.Column("status", sa.Text(), server_default="created", nullable=False),
        sa.Column("raw_event", postgresql.JSONB(), nullable=True),
        *_timestamps(),
        _fk("payments", "order_id", "orders", "RESTRICT"),
        sa.UniqueConstraint("razorpay_order_id", name="uq_payments_razorpay_order_id"),
        sa.UniqueConstraint("razorpay_payment_id", name="uq_payments_razorpay_payment_id"),
        sa.CheckConstraint(
            "status IN ('created', 'pending', 'paid', 'failed', 'refunded')",
            name="ck_payments_status",
        ),
    )
    op.create_index("ix_payments_order_id", "payments", ["order_id"])

    op.create_table(
        "invoices",
        *_id("invoices"),
        sa.Column("invoice_no", sa.Text(), nullable=False),
        sa.Column("order_id", sa.Uuid(), nullable=False),
        sa.Column("financial_year", sa.String(length=7), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("tax_type", sa.Text(), nullable=False),
        _money("taxable_value", default_zero=True),
        _money("cgst", default_zero=True),
        _money("sgst", default_zero=True),
        _money("igst", default_zero=True),
        _money("total", default_zero=True),
        sa.Column("pdf_path", sa.Text(), nullable=True),
        sa.Column(
            "issued_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        *_timestamps(),
        _fk("invoices", "order_id", "orders", "RESTRICT"),
        sa.UniqueConstraint("invoice_no", name="uq_invoices_invoice_no"),
        sa.UniqueConstraint("order_id", name="uq_invoices_order_id"),
        sa.UniqueConstraint("financial_year", "seq", name="uq_invoices_financial_year_seq"),
        sa.CheckConstraint("seq > 0", name="ck_invoices_seq_positive"),
        sa.CheckConstraint("tax_type IN ('cgst_sgst', 'igst')", name="ck_invoices_tax_type"),
    )

    op.create_table(
        "stock_movements",
        *_id("stock_movements"),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("change", sa.Integer(), nullable=False),
        sa.Column("stock_after", sa.Integer(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("order_id", sa.Uuid(), nullable=True),
        sa.Column("actor_id", sa.Uuid(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        *_timestamps(),
        _fk("stock_movements", "product_id", "products", "RESTRICT"),
        _fk("stock_movements", "order_id", "orders", "SET NULL"),
        _fk("stock_movements", "actor_id", "profiles", "SET NULL"),
        sa.CheckConstraint("change <> 0", name="ck_stock_movements_change_non_zero"),
        sa.CheckConstraint("stock_after >= 0", name="ck_stock_movements_stock_after_non_negative"),
        sa.CheckConstraint(
            "reason IN ('seed', 'admin_set', 'order_placed', 'order_cancelled', "
            "'csv_import', 'adjustment')",
            name="ck_stock_movements_reason",
        ),
    )
    op.create_index(
        "ix_stock_movements_product_created", "stock_movements", ["product_id", "created_at"]
    )

    op.create_table(
        "promotions",
        *_id("promotions"),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("subtitle", sa.Text(), nullable=True),
        sa.Column("image_path", sa.Text(), nullable=True),
        sa.Column("link_type", sa.Text(), server_default="none", nullable=False),
        sa.Column("link_product_id", sa.Uuid(), nullable=True),
        sa.Column("link_category_id", sa.Uuid(), nullable=True),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=_true(), nullable=False),
        *_timestamps(),
        sa.ForeignKeyConstraint(
            ["link_product_id"],
            ["products.id"],
            name="fk_promotions_link_product_id_products",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["link_category_id"],
            ["categories.id"],
            name="fk_promotions_link_category_id_categories",
            ondelete="SET NULL",
        ),
        sa.CheckConstraint(
            "link_type IN ('none', 'product', 'category')", name="ck_promotions_link_type"
        ),
    )

    op.create_table(
        "featured_products",
        *_id("featured_products"),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("discount_label", sa.Text(), nullable=True),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=_true(), nullable=False),
        *_timestamps(),
        _fk("featured_products", "product_id", "products", "CASCADE"),
        sa.CheckConstraint(
            "kind IN ('product_of_day', 'featured')", name="ck_featured_products_kind"
        ),
    )
    op.create_index("ix_featured_products_product_id", "featured_products", ["product_id"])

    op.create_table(
        "device_tokens",
        *_id("device_tokens"),
        sa.Column("member_id", sa.Uuid(), nullable=False),
        sa.Column("expo_push_token", sa.Text(), nullable=False),
        sa.Column("platform", sa.Text(), nullable=False),
        sa.Column(
            "last_seen_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        *_timestamps(),
        _fk("device_tokens", "member_id", "profiles", "CASCADE"),
        sa.UniqueConstraint("expo_push_token", name="uq_device_tokens_expo_push_token"),
        sa.CheckConstraint("platform IN ('android', 'ios')", name="ck_device_tokens_platform"),
    )
    op.create_index("ix_device_tokens_member_id", "device_tokens", ["member_id"])

    op.create_table(
        "audit_log",
        *_id("audit_log"),
        sa.Column("actor_id", sa.Uuid(), nullable=True),
        sa.Column("action", sa.Text(), nullable=False),
        sa.Column("entity_type", sa.Text(), nullable=False),
        sa.Column("entity_id", sa.Text(), nullable=True),
        sa.Column(
            "details",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        *_timestamps(),
        _fk("audit_log", "actor_id", "profiles", "SET NULL"),
    )
    op.create_index("ix_audit_log_created_at", "audit_log", ["created_at"])
    op.create_index("ix_audit_log_entity", "audit_log", ["entity_type", "entity_id"])

    op.create_table(
        "business_settings",
        *_id("business_settings"),
        sa.Column("singleton", sa.Boolean(), server_default=_true(), nullable=False),
        sa.Column("legal_name", sa.Text(), nullable=True),
        sa.Column("gstin", sa.Text(), nullable=True),
        sa.Column("address", sa.Text(), nullable=True),
        sa.Column("state", sa.Text(), nullable=True),
        sa.Column("state_code", sa.String(length=2), nullable=True),
        sa.Column("invoice_prefix", sa.Text(), server_default="INV", nullable=False),
        sa.Column("alert_email", sa.Text(), nullable=True),
        sa.Column(
            "prices_include_gst", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
        sa.Column(
            "credit_enabled_by_default",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column("stock_reserve_at", sa.Text(), server_default="placement", nullable=False),
        _money("delivery_charge", default_zero=True),
        *_timestamps(),
        sa.UniqueConstraint("singleton", name="uq_business_settings_singleton"),
        sa.CheckConstraint("singleton IS TRUE", name="ck_business_settings_singleton"),
        sa.CheckConstraint(
            "stock_reserve_at IN ('placement', 'confirmation')",
            name="ck_business_settings_stock_reserve_at",
        ),
    )

    for table in TABLES:
        _lock_down(table)


def downgrade() -> None:
    # Only ever runs against test_ schemas: alembic/env.py refuses every other schema.
    # The pg_trgm extension and the extensions schema are shared with Supabase: never dropped.
    for table in reversed(TABLES):
        op.execute(f'DROP TABLE IF EXISTS "{table}" CASCADE')
