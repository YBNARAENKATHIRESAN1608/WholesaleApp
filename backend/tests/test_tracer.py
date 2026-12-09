"""Tracer gate: token -> JWKS verification -> deny-by-default router -> profile in Postgres."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


def test_health_is_public(make_app):
    response = TestClient(make_app()).get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_me_without_token_is_401(make_app):
    response = TestClient(make_app()).get("/me")
    assert response.status_code == 401
    assert response.json() == {"detail": "Not authenticated", "code": "not_authenticated"}
    assert response.headers["www-authenticate"] == "Bearer"


@pytest.mark.db
def test_member_reads_own_profile_from_postgres(db_client, make_profile, make_token):
    profile = make_profile(username="ramesh", business_name="Ramesh Traders", state_code="KA")
    response = db_client.get("/me", headers={"Authorization": f"Bearer {make_token(profile.id)}"})
    assert response.status_code == 200
    body = response.json()
    assert body["username"] == "ramesh"
    assert body["id"] == str(profile.id)
    assert body["business_name"] == "Ramesh Traders"
    assert body["credit_allowed"] is False


@pytest.mark.db
def test_valid_token_without_profile_is_invalid_token(db_client, make_token):
    response = db_client.get("/me", headers={"Authorization": f"Bearer {make_token()}"})
    assert response.status_code == 401
    assert response.json()["code"] == "invalid_token"


@pytest.mark.db
def test_inactive_profile_is_account_inactive(db_client, make_profile, make_token):
    profile = make_profile(username="sleeper", is_active=False)
    response = db_client.get("/me", headers={"Authorization": f"Bearer {make_token(profile.id)}"})
    assert response.status_code == 403
    assert response.json() == {"detail": "Account disabled", "code": "account_inactive"}
