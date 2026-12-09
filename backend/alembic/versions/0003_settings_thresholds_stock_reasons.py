"""Low-stock level, payment timeout, wider stock reasons and a GST rate up to 40%.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-09

Revisions 0001 and 0002 are applied to the live database and are never edited. This revision
adds two settings columns (D-08, D-17), widens the stock-movement reason list (D-09) and widens
the product GST range to 0..40 (D-18). It adds no table, so it needs no lock-down, and it issues
no extension or index statements.
"""

import sqlalchemy as sa

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

_OLD_REASONS = (
    "seed",
    "admin_set",
    "order_placed",
    "order_cancelled",
    "csv_import",
    "adjustment",
)
_NEW_REASONS = _OLD_REASONS + (
    "new_delivery",
    "damaged",
    "returned",
    "count_correction",
    "other",
)


def _reason_check(values: tuple[str, ...]) -> str:
    return "reason IN (" + ", ".join(f"'{value}'" for value in values) + ")"


def upgrade() -> None:
    op.add_column(
        "business_settings",
        sa.Column(
            "low_stock_threshold", sa.Integer(), server_default=sa.text("10"), nullable=False
        ),
    )
    op.add_column(
        "business_settings",
        sa.Column(
            "payment_timeout_minutes", sa.Integer(), server_default=sa.text("10"), nullable=False
        ),
    )
    op.create_check_constraint(
        "ck_business_settings_low_stock_threshold_range",
        "business_settings",
        "low_stock_threshold BETWEEN 0 AND 100000",
    )
    op.create_check_constraint(
        "ck_business_settings_payment_timeout_minutes_range",
        "business_settings",
        "payment_timeout_minutes BETWEEN 10 AND 1440",
    )

    op.drop_constraint("ck_stock_movements_reason", "stock_movements", type_="check")
    op.create_check_constraint(
        "ck_stock_movements_reason", "stock_movements", _reason_check(_NEW_REASONS)
    )

    op.drop_constraint("ck_products_gst_rate_range", "products", type_="check")
    op.create_check_constraint(
        "ck_products_gst_rate_range", "products", "gst_rate BETWEEN 0 AND 40"
    )


def downgrade() -> None:
    """Only ever runs on test_ schemas (env.py refuses every other schema)."""
    op.drop_constraint("ck_products_gst_rate_range", "products", type_="check")
    op.create_check_constraint(
        "ck_products_gst_rate_range", "products", "gst_rate BETWEEN 0 AND 28"
    )

    op.drop_constraint("ck_stock_movements_reason", "stock_movements", type_="check")
    op.create_check_constraint(
        "ck_stock_movements_reason", "stock_movements", _reason_check(_OLD_REASONS)
    )

    op.drop_constraint(
        "ck_business_settings_payment_timeout_minutes_range", "business_settings", type_="check"
    )
    op.drop_constraint(
        "ck_business_settings_low_stock_threshold_range", "business_settings", type_="check"
    )
    op.drop_column("business_settings", "payment_timeout_minutes")
    op.drop_column("business_settings", "low_stock_threshold")
