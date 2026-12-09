"""Member and admin account administration (AUTH-01, AUTH-04, AUTH-05; D-01, D-02, D-03).

Supabase Auth holds the credentials and Postgres holds the profile. The auth user id is the
profile id, so the auth user is created first and every later step keeps the two consistent.
A temporary password is returned to the caller and goes nowhere else: it is never logged and
never passed to ``audit.record``.
"""

from __future__ import annotations

import logging
import re
from typing import Any
from uuid import UUID

from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.core.pagination import Page, PageParams, like_escape, paginate, parse_sort
from app.models import Profile
from app.services import audit
from app.services.auth_admin import (
    AuthAdmin,
    AuthAdminError,
    AuthAdminUserExists,
    AuthAdminWeakPassword,
    member_email,
)
from app.services.gst_states import GSTIN_RE, state_name
from app.services.passwords import generate_temporary_password
from app.services.profiles import Principal

logger = logging.getLogger(__name__)

USERNAME_RE = re.compile(r"^[a-z0-9_.-]{3,32}$")
MAX_SEARCH_LENGTH = 64

SORTS = {
    "username": Profile.username,
    "business_name": Profile.business_name,
    "created_at": Profile.created_at,
}


# ---- input normalisers (raise ValueError with a message safe to show) -----------------------


def normalise_username(value: str) -> str:
    username = value.strip().lower()
    if not USERNAME_RE.match(username):
        raise ValueError("Username is 3 to 32 characters: a-z, 0-9, dot, dash or underscore.")
    return username


def normalise_phone(value: str) -> str:
    digits = value.strip().replace(" ", "").replace("-", "")
    if digits.startswith("+91"):
        digits = digits[3:]
    elif digits.startswith("91") and len(digits) == 12:
        digits = digits[2:]
    elif digits.startswith("0") and len(digits) == 11:
        digits = digits[1:]
    if len(digits) != 10 or not digits.isdigit() or not digits.isascii():
        raise ValueError("Enter a 10-digit mobile number.")
    return digits


def normalise_gstin(value: str, state_code: str | None = None) -> str:
    gstin = value.strip().upper()
    if not GSTIN_RE.match(gstin):
        raise ValueError("GSTIN must be 15 characters in the standard format")
    if state_code is not None and gstin[:2] != state_code:
        raise ValueError("The first two digits of the GSTIN must match the state code")
    return gstin


def _invalid(exc: ValueError) -> ApiError:
    return ApiError(422, str(exc), "validation_error")


# ---- reads ----------------------------------------------------------------------------------


def get_account(db: Session, member_id: UUID) -> Profile:
    profile = db.get(Profile, member_id)
    if profile is None:
        raise ApiError(404, "Account not found", "not_found")
    return profile


def list_accounts(
    db: Session,
    q: str | None,
    role: str | None,
    is_active: bool | None,
    sort: str | None,
    params: PageParams,
    to_item: Any,
) -> Page:
    stmt = select(Profile)
    term = (q or "").strip()[:MAX_SEARCH_LENGTH]
    if term:
        pattern = f"%{like_escape(term)}%"
        stmt = stmt.where(
            or_(
                Profile.username.ilike(pattern, escape="\\"),
                Profile.business_name.ilike(pattern, escape="\\"),
                Profile.contact_name.ilike(pattern, escape="\\"),
                Profile.phone.ilike(pattern, escape="\\"),
            )
        )
    if role is not None:
        stmt = stmt.where(Profile.role == role)
    if is_active is not None:
        stmt = stmt.where(Profile.is_active.is_(is_active))
    stmt = stmt.order_by(*parse_sort(sort, SORTS, "-created_at", tiebreaker=Profile.id))
    return paginate(db, stmt, params, to_item)


# ---- create ---------------------------------------------------------------------------------


