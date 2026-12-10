"""Account requests, number counters, order timeline columns, idempotency key, profile e-mail.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-10

Revisions 0001-0003 are applied to the live database and are never edited. This revision adds
(D-14, D-21, D-24):

* ``account_requests``: the pre-account "ask for an account" workflow (AUTH-08);
* ``number_counters``: one gap-free counter per (kind, financial year) for order numbers and
  invoice numbers;
* ``orders.confirmed_at / packed_at / dispatched_at / delivered_at``: the status timeline,
  ``orders.idempotency_key`` (a retried "place order" never creates a second order) and an index
  on ``orders.placed_at``;
* ``profiles.email``: where the member's account mails go.

Both new tables get the Supabase API lock-down. No extension, no trigger, no data change.
"""

import sqlalchemy as sa

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None

# Tables created by this revision. scripts/check_supabase.py reads this to know which live tables
# are still waiting for this revision while the live schema is behind head.
NEW_TABLES = ("account_requests", "number_counters")

_ROLES_SQL = "ARRAY['anon', 'authenticated', 'service_role']"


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
    op.create_table(
        "account_requests",
        *_id("account_requests"),
        sa.Column("username", sa.Text(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("business_name", sa.Text(), nullable=False),
        sa.Column("contact_name", sa.Text(), nullable=False),
        sa.Column("phone", sa.Text(), nullable=False),
        sa.Column("email", sa.Text(), nullable=False),
        sa.Column("gstin", sa.Text(), nullable=True),
        sa.Column("address", sa.Text(), nullable=False),
        sa.Column("state", sa.Text(), nullable=False),
        sa.Column("state_code", sa.String(length=2), nullable=False),
        sa.Column("status", sa.Text(), server_default="pending", nullable=False),
        sa.Column("reject_reason", sa.Text(), nullable=True),
        sa.Column("token_hash", sa.Text(), nullable=False),
        sa.Column("decided_by", sa.Uuid(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
        sa.ForeignKeyConstraint(
            ["decided_by"],
            ["profiles.id"],
            name="fk_account_requests_decided_by_profiles",
            ondelete="SET NULL",
        ),
        sa.UniqueConstraint("token_hash", name="uq_account_requests_token_hash"),
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'rejected')", name="ck_account_requests_status"
        ),
    )
    op.create_index(
        "uq_account_requests_pending_username",
        "account_requests",
        ["username"],
        unique=True,
        postgresql_where=sa.text("status = 'pending'"),
    )
    op.create_index(
        "ix_account_requests_status_created", "account_requests", ["status", "created_at"]
    )

    op.create_table(
        "number_counters",
        *_id("number_counters"),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("financial_year", sa.String(length=7), nullable=False),
        sa.Column("last_seq", sa.Integer(), nullable=False),
        *_timestamps(),
        sa.UniqueConstraint(
            "kind", "financial_year", name="uq_number_counters_kind_financial_year"
        ),
        sa.CheckConstraint("kind IN ('order', 'invoice')", name="ck_number_counters_kind"),
        sa.CheckConstraint("last_seq > 0", name="ck_number_counters_last_seq_positive"),
    )

    for column in ("confirmed_at", "packed_at", "dispatched_at", "delivered_at"):
        op.add_column("orders", sa.Column(column, sa.DateTime(timezone=True), nullable=True))
    op.add_column("orders", sa.Column("idempotency_key", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_orders_idempotency_key_length",
        "orders",
        "idempotency_key IS NULL OR length(idempotency_key) BETWEEN 8 AND 64",
    )
    op.create_index(
        "uq_orders_member_idempotency_key",
        "orders",
        ["member_id", "idempotency_key"],
        unique=True,
        postgresql_where=sa.text("idempotency_key IS NOT NULL"),
    )
    op.create_index("ix_orders_placed_at", "orders", ["placed_at"])

    op.add_column("profiles", sa.Column("email", sa.Text(), nullable=True))

    for table in NEW_TABLES:
        _lock_down(table)


def downgrade() -> None:
    """Only ever runs on test_ schemas (env.py refuses every other schema)."""
    op.drop_column("profiles", "email")

    op.drop_index("ix_orders_placed_at", table_name="orders")
    op.drop_index("uq_orders_member_idempotency_key", table_name="orders")
    op.drop_constraint("ck_orders_idempotency_key_length", "orders", type_="check")
    op.drop_column("orders", "idempotency_key")
    for column in ("delivered_at", "dispatched_at", "packed_at", "confirmed_at"):
        op.drop_column("orders", column)

    for table in reversed(NEW_TABLES):
        op.execute(f'DROP TABLE IF EXISTS "{table}" CASCADE')
