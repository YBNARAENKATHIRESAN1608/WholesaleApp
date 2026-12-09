"""Auth dependency ordering: bad tokens never reach the database layer (no database needed)."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_bad_tokens_are_rejected_before_any_database_access(make_app, make_token):
    client = TestClient(make_app())  # no database configured at all
    for headers in (
        {"Authorization": "Bearer not-a-jwt"},
        {"Authorization": f"Bearer {make_token(exp_offset=-3600)}"},
        {"Authorization": f"Bearer {make_token(aud='someone-else')}"},
        {"Authorization": "Basic dXNlcjpwYXNz"},
    ):
        response = client.get("/me", headers=headers)
        assert response.status_code == 401
        assert response.json()["code"] in {"invalid_token", "not_authenticated"}


def test_valid_token_without_database_is_503(make_app, make_token):
    client = TestClient(make_app())
    response = client.get("/me", headers={"Authorization": f"Bearer {make_token()}"})
    assert response.status_code == 503
    assert response.json()["code"] == "db_unavailable"
