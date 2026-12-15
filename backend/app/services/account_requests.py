"""Account requests: a would-be retailer asks for an account without getting any access (AUTH-08).

The requester picks a username and password. The Supabase user is created already banned (one
Admin API call), the profile is an inactive member and the request row is pending, so nothing
can be signed in or ordered until an admin accepts (plan 03-06). The status token that the app
keeps is random and 256 bits wide; only its SHA-256 hash is stored.

Nothing here logs the request body, password, token, e-mail or phone (T-03-32).
"""

from __future__ import annotations

import hashlib
import logging
import secrets
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import ApiError
from app.core.pagination import Page, PageParams, like_escape, paginate, parse_sort
from app.models.engagement import AuditLog
from app.models.profile import AccountRequest, Profile
from app.services import audit
from app.services.auth_admin import (
    AuthAdmin,
    AuthAdminError,
    AuthAdminUserExists,
    AuthAdminWeakPassword,
    member_email,
)
from app.services.gst_states import state_name

logger = logging.getLogger(__name__)

# The audit detail that holds the SHA-256 of the submit's idempotency key (WR-03). The name must
# not contain "token", "password" or "secret", or audit.record would drop it.
SUBMIT_KEY_DETAIL = "submit_key_sha256"

# The privacy-notice versions this server knows (D-20). A new notice text adds its date here and
# moves CURRENT_PRIVACY_NOTICE_VERSION; an app that sends none is recorded as the current one.
PRIVACY_NOTICE_VERSIONS: tuple[str, ...] = ("2026-12-10",)
CURRENT_PRIVACY_NOTICE_VERSION = "2026-12-10"


