"""fix_demo_gstin.py changes only the demo member's old seed GSTIN, once, with one audit row.

The script is never pointed at the live database here: every test runs on the test schema's
``db_session``, which is rolled back at the end.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.models import Profile
from app.models.engagement import AuditLog

pytestmark = pytest.mark.db

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "fix_demo_gstin.py"
_spec = importlib.util.spec_from_file_location("fix_demo_gstin", SCRIPT)
assert _spec is not None and _spec.loader is not None
fix_demo_gstin = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fix_demo_gstin)

OLD = fix_demo_gstin.OLD
NEW = fix_demo_gstin.NEW


def _member(make_member, db_session, **fields):
    """A profile saved the way a real one is: the script ends its own transaction."""
    profile = make_member(**fields)
    db_session.commit()
    return profile


def _audit_count(db_session) -> int:
    return db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == "member.gstin_fix")
    )


def _gstin_of(db_session, profile) -> str | None:
    db_session.expire_all()
    return db_session.get(Profile, profile.id).gstin


def test_the_constants_are_the_documented_values():
    assert (OLD, NEW) == ("33ABCDE1234F1Z5", "33ABCDE1234F1Z7")


def test_the_old_value_is_fixed_once_with_one_audit_row(make_member, db_session):
    ramesh = _member(make_member, db_session, username="ramesh", gstin=OLD)
    assert fix_demo_gstin.old_value_count(db_session) == 1
    assert fix_demo_gstin.fix(db_session) is True
    assert _gstin_of(db_session, ramesh) == NEW
    assert fix_demo_gstin.old_value_count(db_session) == 0
    assert _audit_count(db_session) == 1
    entry = db_session.scalar(select(AuditLog).where(AuditLog.action == "member.gstin_fix"))
    assert entry.entity_type == "profile"
    assert entry.entity_id == str(ramesh.id)
    assert entry.details == {"username": "ramesh", "gstin": [OLD, NEW]}


def test_a_second_run_changes_nothing_and_adds_no_audit_row(make_member, db_session):
    ramesh = _member(make_member, db_session, username="ramesh", gstin=OLD)
    assert fix_demo_gstin.fix(db_session) is True
    assert fix_demo_gstin.fix(db_session) is False
    assert _gstin_of(db_session, ramesh) == NEW
    assert _audit_count(db_session) == 1


def test_a_different_gstin_on_ramesh_is_left_alone(make_member, db_session):
    ramesh = _member(make_member, db_session, username="ramesh", gstin="29ABCDE1234F1ZW")
    assert fix_demo_gstin.fix(db_session) is False
    assert _gstin_of(db_session, ramesh) == "29ABCDE1234F1ZW"
    assert _audit_count(db_session) == 0


def test_another_username_with_the_old_value_is_left_alone(make_member, db_session):
    other = _member(make_member, db_session, username="not.ramesh", gstin=OLD)
    assert fix_demo_gstin.old_value_count(db_session) == 0
    assert fix_demo_gstin.fix(db_session) is False
    assert _gstin_of(db_session, other) == OLD
    assert _audit_count(db_session) == 0


def test_the_read_only_count_changes_nothing(make_member, db_session):
    ramesh = _member(make_member, db_session, username="ramesh", gstin=OLD)
    before = _audit_count(db_session)
    assert fix_demo_gstin.old_value_count(db_session) == 1
    assert fix_demo_gstin.old_value_count(db_session) == 1
    assert _gstin_of(db_session, ramesh) == OLD
    assert _audit_count(db_session) == before