def create_account(
    db: Session, auth_admin: AuthAdmin, actor: Principal, data: Any
) -> tuple[Profile, str]:
    """Create the auth user, then the profile and its audit row; return the temporary password."""
    try:
        username = normalise_username(data.username)
        phone = normalise_phone(data.phone) if data.phone else None
        gstin = normalise_gstin(data.gstin, data.state_code) if data.gstin else None
    except ValueError as exc:
        raise _invalid(exc) from None

    db.execute(
        text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"user:{username}"}
    )
    if db.scalar(select(Profile.id).where(Profile.username == username)) is not None:
        raise ApiError(409, "Username already exists", "username_taken")

    temp = generate_temporary_password()
    email = member_email(username)
    try:
        user_id = auth_admin.create_user(email, temp)
    except AuthAdminUserExists:
        # An auth user without a profile is the leftover of an earlier half-failed create: adopt
        # it. The advisory lock above stops a second admin from replacing a password that this
        # request has just handed out.
        user_id = _adopt_orphan(db, auth_admin, email, temp)
    except AuthAdminWeakPassword:
        raise ApiError(502, "Account service refused the password", "auth_policy") from None
    except AuthAdminError:
        raise ApiError(502, "Account service unavailable", "auth_unavailable") from None

    try:
        profile = Profile(
            id=user_id,
            username=username,
            role=data.role,
            must_change_password=True,
            is_active=True,
            business_name=data.business_name,
            contact_name=data.contact_name,
            phone=phone,
            gstin=gstin,
            address=data.address,
            state_code=data.state_code,
            state=state_name(data.state_code) if data.state_code else None,
        )
        db.add(profile)
        audit.record(
            db, actor.user_id, "member.create", "profile", str(user_id),
            {"username": username, "role": data.role},
        )
        db.commit()
    except Exception:
        # Undo the auth user so the username is not stuck; a failure here leaves a harmless
        # orphan that the next create of this username adopts.
        db.rollback()
        try:
            auth_admin.delete_user(user_id)
        except AuthAdminError:
            logger.warning("Orphan auth user %s left after a failed create", user_id)
        raise
    logger.info("Account %s created by %s", user_id, actor.user_id)
    return profile, temp


def _adopt_orphan(db: Session, auth_admin: AuthAdmin, email: str, temp: str) -> UUID:
    try:
        user_id = auth_admin.find_user_id(email)
        if user_id is None or db.get(Profile, user_id) is not None:
            raise ApiError(409, "Username already exists", "username_taken")
        auth_admin.update_password(user_id, temp)
    except AuthAdminWeakPassword:
        raise ApiError(502, "Account service refused the password", "auth_policy") from None
    except AuthAdminError:
        raise ApiError(502, "Account service unavailable", "auth_unavailable") from None
    return user_id


# ---- reset password (AUTH-05) -----------------------------------------------------------------


def reset_password(db: Session, auth_admin: AuthAdmin, actor: Principal, member_id: UUID) -> str:
    """Give the account a new temporary password and sign every old session out.

    Flag first: ``must_change_password`` is committed before the password changes, so every
    token the member already holds is stuck behind the change-password gate even if a later step
    fails. A failed password update leaves the flag set (fail closed) and the old password intact.
    """
    profile = get_account(db, member_id)
    profile.must_change_password = True
    audit.record(
        db, actor.user_id, "member.reset_password", "profile", str(profile.id),
        {"username": profile.username},
    )
    db.commit()

    temp = generate_temporary_password()
    try:
        auth_admin.update_password(profile.id, temp)
    except AuthAdminWeakPassword:
        raise ApiError(502, "Account service refused the password", "auth_policy") from None
    except AuthAdminError:
        raise ApiError(502, "Password reset failed", "password_reset_failed") from None

    try:
        auth_admin.revoke_all_sessions(profile.id, member_email(profile.username), temp)
    except AuthAdminError:
        logger.warning("Sessions of account %s could not be revoked after a reset", profile.id)
    logger.info("Password of account %s reset by %s", profile.id, actor.user_id)
    return temp
