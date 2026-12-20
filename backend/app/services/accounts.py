"""Member and admin account administration (AUTH-01, AUTH-04, AUTH-05; D-01, D-02, D-03).

Supabase Auth holds the credentials and Postgres holds the profile. The auth user id is the
profile id, so the auth user is created first and every later step keeps the two consistent.
A temporary password is returned to the caller and goes nowhere else: it is never logged and
never passed to ``audit.record``.
"""

from __future__ import annotations

import logging
import re
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi.exceptions import RequestValidationError
from sqlalchemy import delete, exists, or_, select, text
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.core.pagination import Page, PageParams, like_escape, paginate, parse_sort
from app.models import DeviceToken, Profile
from app.models.profile import AccountRequest
from app.services import audit, inbox
from app.services.auth_admin import (
    AuthAdmin,
    AuthAdminError,
    AuthAdminUserExists,
    AuthAdminWeakPassword,
    member_email,
)
from app.services.emailcheck import check_email
from app.services.gst_states import GSTIN_RE, gstin_checksum_ok, state_name
from app.services.passwords import generate_temporary_password
from app.services.profiles import Principal

logger = logging.getLogger(__name__)

USERNAME_RE = re.compile(r"^[a-z0-9_.-]{3,32}$")
MAX_SEARCH_LENGTH = 64
GSTIN_CHECK_MESSAGE = (
    "That GSTIN does not look right. It has 15 letters and numbers, and the last character "
    "is a check letter. Check each character."
)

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


def normalise_gstin(value: str, state_code: str | None = None, *, check_digit: bool = True) -> str:
    """Upper-case and check a GSTIN. ``check_digit=False`` skips only the last-character check,
    for a stored value nobody changed (IN-10); the format and the state prefix are always checked.
    """
    gstin = value.strip().upper()
    if not GSTIN_RE.match(gstin):
        raise ValueError("GSTIN must be 15 characters in the standard format")
    if state_code is not None and gstin[:2] != state_code:
        raise ValueError("The first two digits of the GSTIN must match the state code")
    if check_digit and not gstin_checksum_ok(gstin):
        raise ValueError(GSTIN_CHECK_MESSAGE)
    return gstin


def _invalid(exc: ValueError) -> ApiError:
    return ApiError(422, str(exc), "validation_error")


def _invalid_gstin(exc: ValueError) -> RequestValidationError:
    """The same field-shaped 422 the request models give, so the edit form marks the GSTIN field."""
    return RequestValidationError(
        [{"loc": ("body", "gstin"), "msg": f"Value error, {exc}", "type": "value_error"}]
    )


# ---- pending account requests (Pitfall 8) -----------------------------------------------------


def _waiting_on_request():
    """SQL test: this profile belongs to an account request that is still pending.

    Such a profile is decided only on the Requests screen, so the Members screen neither lists
    nor changes it (an activate here would skip the request, its audit row and the e-mail).
    """
    return exists().where(AccountRequest.user_id == Profile.id, AccountRequest.status == "pending")


def _pending_request_error() -> ApiError:
    return ApiError(409, "This account is waiting on the Requests screen", "pending_request")


# ---- reads ----------------------------------------------------------------------------------


def get_account(db: Session, member_id: UUID) -> Profile:
    profile = db.scalars(
        select(Profile).where(Profile.id == member_id, ~_waiting_on_request())
    ).one_or_none()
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
    stmt = select(Profile).where(~_waiting_on_request())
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
        contact_email = check_email(data.email) if getattr(data, "email", None) else None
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
            email=contact_email,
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


def reset_password(
    db: Session, auth_admin: AuthAdmin, actor: Principal, member_id: UUID
) -> tuple[str, datetime, datetime]:
    """Give the account a new temporary password and sign every old session out.

    Flag first: ``must_change_password`` is committed before the password changes, so every
    token the member already holds is stuck behind the change-password gate even if a later step
    fails. A failed password update leaves the flag set (fail closed) and the old password intact.

    The same commit deletes the account's push tokens (WR-02, D-12): a reset is the owner's tool
    for a lost or shared phone, and that phone cannot remove its own token once its session is
    revoked. The member's phone registers again after the next sign-in.

    Returns the temporary password and the account's ``updated_at`` before and after the flag
    change, so an open edit page can move its version on without a false "changed by someone
    else" (T-02-43).
    """
    profile = _lock_target(db, member_id)
    previous_updated_at = profile.updated_at
    profile.must_change_password = True
    db.execute(delete(DeviceToken).where(DeviceToken.member_id == profile.id))
    audit.record(
        db, actor.user_id, "member.reset_password", "profile", str(profile.id),
        {"username": profile.username},
    )
    db.commit()
    db.refresh(profile)  # the new updated_at is set by the database
    updated_at = profile.updated_at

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
    return temp, previous_updated_at, updated_at