def hash_token(token: str) -> str:
    """SHA-256 (hex) of the status token: the only form of it that is stored."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _new_token() -> str:
    return secrets.token_urlsafe(32)


def _invalid_token() -> ApiError:
    return ApiError(401, "Invalid status token", "invalid_status_token")


STRONGER_CHOICE_MESSAGE = (
    "Choose a stronger password: at least 10 characters, not easy to guess."
)


def _weak_password() -> ApiError:
    """The account service refused the chosen password (its own policy, WR-04).

    The requester can fix this, so it is a 422 field error on ``password``, not a 502. It still
    uses one rate-limit attempt: the limiter has no way to give back a single hit.
    """
    return ApiError(
        422,
        STRONGER_CHOICE_MESSAGE,
        "weak_password",
        extra={"fields": {"password": STRONGER_CHOICE_MESSAGE}},
    )


def _replayed_request(db: Session, username: str, key_hash: str) -> AccountRequest | None:
    """The pending request for ``username`` that was submitted with this idempotency key, locked.

    The key's SHA-256 is kept in the details of the request's ``account_request.submit`` audit row
    (WR-03): that avoids a schema change, and the audit log is never shown to requesters.
    """
    row = db.scalars(
        select(AccountRequest)
        .where(AccountRequest.username == username, AccountRequest.status == "pending")
        .with_for_update()
        .execution_options(populate_existing=True)
    ).first()
    if row is None:
        return None
    submitted_with_key = db.scalar(
        select(AuditLog.id)
        .where(
            AuditLog.entity_type == "account_request",
            AuditLog.entity_id == str(row.id),
            AuditLog.action == "account_request.submit",
            AuditLog.details[SUBMIT_KEY_DETAIL].astext == key_hash,
        )
        .limit(1)
    )
    return row if submitted_with_key is not None else None


def submit_request(
    db: Session,
    auth_admin: AuthAdmin,
    data: Any,
    settings: Settings,
    idempotency_key: str | None = None,
) -> str:
    """Record a request and return its plain status token (shown to the requester once).

    ``idempotency_key`` (WR-03) is the app's one key per form submission. When the same key comes
    back for the same username while that request is still pending, the earlier answer was lost
    on the way: the request is not created again, it gets a NEW status token (the stored hash is
    replaced, so the lost token stops working) and that is answered instead of ``409``.
    """
    token = _new_token()
    if data.website:
        # Honeypot: a person never sees this field. Answer like a success and create nothing.
        logger.info("account request honeypot tripped")
        return token

    username = data.username
    # Serialises two requests (or a request and an admin create) for the same username, so a
    # retry waits for the first attempt to commit before it looks for it.
    db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"user:{username}"})
    key_hash = hash_token(idempotency_key) if idempotency_key else None
    if key_hash is not None:
        replayed = _replayed_request(db, username, key_hash)
        if replayed is not None:
            replayed.token_hash = hash_token(token)
            audit.record(
                db, None, "account_request.token_reissued", "account_request", str(replayed.id),
                {"username": username},
            )
            db.commit()
            logger.info("Account request %s answered again after a retry", replayed.id)
            return token

    pending = db.scalar(
        select(func.count()).select_from(AccountRequest).where(AccountRequest.status == "pending")
    )
    if (pending or 0) >= settings.ACCOUNT_REQUEST_MAX_PENDING:
        raise ApiError(
            503, "Requests are closed for now. Please call the shop.", "requests_closed"
        )

    taken = db.scalar(select(Profile.id).where(Profile.username == username)) is not None
    taken = taken or (
        db.scalar(
            select(AccountRequest.id).where(
                AccountRequest.username == username, AccountRequest.status == "pending"
            )
        )
        is not None
    )
    if taken:
        raise ApiError(409, "Username already exists", "username_taken")

    email = member_email(username)
    try:
        user_id = auth_admin.create_user(email, data.password, banned=True)
    except AuthAdminUserExists:
        user_id = _adopt_orphan(db, auth_admin, email, data.password)
    except AuthAdminWeakPassword:
        raise _weak_password() from None
    except AuthAdminError:
        raise ApiError(502, "Account service unavailable", "auth_unavailable") from None

    try:
        # D-20: the server's clock and an allow-listed version, never the app's word for either.
        accepted_at = datetime.now(UTC)
        notice_version = data.privacy_notice_version or CURRENT_PRIVACY_NOTICE_VERSION
        db.add(
            Profile(
                id=user_id,
                username=username,
                role="member",  # a request can never create an admin
                is_active=False,
                must_change_password=False,
                business_name=data.business_name,
                contact_name=data.contact_name,
                phone=data.phone,
                gstin=data.gstin,
                address=data.address,
                state_code=data.state_code,
                state=state_name(data.state_code),
                email=data.email,
            )
        )
        # The profile must exist before the request row that points at it.
        db.flush()
        request = AccountRequest(
            status="pending",
            user_id=user_id,
            username=username,
            business_name=data.business_name,
            contact_name=data.contact_name,
            phone=data.phone,
            email=data.email,
            gstin=data.gstin,
            address=data.address,
            state_code=data.state_code,
            state=state_name(data.state_code),
            token_hash=hash_token(token),
            privacy_accepted_at=accepted_at,
            privacy_notice_version=notice_version,
        )
        db.add(request)
        db.flush()
        request_id = request.id
        details: dict[str, str] = {
            "username": username,
            "privacy_notice_version": notice_version,
            "privacy_accepted_at": accepted_at.isoformat(),
        }
        if key_hash is not None:
            details[SUBMIT_KEY_DETAIL] = key_hash
        audit.record(
            db, None, "account_request.submit", "account_request", str(request_id), details
        )
        db.commit()
    except Exception:
        # Undo the auth user so the username is not stuck; a failure here leaves a harmless
        # banned orphan that the next request for this username adopts.
        db.rollback()
        try:
            auth_admin.delete_user(user_id)
        except AuthAdminError:
            logger.warning("Orphan auth user %s left after a failed account request", user_id)
        raise
    logger.info("Account request %s submitted", request_id)
    return token


def _adopt_orphan(db: Session, auth_admin: AuthAdmin, email: str, password: str) -> Any:
    """An auth user without a profile is the leftover of an earlier half-failed create: reuse it,
    banned first, so it never has a usable password while it is unbanned."""
    try:
        user_id = auth_admin.find_user_id(email)
        if user_id is None or db.get(Profile, user_id) is not None:
            raise ApiError(409, "Username already exists", "username_taken")
        auth_admin.set_banned(user_id, True)
        auth_admin.update_password(user_id, password)
    except AuthAdminWeakPassword:
        raise _weak_password() from None
    except AuthAdminError:
        raise ApiError(502, "Account service unavailable", "auth_unavailable") from None
    return user_id


def request_status(db: Session, token: str) -> tuple[str, str | None]:
    """The status of the request this token belongs to, and the reason only when rejected.

    The lookup by hash is the whole check, and it is not constant-time (an index lookup). That is
    safe: tokens are 256-bit random values and only their SHA-256 is stored, so the timing of a
    lookup can reveal at most something about a hash, which gives no usable hint towards a token.
    """
    digest = hash_token(token)
    row = db.scalars(select(AccountRequest).where(AccountRequest.token_hash == digest)).first()
    if row is None:
        raise _invalid_token()
    return row.status, (row.reject_reason if row.status == "rejected" else None)


# ---- admin decisions (D-13, D-14) ------------------------------------------------------------


def get_request(db: Session, request_id: UUID) -> AccountRequest:
    row = db.get(AccountRequest, request_id)
    if row is None:
        raise ApiError(404, "Account request not found", "not_found")
    return row


def _lock_pending(db: Session, request_id: UUID) -> AccountRequest:
    """Lock the request row, so two admins deciding at once are serialised, and require pending."""
    stmt = (
        select(AccountRequest)
        .where(AccountRequest.id == request_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    row = db.scalars(stmt).one_or_none()
    if row is None:
        raise ApiError(404, "Account request not found", "not_found")
    if row.status != "pending":
        raise ApiError(409, "This request has already been decided", "not_pending")
    return row


def approve_request(
    db: Session, actor_id: UUID, auth_admin: AuthAdmin, request_id: UUID
) -> AccountRequest:
    """Lift the Supabase ban first (a failure changes nothing), then activate and record it."""
    row = _lock_pending(db, request_id)
    profile = (
        db.get(Profile, row.user_id, with_for_update=True) if row.user_id is not None else None
    )
    if profile is None:
        raise ApiError(409, "The account for this request no longer exists", "profile_missing")
    try:
        auth_admin.set_banned(profile.id, False)
    except AuthAdminError:
        raise ApiError(502, "Account service unavailable", "auth_unavailable") from None
    profile.is_active = True
    row.status = "approved"
    row.decided_by = actor_id
    row.decided_at = datetime.now(UTC)
    audit.record(
        db, actor_id, "account_request.approve", "account_request", str(row.id),
        {"username": row.username},
    )
    db.commit()
    db.refresh(row)
    logger.info("Account request %s approved by %s", row.id, actor_id)
    return row


def reject_request(
    db: Session, actor_id: UUID, auth_admin: AuthAdmin, request_id: UUID, reason: str | None
) -> AccountRequest:
    """Delete the Supabase user first (a failure changes nothing), then the inactive profile.

    The request row stays, with the reason, so the app can show it; once it is no longer pending
    the partial unique index lets the same username apply again.
    """
    row = _lock_pending(db, request_id)
    if row.user_id is not None:
        try:
            auth_admin.delete_user(row.user_id)
        except AuthAdminError:
            raise ApiError(502, "Account service unavailable", "auth_unavailable") from None
        profile = db.get(Profile, row.user_id, with_for_update=True)
        # Only a profile that is still waiting on this request may be removed.
        if profile is not None and not profile.is_active and profile.role == "member":
            db.delete(profile)
    row.status = "rejected"
    row.reject_reason = reason
    row.decided_by = actor_id
    row.decided_at = datetime.now(UTC)
    audit.record(
        db, actor_id, "account_request.reject", "account_request", str(row.id),
        {"username": row.username, "reason_given": reason is not None},
    )
    db.commit()
    db.refresh(row)
    logger.info("Account request %s rejected by %s", row.id, actor_id)
    return row


MAX_SEARCH_LENGTH = 64
REQUEST_SORTS = {
    "requested_at": AccountRequest.created_at,
    "business_name": AccountRequest.business_name,
}


def list_requests(
    db: Session, status: str, q: str | None, sort: str | None, params: PageParams, to_item: Any
) -> Page:
    """One page of requests. Pending shows oldest first (the queue), the rest newest first."""
    stmt = select(AccountRequest)
    if status != "all":
        stmt = stmt.where(AccountRequest.status == status)
    term = (q or "").strip()[:MAX_SEARCH_LENGTH]
    if term:
        pattern = f"%{like_escape(term)}%"
        stmt = stmt.where(
            or_(
                AccountRequest.business_name.ilike(pattern, escape="\\"),
                AccountRequest.contact_name.ilike(pattern, escape="\\"),
                AccountRequest.username.ilike(pattern, escape="\\"),
            )
        )
    default = "requested_at" if status == "pending" else "-requested_at"
    stmt = stmt.order_by(
        *parse_sort(sort, REQUEST_SORTS, default, tiebreaker=AccountRequest.id)
    )
    return paginate(db, stmt, params, to_item)
