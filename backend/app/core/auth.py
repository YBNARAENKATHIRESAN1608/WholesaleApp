"""Authentication dependencies: bearer token -> verified claims -> active principal."""

from __future__ import annotations

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.errors import ApiError
from app.core.tokens import AuthUnavailableError, InvalidTokenError, TokenClaims
from app.services.profiles import Principal, ProfileRepository, get_profile_repository

bearer = HTTPBearer(auto_error=False)

_WWW_AUTHENTICATE = {"WWW-Authenticate": "Bearer"}


def verify_bearer_token(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> TokenClaims:
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise ApiError(401, "Not authenticated", "not_authenticated", headers=_WWW_AUTHENTICATE)
    try:
        return request.app.state.token_verifier.verify(credentials.credentials)
    except InvalidTokenError:
        raise ApiError(401, "Invalid token", "invalid_token", headers=_WWW_AUTHENTICATE) from None
    except AuthUnavailableError:
        raise ApiError(503, "Authentication unavailable", "auth_unavailable") from None


def authenticate(
    claims: TokenClaims = Depends(verify_bearer_token),  # first: no DB before a valid token
    repo: ProfileRepository = Depends(get_profile_repository),
) -> Principal:
    principal = repo.get_principal(claims.sub)
    if principal is None:
        raise ApiError(401, "Invalid token", "invalid_token", headers=_WWW_AUTHENTICATE)
    if not principal.is_active:
        raise ApiError(403, "Account disabled", "account_inactive")
    return principal


def get_current_user(principal: Principal = Depends(authenticate)) -> Principal:
    """The active principal, once any temporary password has been replaced (AUTH-03)."""
    if principal.must_change_password:
        raise ApiError(403, "Password change required", "password_change_required")
    return principal


def require_admin_role(principal: Principal = Depends(authenticate)) -> Principal:
    """The role check alone. A non-admin is refused here, before any must-change gate."""
    if principal.role != "admin":
        raise ApiError(403, "Admin access required", "admin_required")
    return principal


def require_admin(
    principal: Principal = Depends(require_admin_role),  # first: role before password state
    _current: Principal = Depends(get_current_user),  # then: an admin's temporary password
) -> Principal:
    """Admin-only routes. A member is refused as admin_required whatever their password state, so
    a temporary-password member is never sent to the panel's password screen (UAT item 7)."""
    return principal


def require_member(principal: Principal = Depends(get_current_user)) -> Principal:
    """Member-only routes (cart, orders). An admin token is refused: members own their own data."""
    if principal.role != "member":
        raise ApiError(403, "Member access required", "member_required")
    return principal