# ---- deactivate, activate, edit (AUTH-04; D-03, D-14) ----------------------------------------

EDITABLE = (
    "role",
    "business_name",
    "contact_name",
    "phone",
    "email",
    "gstin",
    "address",
    "state_code",
    "state",
)
REQUIRED_FOR_MEMBER = ("business_name", "contact_name", "phone", "address", "state_code")


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


def _lock_active_admins(db: Session) -> list[UUID]:
    """Lock every active admin row (in id order, so two requests cannot deadlock) and list them."""
    stmt = (
        select(Profile)
        .where(Profile.role == "admin", Profile.is_active.is_(True))
        .order_by(Profile.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return [admin.id for admin in db.scalars(stmt)]


def _lock_target(db: Session, member_id: UUID) -> Profile:
    stmt = (
        select(Profile)
        .where(Profile.id == member_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    profile = db.scalars(stmt).one_or_none()
    if profile is None:
        raise ApiError(404, "Account not found", "not_found")
    # Before any Supabase call: a pending profile is decided on the Requests screen only.
    waiting = db.scalar(
        select(AccountRequest.id)
        .where(AccountRequest.user_id == member_id, AccountRequest.status == "pending")
        .limit(1)
    )
    if waiting is not None:
        raise _pending_request_error()
    return profile


def _guard_admin_change(
    db: Session,
    actor: Principal,
    target: Profile,
    *,
    deactivating: bool,
    new_role: str | None,
    active_admins: list[UUID],
) -> None:
    """D-03: nobody locks themselves out, and the last active admin always stays an admin."""
    demoting = new_role is not None and new_role != "admin"
    if not (deactivating or demoting):
        return
    if target.id == actor.user_id:
        raise ApiError(
            409, "You cannot change or deactivate your own account", "cannot_modify_self"
        )
    if target.id in active_admins and len(active_admins) <= 1:
        raise ApiError(409, "The last active admin cannot be removed", "last_admin")


def _lock_for_guard(db: Session, member_id: UUID) -> tuple[Profile, list[UUID]]:
    """Admins first, then the target: one lock order everywhere, so no deadlock."""
    active_admins = _lock_active_admins(db)
    return _lock_target(db, member_id), active_admins


def deactivate_account(
    db: Session, auth_admin: AuthAdmin, actor: Principal, member_id: UUID
) -> tuple[Profile, str | None, datetime]:
    """Switch the account off at once (``authenticate`` checks ``is_active`` on every request).

    The Supabase ban comes after the commit and blocks new sign-ins and refreshes; if it fails
    the response still succeeds with the warning ``login_block_pending`` (D-14). The account's
    ``updated_at`` from before the change is returned too, so an open edit page can tell whether
    anyone else changed the account in between (T-02-43).
    """
    target, active_admins = _lock_for_guard(db, member_id)
    previous_updated_at = target.updated_at
    if not target.is_active:
        return target, None, previous_updated_at
    _guard_admin_change(
        db, actor, target, deactivating=True, new_role=None, active_admins=active_admins
    )
    target.is_active = False
    # The phones of a deactivated member must not keep receiving that member's pushes (D-12).
    db.execute(delete(DeviceToken).where(DeviceToken.member_id == target.id))
    audit.record(
        db, actor.user_id, "member.deactivate", "profile", str(target.id),
        {"username": target.username},
    )
    db.commit()
    db.refresh(target)  # the new updated_at is set by the database

    warning = None
    try:
        auth_admin.set_banned(target.id, True)
    except AuthAdminError:
        logger.warning("Account %s is inactive but its login could not be blocked", target.id)
        warning = "login_block_pending"
    logger.info("Account %s deactivated by %s", target.id, actor.user_id)
    return target, warning, previous_updated_at


def activate_account(
    db: Session, auth_admin: AuthAdmin, actor: Principal, member_id: UUID
) -> tuple[Profile, datetime]:
    """Lift the Supabase ban first; if that fails nothing changes (the account stays off).

    Also returns the account's ``updated_at`` from before the change (see ``deactivate_account``).
    """
    target = _lock_target(db, member_id)
    previous_updated_at = target.updated_at
    if target.is_active:
        return target, previous_updated_at
    try:
        auth_admin.set_banned(target.id, False)
    except AuthAdminError:
        raise ApiError(502, "Account service unavailable", "auth_unavailable") from None
    target.is_active = True
    audit.record(
        db, actor.user_id, "member.activate", "profile", str(target.id),
        {"username": target.username},
    )
    db.commit()
    db.refresh(target)  # the new updated_at is set by the database
    logger.info("Account %s reactivated by %s", target.id, actor.user_id)
    return target, previous_updated_at


def set_credit_allowed(db: Session, actor: Principal, member_id: UUID, allowed: bool) -> Profile:
    """Switch "pay later on credit" on or off for one member (PAY-04, D-07).

    Off by default. Only a member profile can have it (an admin or staff account gets 409
    ``not_a_member``). The row is locked, the change and its audit row are one commit, and a
    request that leaves the value as it is writes nothing. Orders already placed on credit are
    never touched.
    """
    target = _lock_target(db, member_id)
    if target.role != "member":
        raise ApiError(409, "Only member accounts can have credit", "not_a_member")
    if target.credit_allowed != allowed:
        target.credit_allowed = allowed
        audit.record(
            db, actor.user_id, "member.credit_on" if allowed else "member.credit_off",
            "profile", str(target.id),
            {"username": target.username, "business_name": target.business_name},
        )
        inbox.credit_changed(db, target.id, allowed)
    db.commit()
    db.refresh(target)
    return target


def update_account(db: Session, actor: Principal, member_id: UUID, data: Any) -> Profile:
    """Edit details or role. The username is immutable: it is the sign-in e-mail."""
    fields = set(data.model_fields_set) - {"expected_updated_at"}
    new_role = data.role if "role" in fields else None
    if new_role is None:
        fields.discard("role")

    if new_role is not None:
        target, active_admins = _lock_for_guard(db, member_id)
    else:
        target, active_admins = _lock_target(db, member_id), []
    if data.expected_updated_at is not None and _as_utc(data.expected_updated_at) != _as_utc(
        target.updated_at
    ):
        raise ApiError(409, "This account was changed by someone else", "changed_elsewhere")
    if new_role is not None:
        _guard_admin_change(
            db, actor, target, deactivating=False, new_role=new_role,
            active_admins=active_admins,
        )

    before = {name: getattr(target, name) for name in EDITABLE}
    values = {name: getattr(data, name) for name in fields}
    role = values.get("role", target.role)
    try:
        if values.get("phone"):
            values["phone"] = normalise_phone(values["phone"])
        if values.get("email"):
            values["email"] = check_email(values["email"])
        state_code = values.get("state_code", target.state_code)
        if "state_code" in values:
            values["state"] = state_name(state_code) if state_code else None
        if "gstin" in values or "state_code" in values:
            gstin = values.get("gstin", target.gstin)
            if gstin:
                # IN-10: the check digit is checked only for a GSTIN that is new or changed, so a
                # member saved before that rule can still be edited (the phone, say) unchanged.
                unchanged = gstin.strip().upper() == (target.gstin or "")
                try:
                    values["gstin"] = normalise_gstin(
                        gstin, state_code, check_digit=not unchanged
                    )
                except ValueError as exc:
                    raise _invalid_gstin(exc) from None
        required = REQUIRED_FOR_MEMBER if role == "member" else ("contact_name",)
        cleared = [name for name in required if name in values and values[name] is None]
        if cleared:
            raise ValueError("Required for this role: " + ", ".join(cleared))
        if new_role == "member" and target.role != "member":
            # Becoming a member: check the profile as it will be after this change (sent values over
            # stored ones), so an admin with empty business details cannot become a member.
            missing = [
                name
                for name in REQUIRED_FOR_MEMBER
                if not str(values.get(name, getattr(target, name)) or "").strip()
            ]
            if missing:
                raise ValueError("Required for this role: " + ", ".join(missing))
    except ValueError as exc:
        raise _invalid(exc) from None

    for name, value in values.items():
        setattr(target, name, value)
    after = {name: getattr(target, name) for name in EDITABLE}
    if after != before:
        audit.record(
            db, actor.user_id, "member.update", "profile", str(target.id),
            audit.changed_fields(before, after),
        )
    db.commit()
    return target
