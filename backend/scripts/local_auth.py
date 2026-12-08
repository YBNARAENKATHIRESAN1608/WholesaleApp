"""Offline dev tooling for AUTH_MODE=local (never for production).

Usage, from the repo root:
    backend/.venv/Scripts/python backend/scripts/local_auth.py gen-keys [--force]
    backend/.venv/Scripts/python backend/scripts/local_auth.py mint USERNAME [--ttl 3600]

``mint`` asks for the account's password and prints a bearer token for the local API.
"""

import argparse
import getpass
import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import jwt  # noqa: E402
from cryptography.hazmat.primitives import serialization  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402

from app.core.config import Settings, get_settings  # noqa: E402
from app.core.tokens import mint_local_token  # noqa: E402
from app.services.auth_admin import LocalAuthAdmin, member_email  # noqa: E402

LOCAL_KID = "local-1"


def gen_keys(private_path: Path | str, jwks_path: Path | str, force: bool = False) -> None:
    """Write a fresh RSA-2048 private key (PEM) and its public JWKS."""
    private_path, jwks_path = Path(private_path), Path(jwks_path)
    if not force and (private_path.exists() or jwks_path.exists()):
        raise FileExistsError("Key files already exist; pass --force to replace them")
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    jwk = jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key(), as_dict=True)
    jwk.update({"kid": LOCAL_KID, "alg": "RS256", "use": "sig"})
    private_path.parent.mkdir(parents=True, exist_ok=True)
    jwks_path.parent.mkdir(parents=True, exist_ok=True)
    private_path.write_bytes(pem)
    jwks_path.write_text(json.dumps({"keys": [jwk]}), encoding="utf-8")


def mint_token(
    settings: Settings, username: str, password: str, ttl_seconds: int = 3600
) -> str | None:
    """A token for ``username`` when the password is right, otherwise None."""
    store = LocalAuthAdmin(settings.LOCAL_AUTH_STORE_PATH)
    user_id = store.verify_password(member_email(username), password)
    if user_id is None:
        return None
    key = serialization.load_pem_private_key(
        settings.LOCAL_PRIVATE_KEY_PATH.read_bytes(), password=None
    )
    return mint_local_token(
        key,
        LOCAL_KID,
        str(user_id),
        settings.LOCAL_JWT_ISSUER,
        settings.jwt_audience,
        ttl_seconds=ttl_seconds,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    gen = sub.add_parser("gen-keys", help="create the local signing key and key set")
    gen.add_argument("--force", action="store_true", help="replace existing key files")
    mint = sub.add_parser("mint", help="print a bearer token for a local account")
    mint.add_argument("username")
    mint.add_argument("--ttl", type=int, default=3600, help="token lifetime in seconds")
    args = parser.parse_args(argv)

    settings = get_settings()
    if settings.ENV == "production":
        print("Refusing to run: local auth tooling is never used when ENV=production.")
        return 2

    if args.command == "gen-keys":
        try:
            gen_keys(settings.LOCAL_PRIVATE_KEY_PATH, settings.LOCAL_JWKS_PATH, args.force)
        except FileExistsError as exc:
            print(exc)
            return 1
        print(f"Wrote {settings.LOCAL_PRIVATE_KEY_PATH} and {settings.LOCAL_JWKS_PATH}")
        return 0

    if settings.AUTH_MODE != "local":
        print("Refusing to run: mint needs AUTH_MODE=local.")
        return 2
    password = getpass.getpass("Password: ")
    token = mint_token(settings, args.username, password, args.ttl)
    if token is None:
        print("invalid username or password")
        return 1
    print(token)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
