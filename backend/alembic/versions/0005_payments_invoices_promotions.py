"""Payment sessions, payment and invoice detail columns, cancel reasons, request consent.

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-11

Revisions 0001-0004 are applied to the live database and are never edited. This revision carries
every Phase 4 schema change (D-02, D-03, D-09, D-10, D-12):

* ``payment_sessions``: the short-lived token behind the in-app Razorpay checkout page (only the
  sha256 of the token is stored);
* ``orders.cancel_reason``: who or what cancelled an order (member, admin, expired);
* ``payments.paid_at / refunded_at / failure_reason / attempts / note``: payment detail;
* ``invoices.snapshot``: the frozen invoice content (seller, buyer, lines, tax split);
* ``ck_stock_movements_reason`` widened with ``order_expired``;
* ``ck_business_settings_invoice_prefix``: the invoice prefix must be 1 to 5 capital letters or
  digits (the API already enforces the same rule; an invalid prefix must not be able to stay in
  the database). Existing rows that would violate it stop the upgrade with a clear message and
  nothing is changed silently;
* ``account_requests.privacy_accepted_at / privacy_notice_version``: the privacy-notice consent.

The new table gets the Supabase API lock-down. No extension, no trigger, no data change.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

# Tables created by this revision. scripts/check_supabase.py reads this to know which live tables
# are still waiting for this revision while the live schema is behind head.
NEW_TABLES = ("payment_sessions",)

_ROLES_SQL = "ARRAY['anon', 'authenticated', 'service_role']"

_REASONS_0003 = (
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
)
_REASONS_0005 = (*_REASONS_0003, "order_expired")

_PREFIX_CHECK = "invoice_prefix ~ '^[A-Z0-9]{1,5}$'"


def _reason_check(values: tuple[str, ...]) -> str:
    return "reason IN (" + ", ".join(f"'{value}'" for value in values) + ")"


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


def upgrade() -> None:
    # Refuse (never silently fix) an invoice prefix the new CHECK would reject.
    bad = op.get_bind().execute(
        sa.text(f"SELECT count(*) FROM business_settings WHERE NOT ({_PREFIX_CHECK})")  # noqa: S608
    ).scalar_one()
    if bad:
        raise RuntimeError(
            f"{bad} business_settings row(s) hold an invoice_prefix that is not 1 to 5 capital "
            "letters or digits. Correct it in Settings, then run this migration again."
        )

    op.create_table(
        "payment_sessions",
        *_id("payment_sessions"),
        sa.Column("order_id", sa.Uuid(), nullable=False),
        sa.Column("member_id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.Text(), nullable=False),
        sa.Column("razorpay_order_id", sa.Text(), nullable=False),
        sa.Column("return_url", sa.Text(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
        sa.ForeignKeyConstraint(
            ["order_id"],
            ["orders.id"],
            name="fk_payment_sessions_order_id_orders",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["member_id"],
            ["profiles.id"],
            name="fk_payment_sessions_member_id_profiles",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("token_hash", name="uq_payment_sessions_token_hash"),
        sa.CheckConstraint(
            "length(token_hash) = 64", name="ck_payment_sessions_token_hash_length"
        ),
        sa.CheckConstraint(
            "length(return_url) <= 300", name="ck_payment_sessions_return_url_length"
        ),
    )
    op.create_index("ix_payment_sessions_order_id", "payment_sessions", ["order_id"])

    op.add_column("orders", sa.Column("cancel_reason", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_orders_cancel_reason",
        "orders",
        "cancel_reason IS NULL OR cancel_reason IN ('member', 'admin', 'expired')",
    )

    op.add_column("payments", sa.Column("paid_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("payments", sa.Column("refunded_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("payments", sa.Column("failure_reason", sa.Text(), nullable=True))
    op.add_column(
        "payments",
        sa.Column("attempts", sa.Integer(), server_default=sa.text("0"), nullable=False),
    )
    op.add_column("payments", sa.Column("note", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_payments_failure_reason_length",
        "payments",
        "failure_reason IS NULL OR length(failure_reason) <= 300",
    )
    op.create_check_constraint(
        "ck_payments_attempts_non_negative", "payments", "attempts >= 0"
    )
    op.create_check_constraint(
        "ck_payments_note_length", "payments", "note IS NULL OR length(note) <= 200"
    )

    op.add_column(
        "invoices",
        sa.Column(
            "snapshot",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )

    op.drop_constraint("ck_stock_movements_reason", "stock_movements", type_="check")
    op.create_check_constraint(
        "ck_stock_movements_reason", "stock_movements", _reason_check(_REASONS_0005)
    )

    op.create_check_constraint(
        "ck_business_settings_invoice_prefix", "business_settings", _PREFIX_CHECK
    )

    op.add_column(
        "account_requests",
        sa.Column("privacy_accepted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "account_requests", sa.Column("privacy_notice_version", sa.Text(), nullable=True)
    )
    op.create_check_constraint(
        "ck_account_requests_privacy_notice_version_length",
        "account_requests",
        "privacy_notice_version IS NULL OR length(privacy_notice_version) <= 20",
    )

    for table in NEW_TABLES:
        _lock_down(table)


def downgrade() -> None:
    """Only ever runs on test_ schemas (env.py refuses every other schema)."""
    op.drop_constraint(
        "ck_account_requests_privacy_notice_version_length", "account_requests", type_="check"
    )
    op.drop_column("account_requests", "privacy_notice_version")
    op.drop_column("account_requests", "privacy_accepted_at")

    op.drop_constraint("ck_business_settings_invoice_prefix", "business_settings", type_="check")

    op.drop_constraint("ck_stock_movements_reason", "stock_movements", type_="check")
    op.create_check_constraint(
        "ck_stock_movements_reason", "stock_movements", _reason_check(_REASONS_0003)
    )

    op.drop_column("invoices", "snapshot")

    op.drop_constraint("ck_payments_note_length", "payments", type_="check")
    op.drop_constraint("ck_payments_attempts_non_negative", "payments", type_="check")
    op.drop_constraint("ck_payments_failure_reason_length", "payments", type_="check")
    for column in ("note", "attempts", "failure_reason", "refunded_at", "paid_at"):
        op.drop_column("payments", column)

    op.drop_constraint("ck_orders_cancel_reason", "orders", type_="check")
    op.drop_column("orders", "cancel_reason")

    for table in reversed(NEW_TABLES):
        op.execute(f'DROP TABLE IF EXISTS "{table}" CASCADE')
