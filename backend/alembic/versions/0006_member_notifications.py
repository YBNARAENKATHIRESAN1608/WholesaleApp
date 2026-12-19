"""Member notification inbox: the member_notifications table.

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-19

Revisions 0001-0005 are applied to the live database and are never edited. This revision is NOT
applied to the live database by the plan that adds it (quick task 261219-cur): it is tried on
throwaway ``test_`` schemas only, and applied live later, after the owner's OK, with
``scripts/check_supabase.py`` run before (``--allow-pending-upgrade``) and after.

``member_notifications`` holds one short plain-English row per member-facing order, payment or
account event, written in the same transaction as the event. The new table gets the Supabase API
lock-down (RLS on, no policies, no API-role privileges). No extension, no trigger, no data change.
"""

import sqlalchemy as sa

from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

# Tables created by this revision. scripts/check_supabase.py reads this to know which live tables
# are still waiting for this revision while the live schema is behind head.
NEW_TABLES = ("member_notifications",)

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
        "member_notifications",
        *_id("member_notifications"),
        sa.Column("member_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("order_id", sa.Uuid(), nullable=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
        sa.ForeignKeyConstraint(
            ["member_id"],
            ["profiles.id"],
            name="fk_member_notifications_member_id_profiles",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["order_id"],
            ["orders.id"],
            name="fk_member_notifications_order_id_orders",
            ondelete="SET NULL",
        ),
        sa.CheckConstraint(
            "kind IN ('order_status', 'payment', 'account')", name="ck_member_notifications_kind"
        ),
        sa.CheckConstraint(
            "length(title) BETWEEN 1 AND 120", name="ck_member_notifications_title_length"
        ),
        sa.CheckConstraint("length(body) <= 300", name="ck_member_notifications_body_length"),
    )
    op.create_index(
        "ix_member_notifications_member_id_created_at",
        "member_notifications",
        ["member_id", sa.text("created_at DESC")],
    )

    for table in NEW_TABLES:
        _lock_down(table)


def downgrade() -> None:
    """Only ever runs on test_ schemas (env.py refuses every other schema)."""
    for table in reversed(NEW_TABLES):
        op.execute(f'DROP TABLE IF EXISTS "{table}" CASCADE')
