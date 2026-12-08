"""Database lock-down checks and the downgrade guard.

Our tables live in Supabase's ``public`` schema, which Supabase exposes through an automatic
REST API. Every table therefore has Row Level Security enabled with no policies and no
privileges for the API roles; the backend connects as the table owner.
"""

from __future__ import annotations

import os
from collections.abc import Collection, Mapping

from sqlalchemy import Connection, text

LOCKDOWN_ROLES = ("anon", "authenticated", "service_role")
TEST_SCHEMA_PREFIX = "test_"

# Relation kinds whose privileges are checked: anything PostgREST could expose.
RELATION_KINDS = {
    "r": "table",
    "p": "table",
    "v": "view",
    "m": "materialized view",
    "f": "foreign table",
}

_TABLE_PRIVILEGES = "SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER"
_COLUMN_PRIVILEGES = "SELECT,INSERT,UPDATE,REFERENCES"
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


def lockdown_violations(
    conn: Connection,
    schema: str,
    *,
    ignored_default_acl_grantors: Collection[str] = (),
) -> list[str]:
    """Return one message per lock-down problem in ``schema`` (empty list = locked down).

    Every object is read from the catalogue rather than from a hard-coded list, so anything
    added by a future revision is checked automatically (WR-09):

    * tables: RLS enabled, not forced, no policies;
    * tables, partitioned tables, views, materialized views and foreign tables: no table-level
      and no column-level privilege for the API roles (a view runs with its owner's rights and
      bypasses RLS, so a granted view leaks whatever it selects);
    * sequences: no privilege for the API roles;
    * functions and procedures: no EXECUTE for the API roles (PUBLIC grants count);
    * default privileges set by ANY grantor, for this schema or globally, that would grant new
      objects to the API roles or PUBLIC.

    ``ignored_default_acl_grantors`` names grantor roles whose default privileges cannot be
    changed from this connection (on Supabase: ``supabase_admin``). They are skipped only while
    the connected role is not a member of them; anything such a role creates in the schema is
    still caught by the object checks above.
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

    for name, kind, role, whole in conn.execute(
        text(
            "SELECT c.relname, c.relkind::text, r.rolname, "
            "has_table_privilege(r.oid, c.oid, :privs) AS whole "
            "FROM pg_class c "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "CROSS JOIN pg_roles r "
            "WHERE n.nspname = :schema AND c.relkind = ANY(:kinds) "
            "AND r.rolname = ANY(:roles) "
            "AND (has_table_privilege(r.oid, c.oid, :privs) "
            "     OR has_any_column_privilege(r.oid, c.oid, :column_privs)) "
            "ORDER BY c.relname, r.rolname"
        ),
        {
            "schema": schema,
            "roles": roles,
            "kinds": list(RELATION_KINDS),
            "privs": _TABLE_PRIVILEGES,
            "column_privs": _COLUMN_PRIVILEGES,
        },
    ):
        what = RELATION_KINDS.get(kind, "relation")
        held = "privileges" if whole else "column privileges"
        problems.append(f"{what} {name}: role {role} holds {held}")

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

    for signature, role in conn.execute(
        text(
            "SELECT p.oid::regprocedure::text, r.rolname FROM pg_proc p "
            "JOIN pg_namespace n ON n.oid = p.pronamespace "
            "CROSS JOIN pg_roles r "
            "WHERE n.nspname = :schema AND r.rolname = ANY(:roles) "
            "AND has_function_privilege(r.oid, p.oid, 'EXECUTE') "
            "ORDER BY 1, r.rolname"
        ),
        {"schema": schema, "roles": roles},
    ):
        problems.append(f"function {signature}: role {role} can execute it")

    for objtype, grantor, grantee, scope in conn.execute(
        text(
            "SELECT DISTINCT d.defaclobjtype::text, g.rolname, "
            "CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END, "
            "CASE WHEN d.defaclnamespace = 0 THEN 'all schemas' ELSE n.nspname END "
            "FROM pg_default_acl d "
            "LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace "
            "JOIN pg_roles g ON g.oid = d.defaclrole "
            "CROSS JOIN LATERAL aclexplode(d.defaclacl) AS a "
            "LEFT JOIN pg_roles r ON r.oid = a.grantee "
            "WHERE (n.nspname = :schema OR d.defaclnamespace = 0) "
            "AND (a.grantee = 0 OR r.rolname = ANY(:roles)) "
            "AND NOT (g.rolname = ANY(:ignored) "
            "         AND NOT pg_has_role(current_user, g.oid, 'MEMBER')) "
            "ORDER BY 1, 2, 3"
        ),
        {"schema": schema, "roles": roles, "ignored": list(ignored_default_acl_grantors)},
    ):
        problems.append(
            f"default privileges ({objtype}) set by {grantor} for {scope}: "
            f"role {grantee} still granted"
        )

    return problems
