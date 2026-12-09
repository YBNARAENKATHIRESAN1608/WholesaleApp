"""Initial schema: profiles, with the Supabase API lock-down.

Revision ID: 0001
Revises:
Create Date: 2026-12-08

This revision is applied to the live database and must never be edited. Later tables arrive
as new revisions, each calling its own copy of ``_lock_down``.
"""

import sqlalchemy as sa

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

# Roles that Supabase uses for its automatic REST/GraphQL API. They are absent on a
# self-hosted Postgres, hence the existence checks.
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


def _revoke_default_privileges() -> None:
    """Stop the schema from granting new tables, sequences and functions to the API roles."""
    op.execute(
        f"""
        DO $$
        DECLARE r text;
        BEGIN
          FOREACH r IN ARRAY {_ROLES_SQL} LOOP
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
              EXECUTE format(
                'ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON TABLES FROM %I',
                current_schema(), r);
              EXECUTE format(
                'ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON SEQUENCES FROM %I',
                current_schema(), r);
              EXECUTE format(
                'ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON FUNCTIONS FROM %I',
                current_schema(), r);
            END IF;
          END LOOP;
        END $$
        """
    )


def upgrade() -> None:
    _revoke_default_privileges()

    op.create_table(
        "profiles",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("username", sa.Text(), nullable=False),
        sa.Column("role", sa.Text(), server_default="member", nullable=False),
        sa.Column("business_name", sa.Text(), nullable=True),
        sa.Column("contact_name", sa.Text(), nullable=True),
        sa.Column("phone", sa.Text(), nullable=True),
        sa.Column("gstin", sa.Text(), nullable=True),
        sa.Column("address", sa.Text(), nullable=True),
        sa.Column("state", sa.Text(), nullable=True),
        sa.Column("state_code", sa.String(length=2), nullable=True),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column(
            "must_change_password", sa.Boolean(), server_default=sa.text("true"), nullable=False
        ),
        sa.Column("credit_allowed", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("password_changed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("role IN ('member', 'admin')", name="ck_profiles_role"),
        sa.CheckConstraint("username ~ '^[a-z0-9_.-]{3,32}$'", name="ck_profiles_username_format"),
        sa.PrimaryKeyConstraint("id", name="pk_profiles"),
        sa.UniqueConstraint("username", name="uq_profiles_username"),
    )

    _lock_down("profiles")
    _lock_down("alembic_version")


def downgrade() -> None:
    # Only ever runs against test_ schemas: alembic/env.py refuses every other schema.
    op.execute("DROP TABLE IF EXISTS profiles CASCADE")
