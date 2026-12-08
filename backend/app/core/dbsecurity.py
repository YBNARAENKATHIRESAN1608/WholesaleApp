"""Database lock-down checks and the downgrade guard.

Our tables live in Supabase's ``public`` schema, which Supabase exposes through an automatic
REST API. Every table therefore has Row Level Security enabled with no policies and no
privileges for the API roles; the backend connects as the table owner.
"""

from __future__ import annotations

import os
from collections.abc import Mapping

from sqlalchemy import Connection, text

LOCKDOWN_ROLES = ("anon", "authenticated", "service_role")
TEST_SCHEMA_PREFIX = "test_"

_TABLE_PRIVILEGES = "SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER"
_SEQUENCE_PRIVILEGES = "USAGE,SELECT,UPDATE"


class DowngradeRefused(RuntimeError):
    """Raised when a migration downgrade targets a schema that is not a test schema."""


def assert_downgrade_allowed(
    schema: str,
    environ: Mapping[str, str] = os.environ,
    allowed_prefix: str = TEST_SCHEMA_PREFIX,
) -> None:
    """Refuse downgrades of any schema that does not start with ``allowed_prefix``."""
    if schema.startswith(allowed_prefix):
        return
    if environ.get("ALLOW_PUBLIC_DOWNGRADE") == "yes":
        return
    raise DowngradeRefused(
        f"Refusing to downgrade schema '{schema}': only {allowed_prefix} schemas may be "
        "downgraded; set ALLOW_PUBLIC_DOWNGRADE=yes to override"
    )


def lockdown_violations(conn: Connection, schema: str) -> list[str]:
    """Return one message per lock-down problem in ``schema`` (empty list = locked down).

    Every table is read from ``pg_tables`` rather than from a hard-coded list, so a table
    added by a future revision is checked automatically.
    """
    roles = list(LOCKDOWN_ROLES)
    problems: list[str] = []

    tables = conn.execute(
        text(
            "SELECT c.oid, t.tablename, c.relrowsecurity, c.relforcerowsecurity "
            "FROM pg_tables t "
            "JOIN pg_namespace n ON n.nspname = t.schemaname "
            "JOIN pg_class c ON c.relname = t.tablename AND c.relnamespace = n.oid "
            "WHERE t.schemaname = :schema ORDER BY t.tablename"
        ),
        {"schema": schema},
    ).all()
    for _oid, name, rls, force_rls in tables:
        if not rls:
            problems.append(f"table {name}: row level security is not enabled")
        if force_rls:
            problems.append(f"table {name}: FORCE row level security would lock out the owner")

    for table, policy in conn.execute(
        text("SELECT tablename, policyname FROM pg_policies WHERE schemaname = :schema"),
        {"schema": schema},
    ):
        problems.append(f"table {table}: unexpected policy {policy}")

    for name, role in conn.execute(
        text(
            "SELECT c.relname, r.rolname FROM pg_class c "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "CROSS JOIN pg_roles r "
            "WHERE n.nspname = :schema AND c.relkind IN ('r', 'p') "
            "AND r.rolname = ANY(:roles) "
            "AND has_table_privilege(r.oid, c.oid, :privs) "
            "ORDER BY c.relname, r.rolname"
        ),
        {"schema": schema, "roles": roles, "privs": _TABLE_PRIVILEGES},
    ):
        problems.append(f"table {name}: role {role} holds privileges")

    for name, role in conn.execute(
        text(
            "SELECT c.relname, r.rolname FROM pg_class c "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "CROSS JOIN pg_roles r "
            "WHERE n.nspname = :schema AND c.relkind = 'S' "
            "AND r.rolname = ANY(:roles) "
            "AND has_sequence_privilege(r.oid, c.oid, :privs) "
            "ORDER BY c.relname, r.rolname"
        ),
        {"schema": schema, "roles": roles, "privs": _SEQUENCE_PRIVILEGES},
    ):
        problems.append(f"sequence {name}: role {role} holds privileges")

    for objtype, role in conn.execute(
        text(
            "SELECT d.defaclobjtype, r.rolname "
            "FROM pg_default_acl d "
            "JOIN pg_namespace n ON n.oid = d.defaclnamespace "
            "CROSS JOIN LATERAL aclexplode(d.defaclacl) AS a "
            "JOIN pg_roles r ON r.oid = a.grantee "
            "WHERE n.nspname = :schema "
            "AND d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user) "
            "AND r.rolname = ANY(:roles) "
            "ORDER BY d.defaclobjtype, r.rolname"
        ),
        {"schema": schema, "roles": roles},
    ):
        problems.append(f"default privileges ({objtype}): role {role} still granted")

    return problems
