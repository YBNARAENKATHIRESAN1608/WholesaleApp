---
phase: 01-foundation-secure-api-core
reviewed: 2026-12-08T17:52:34Z
depth: standard
files_reviewed: 59
files_reviewed_list:
  - backend/.env.example
  - backend/README.md
  - backend/alembic.ini
  - backend/alembic/env.py
  - backend/alembic/script.py.mako
  - backend/alembic/versions/0001_initial_schema.py
  - backend/alembic/versions/0002_catalogue_orders_settings.py
  - backend/app/__init__.py
  - backend/app/core/__init__.py
  - backend/app/core/auth.py
  - backend/app/core/config.py
  - backend/app/core/db.py
  - backend/app/core/dbsecurity.py
  - backend/app/core/errors.py
  - backend/app/core/logging.py
  - backend/app/core/ratelimit.py
  - backend/app/core/tokens.py
  - backend/app/main.py
  - backend/app/models/__init__.py
  - backend/app/models/base.py
  - backend/app/models/catalogue.py
  - backend/app/models/commerce.py
  - backend/app/models/engagement.py
  - backend/app/models/profile.py
  - backend/app/routers/__init__.py
  - backend/app/routers/admin.py
  - backend/app/routers/health.py
  - backend/app/routers/me.py
  - backend/app/routers/webhooks.py
  - backend/app/seed/__init__.py
  - backend/app/seed/__main__.py
  - backend/app/seed/data.py
  - backend/app/services/__init__.py
  - backend/app/services/auth_admin.py
  - backend/app/services/profiles.py
  - backend/approved-packages.txt
  - backend/constraints.txt
  - backend/pyproject.toml
  - backend/requirements-dev.txt
  - backend/requirements.txt
  - backend/scripts/check_supabase.py
  - backend/scripts/db_status.py
  - backend/scripts/local_auth.py
  - backend/scripts/seed.py
  - backend/tests/__init__.py
  - backend/tests/conftest.py
  - backend/tests/dbutil.py
  - backend/tests/fakes.py
  - backend/tests/test_auth_admin.py
  - backend/tests/test_auth_flow.py
  - backend/tests/test_deny_by_default.py
  - backend/tests/test_hardening.py
  - backend/tests/test_jwks_provider.py
  - backend/tests/test_migrations.py
  - backend/tests/test_password_change.py
  - backend/tests/test_schema.py
  - backend/tests/test_seed.py
  - backend/tests/test_tokens.py
  - backend/tests/test_tracer.py
findings:
  critical: 1
  warning: 10
  info: 4
  total: 15
  necessity: 1
status: issues_found
resolution_status: all_resolved
resolved_at: 2026-12-08
resolved_by: gsd-code-fixer
---

# Phase 1: Code Review Report

**Reviewed:** 2026-12-08T17:52:34Z
**Depth:** standard, with cross-file tracing of the auth, rate-limit and migration paths
**Files Reviewed:** 59 (scope: `git diff 27dcc4b..HEAD -- backend/`, branch `gsd/phase-01-foundation-secure-api-core`, HEAD `d475695`)
**Status:** issues_found

## Summary

The Phase 1 backend is better than average for a security-first first phase. These parts were checked and found sound:

- **JWT verification.** The algorithm is pinned per key. The header `alg` must match the JWK's algorithm. A `kid` is required. `exp`, `iat`, `sub`, `aud` and `iss` are required. HS256 works only with an explicitly configured secret, and the PEM-as-HMAC key-confusion attack fails. `alg: none` is refused.
- **Refresh flag.** `RemoteJWKSProvider` resets its single-flight flag in a `finally` block. The 600 s TTL limit is enforced both in Settings and in the constructor.
- **Deny by default.** Routes are denied by default through the `protected` parent router. The route walkers use `iter_route_contexts`, so they also see routers that FastAPI 0.165 includes lazily.
- **Password-change gate.** The forced-password-change gate covers every route except `POST /me/password`.
- **Admin gate.** Admin checks use the role stored in the database, not a token claim.
- **Webhook.** The webhook verifies its HMAC over the raw bytes, refuses a declared or streamed body over 1 MiB, and fails closed when no secret is set.
- **Settings.** Settings fail closed: ENV defaults to production, and production refuses local auth.
- **Downgrade guard.** The guard refuses before connecting on the CLI path and rolls back on the programmatic path.
- **Lock-down.** RLS is enabled, grants are revoked and default privileges are revoked.
- **Seed password file.** The PENDING record is written and fsynced before the account is created.
- **Test isolation.** Tests stay out of `public`: timestamped `test_` schemas, a regex guard on every create, drop and migrate, and savepoint-wrapped sessions.

**Severity scale:** Critical/High are in the `critical` (BLOCKER) tier. Medium/Low are in the `warning` tier. Info is in the `info` tier.

| Severity | Count | IDs |
|---|---|---|
| Critical | 0 | |
| High | 1 | CR-01 |
| Medium | 2 | WR-01, WR-02 |
| Low | 8 | WR-03 to WR-10 |
| Info | 4 | IN-01 to IN-04 (IN-04 is a necessity finding) |

**How the findings were checked.** WR-02, WR-03, WR-04, WR-05 and IN-01 were reproduced with throwaway probe scripts. They used no database and no network, and the scripts were deleted afterwards. The remaining findings were verified by reading the code and the tests that pin the behaviour. `pytest --no-db` passes: 155 passed, 26 skipped. No database test was run, so the live database was not touched. `backend/.env` was never read.

**Lighter coverage.** The ORM model files (`catalogue.py`, `commerce.py`, `engagement.py`) and the full bodies of `test_schema.py` and `test_tokens.py` got a lighter pass. Tests were reviewed only for isolation and reliability.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: [HIGH] Password change needs no proof of the current password, so a stolen access token becomes a permanent account takeover (admin included)

**Resolution:** FIXED in `9dc157a` (requires human verification of the live Supabase path). `POST /me/password` requires `current_password`, verified with a real password sign-in for the caller's own e-mail (anon key; local store in local mode) before anything changes; wrong password is 403 `invalid_current_password`; a verification that answers for another account id is refused. After the change, other sessions are signed out with `POST /auth/v1/logout?scope=others` and the caller's token (failure logged, change kept); the throwaway verification session is signed out at once. Already-issued access tokens stay valid until expiry (documented). `AUTH_MODE=supabase` now requires `SUPABASE_ANON_KEY` at startup. Rate limit kept. Contract in `backend/README.md` and `01-03-SUMMARY.md`.

**File:** `backend/app/routers/me.py:54-80`, `backend/app/services/auth_admin.py:188-194`
**Issue:** `POST /me/password` takes only `new_password`. It changes the password through the Supabase **Admin API** with the service key. That skips every protection Supabase applies to a password change made by the user: the "secure password change" recent-login requirement and the same-password check. Any bearer of a valid access token can set a new password. That includes a token leaked through logs, a proxy, a compromised admin-panel dependency or XSS, which normally lives up to 1 h. The rule covers every account, not only accounts with a temporary password: `test_member_without_the_flag_can_change_the_password_too` pins this behaviour.

**Failure scenario:**
1. An attacker obtains the owner's admin access token.
2. Within the token's lifetime they call `POST /me/password` with their own password.
3. The owner is locked out for good, and the attacker can now sign in as admin with a fresh password at any time.

A short-lived token compromise becomes permanent control of all members, prices and orders. The 5/minute rate limit does not help: one request is enough.

**Fix:** Ask for the current password and verify it upstream before changing anything. Refuse a new password that equals the current one (see WR-01). After the change, revoke the caller's other sessions.

```python
class PasswordChangeIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=MAX_PASSWORD_BYTES)
    new_password: str = Field(min_length=10, max_length=MAX_PASSWORD_BYTES)

# in change_password, before update_password:
if body.new_password == body.current_password:
    raise ApiError(422, "New password must differ", "password_unchanged")
if not auth_admin.verify_password(member_email(principal.username), body.current_password):
    # Supabase: POST {SUPABASE_URL}/auth/v1/token?grant_type=password with the anon key
    raise ApiError(403, "Current password is wrong", "invalid_current_password")
auth_admin.update_password(principal.user_id, body.new_password)
# then POST /auth/v1/logout?scope=others with the caller's bearer token
```

Keep the per-user rate limit, because this endpoint now becomes a password oracle.

## Warnings

### WR-01: [MEDIUM] A forced change can "change" the password to the temporary one, which clears the flag while the password is still known to others

**Resolution:** FIXED in `076ceaf`. `new_password == current_password` is 422 `password_unchanged`, decided before any upstream call; the flag stays set.

**File:** `backend/app/routers/me.py:54-80`
**Issue:** The only checks on `new_password` are 10 to 72 bytes. Nothing compares it with the current password. Seed temporary passwords come from `token_urlsafe(12)`, which gives 16 characters and passes the length check. They are stored in plain text in `SEED_PASSWORDS_FILE`.

**Failure scenario:** A member re-submits the temporary password.
1. `LocalAuthAdmin.update_password` accepts it.
2. The Admin API path performs no same-password check.
3. `mark_password_changed` clears `must_change_password`.

AUTH-03 is then met on paper, but the password stays the one in the owner's plain-text file, and any earlier copy of it is still valid.

**Fix:** Adopt CR-01's `current_password` field and reject `new_password == current_password`. Optionally also reject a new password that matches the newest PENDING entry for that e-mail.

### WR-02: [MEDIUM] Every JWKS TTL expiry opens a 503 window for concurrent requests, and one failed refresh at expiry fails all authentication for the whole cooldown

**Resolution:** FIXED in `870c70d` (requires human verification: concurrency logic). Refresh ahead at 80 % of the TTL in a background thread while the valid cache keeps answering; a failed refresh keeps the cache and retries every 5 s; keys are never served past the TTL (<= 600 s), now counted from the fetch start; callers with an empty or expired cache wait for an in-flight fetch for at most 5 s. Single-flight, unknown-kid cooldown and the finally-reset are kept. The empty-cache failure back-off is now 5 s (was the 60 s unknown-kid cooldown). Fake-clock tests added.

**File:** `backend/app/core/tokens.py:143-163`, `backend/app/core/tokens.py:191-195`
**Issue:** At `now >= expires_at` the first caller clears `keys` and starts the fetch. Every other caller then sees `not cache_valid` with `refreshing=True` and gets `AuthUnavailableError` (HTTP 503) at once, even for a `kid` that is still published. This happens every 600 s for as long as the fetch takes, which can be up to the 5 s connect/read timeout per phase.

Reproduced: with a blocked fetcher at t=600, a concurrent `get_signing_key("k1")` raised `AuthUnavailableError`.

There is a second effect. If that single expiry fetch fails once, for example a transient Supabase blip, the cache is already gone and `last_failure` blocks any new fetch for `JWKS_UNKNOWN_KID_COOLDOWN_SECONDS` (default 60 s). Every authenticated request fails with 503 for that minute.

**Failure scenario:** The mobile app fires several parallel calls when it opens, such as catalogue, cart and `/me`. A user who opens it just after a TTL boundary gets 503 on some calls. The app may treat that as "auth unavailable", show an error screen or retry-storm.

**Fix:** Refresh ahead of expiry while still serving the valid cache. Keep the hard 600 s expiry so a removed key still stops within 600 s.

```python
REFRESH_MARGIN = 60  # start refreshing at ttl - 60 s
...
needs_refresh = cache_valid and now >= self.expires_at - REFRESH_MARGIN
if cache_valid and kid in self.keys:
    if needs_refresh and not self.refreshing and not in_failure_cooldown:
        self.refreshing = True; should_fetch = True  # this caller refreshes, others keep the cache
    else:
        return self.keys[kid]
```

Alternatively, let callers that find an empty or expired cache wait on a `threading.Condition` for the in-flight fetch, with a bounded timeout such as 5 s, instead of failing instantly. Use a shorter failure cooldown (around 5 s) when the cache is empty.

### WR-03: [LOW] A rate-limit configuration or storage error turns into HTTP 500 on every request, including `/health`

**Resolution:** FIXED in `833705d`. Settings parse `RATE_LIMIT_DEFAULT` and `RATE_LIMIT_PASSWORD` (exactly one rate) at startup. Storage or configuration failures in the limiter are fail-closed `503 rate_limit_unavailable` (class-only ERROR log), except `GET /health`, which stays 200. Same for the password limiter. Documented in the module and README.

**File:** `backend/app/core/ratelimit.py:33-39`, `backend/app/core/ratelimit.py:50-57`, `backend/app/core/config.py:90-92`
**Issue:** `RATE_LIMIT_DEFAULT` is never validated at startup, because slowapi parses `application_limits` lazily. `async_check_limits` catches any exception from the limiter. It then looks up `app.exception_handlers.get(type(e), _rate_limit_exceeded_handler)`. For anything other than `RateLimitExceeded` this falls back to slowapi's handler, which reads `exc.detail`, raises `AttributeError` and produces a 500.

Reproduced: `RATE_LIMIT_DEFAULT="lots"` started cleanly, then `GET /health` returned 500 with `AttributeError: 'ValueError' object has no attribute 'detail'` in the log. A storage outage would do the same: for example a future `RATE_LIMIT_STORAGE_URI=redis://...` with Redis down.

**Failure scenario:**
1. An operator mistypes the rate string in the VPS `.env`.
2. The service starts green.
3. Every request, the liveness probe included, returns 500 and logs an ERROR traceback.

**Fix:**
- Add a field validator that calls `limits.parse(value)` for `RATE_LIMIT_DEFAULT` and `RATE_LIMIT_PASSWORD`, so the app fails at startup.
- In `AppWideSlowAPIMiddleware.dispatch`, wrap the check and turn non-`RateLimitExceeded` errors into a logged `503 {"code": "rate_limit_unavailable"}`. This keeps fail-closed behaviour without a 500 traceback.

### WR-04: [LOW] A non-ASCII `X-Razorpay-Signature` crashes the public webhook with a 500 and an ERROR traceback

**Resolution:** FIXED in `d80ed16`. Non-ASCII signatures are refused with 401 before comparing; the comparison uses bytes. Tests check 401 and no ERROR log.

**File:** `backend/app/routers/webhooks.py:52-58`
**Issue:** Starlette decodes header values as latin-1. `hmac.compare_digest(str, str)` raises `TypeError` when either string has non-ASCII characters.

Reproduced: `x-razorpay-signature: \xe9abc` returned 500 `internal_error` and logged `TypeError: comparing strings with non-ASCII characters is not supported`.

**Failure scenario:** An unauthenticated client hits the only public POST endpoint 120 times a minute. Each request writes an ERROR traceback, which floods the logs and hides real alerts. The client also gets 500 instead of the documented 401.

**Fix:**

```python
if not secret_value or not signature or not signature.isascii():
    raise ApiError(401, "Invalid signature", "invalid_signature")
expected = hmac.new(secret_value.encode(), body, hashlib.sha256).hexdigest()
if not hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii")):
    raise ApiError(401, "Invalid signature", "invalid_signature")
```

### WR-05: [LOW] A token without a `role` claim is accepted

**Resolution:** FIXED in `dbc5bb8`. `role` is mandatory and must equal `authenticated`.

**File:** `backend/app/core/tokens.py:251-252`
**Issue:** `if "role" in payload and payload["role"] != "authenticated"` checks the role only when the claim is present.

Reproduced: an RS256 token from the trusted key with no `role` claim verified successfully. Supabase user tokens always carry `role: authenticated`. A correctly signed token without one comes from a different issuer flow: a custom access-token hook, a future service token, or a legacy HS256 secret shared with other tooling. It should not count as a member session.

**Fix:** `if payload.get("role") != "authenticated": raise InvalidTokenError("Unexpected role")`. `mint_local_token` already sets the claim, so the tests are unaffected.

### WR-06: [LOW] Supabase errors are mapped wrongly: every 422 means "user exists", and every password rejection becomes 502

**Resolution:** FIXED in `885282c`. `create_user`: `email_exists`, `user_already_exists` or an "already" message means exists; `weak_password` raises `AuthAdminWeakPassword`; any other 422 is a plain error. `update_password`: `weak_password` (or a bare legacy 422 password message) raises `AuthAdminWeakPassword`, which `/me/password` reports as 422 `weak_password`.

**File:** `backend/app/services/auth_admin.py:177-180`, `backend/app/services/auth_admin.py:193-194`, `backend/app/routers/me.py:75-77`
**Issue:**
- **create_user.** `create_user` raises `AuthAdminUserExists` for any 422. This is pinned by `test_auth_admin.py:112`, which treats 422 with `{"msg": "anything"}` as "exists". GoTrue also uses 422 for `weak_password` and other validation failures.
- **update_password.** `update_password` turns every non-2xx into `AuthAdminError`, which `/me/password` reports as `502 password_update_failed`.

**Failure scenarios:**
1. With the project's password policy tightened in the dashboard, for example requiring symbols, a member's policy-violating new password gets a 502 Bad Gateway. The app cannot tell that apart from an outage or tell the user what is wrong.
2. A `SEED_ADMIN_PASSWORD` that breaks the policy makes the seed fail with a misleading "User already exists".

**Fix:** Branch on `error_code` from `_safe_message`:
- `weak_password` raises a new `AuthAdminWeakPassword`. The route maps it to `ApiError(422, "Password does not meet the policy", "weak_password")`.
- Only `email_exists` / `user_already_exists` (or a message containing "already") count as exists.
- Everything else stays 502.

### WR-07: [LOW] `SUPABASE_JWKS_URL` and `SUPABASE_JWT_ISSUER` overrides are not validated, even in production

**Resolution:** FIXED in `3980f41`. In supabase mode the JWKS URL must be https in every environment. In production it must be under `<SUPABASE_URL>/auth/v1/`, the issuer must equal `<SUPABASE_URL>/auth/v1`, and a `*.supabase.co` URL must match `SUPABASE_PROJECT_REF` when that is set. The live config passes, including the production-only rules.

**File:** `backend/app/core/config.py:69-70`, `backend/app/core/config.py:166-167`, `backend/app/core/config.py:185-197`
**Issue:** Only `SUPABASE_URL` must be https. `.env.example` sets `SUPABASE_JWKS_URL` explicitly, and any value is used as-is.

**Failure scenario:** A copy-paste of `http://...` (or a JWKS URL pointing at another project) passes validation in production. Over plain http, an on-path attacker can serve their own JWKS and mint tokens for any `sub`, including the admin's profile id. JWKS integrity is the root of all authentication.

**Fix:** In `_finalise`, when `AUTH_MODE == "supabase"`:
- Require `self.jwks_url.startswith("https://")`.
- In production, also require `jwks_url` and `jwt_issuer` to start with `SUPABASE_URL` (or match `https://<SUPABASE_PROJECT_REF>.supabase.co/auth/v1`).

### WR-08: [LOW] Database TLS is `sslmode=require` with no certificate check, and a URL `sslmode=disable` is honoured in production

**Resolution:** FIXED (partly by design) in `bac9dec`. Production Settings refuse `sslmode=disable|allow|prefer`, including a repeated parameter. `verify-full` with the system CA store was tried against the live pooler on Windows: "certificate verify failed", because the pooler chains to Supabase's own root CA. So the default stays `require`, with the rationale documented. The opt-in path is `?sslmode=verify-full&sslrootcert=<Supabase CA file>`, planned for the Phase 5 VPS set-up.

**File:** `backend/app/core/db.py:28-29`
**Issue:**
- `require` encrypts the connection but does not authenticate the server, so an on-path attacker between the VPS and the Supabase pooler can terminate TLS.
- Any `sslmode` in the URL wins, including `disable` or `prefer`, and production does not object.
- The connection carries every member's PII and, from Phase 4, payment state.

**Fix:**
- In production, require `sslmode=verify-full` with `sslrootcert` pointing at the Supabase CA bundle (downloadable from the dashboard). Ship it as a setting such as `DATABASE_SSLROOTCERT`.
- Have Settings reject `disable`, `allow` and `prefer` when `ENV=production`.

### WR-09: [LOW] `lockdown_violations` misses views, materialized views, foreign tables, column-level grants and functions

**Resolution:** FIXED in `20aa4e2`. The check now also covers views, materialized views and foreign tables, column-level grants, functions (EXECUTE, PUBLIC included) and default ACLs from any grantor, both schema-level and global. A grantor can be skipped only explicitly, and only while the connected role is not a member of it. `check_supabase.py` skips `supabase_admin`: its 9 public-schema default-ACL entries cannot be revoked by `postgres`, and objects that role creates are still caught by the object checks. Foreign tables are covered by the shared relkind query, not by a live object, because no FDW is installed and none was installed for this.

**File:** `backend/app/core/dbsecurity.py:51-115`
**Issue:**
- The RLS loop reads `pg_tables` (only `r` and `p` relations).
- The privilege query filters `relkind IN ('r','p')` and uses `has_table_privilege`, which ignores column-level grants.
- Default-ACL checks cover only `defaclrole = current_user`.

The docstring promises that "a table added by a future revision is checked automatically". The same promise does not hold for a view: by default a view runs with its owner's rights, which bypass RLS.

**Failure scenario:**
1. A later revision adds `CREATE VIEW member_catalogue AS SELECT ... FROM products JOIN member_prices ...`.
2. Someone runs a dashboard snippet such as `GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon`, or the view is created by `supabase_admin`, whose default ACL still grants to API roles.
3. PostgREST serves member-specific prices to the anon key.
4. `check_supabase.py db_lockdown` and the tests still report "locked down".

The same applies to `GRANT SELECT (gstin) ON profiles TO authenticated`.

**Fix:**
- Extend the privilege query to `relkind IN ('r','p','v','m','f')`.
- Add a `has_any_column_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')` check.
- Flag functions in the schema whose EXECUTE is held by `anon`, `authenticated` or PUBLIC.
- Report default ACL entries for any grantor, not only `current_user`.

### WR-10: [LOW] `seed.py --reset-password` changes the password before it commits `must_change_password=True`

**Resolution:** FIXED in `a12805a`. The flag is committed first, then PENDING is recorded and the password changed. A failed commit changes nothing; a failed password change leaves the flag set (fail closed).

**File:** `backend/app/seed/__main__.py:132-135`
**Issue:** The order is: PENDING is written, `auth_admin.update_password` runs, then the flag is set and committed.

**Failure scenario:**
1. The commit fails, for example the session pooler drops the connection or a lock times out.
2. The account now has the new password, but `must_change_password` is unchanged, often `False` for an established member.
3. The CLI prints "Password reset failed".
4. The owner hands over a password the member is never forced to replace, or believes the old password still works.

**Fix:** Set the flag and commit first, then change the password. A flag left set after a failed upstream call is harmless and fail-closed: the member just has to change the password again.

```python
profile.must_change_password = True
session.commit()
record("PENDING", email, new_password)
auth_admin.update_password(profile.id, new_password)
```

## Info

### IN-01: [INFO] 500 responses have no CORS headers, while 401 and 429 responses do

**Resolution:** FIXED in `6b88e19`. A pure-ASGI `UnhandledErrorMiddleware` just inside CORS returns the generic 500, so the admin origin gets CORS headers. It is logged once and redacted.

**File:** `backend/app/core/errors.py:58-69`, `backend/app/main.py:86-93`
**Issue:** A handler registered for `Exception` runs in Starlette's `ServerErrorMiddleware`, which sits outside every user middleware, CORS included.

Reproduced: with `Origin: http://localhost:5173`, a 401 carried `access-control-allow-origin` but a 500 did not. The admin panel will see an opaque network error instead of `{"code": "internal_error"}`.

**Fix:** Accept it and document it. Alternatively, catch unexpected exceptions in a small pure-ASGI middleware placed inside CORS, which returns the generic 500 body.

### IN-02: [INFO] The password-route rate-limit key includes the client IP, and the in-memory storage is per process

**Resolution:** ACCEPTED AS DOCUMENTED in `f2a6e6c` (no behaviour change, as instructed). The single-worker rule for `memory://` and the IP-plus-user password key are in the ratelimit module and README. Keying on the user id alone and a shared store are Phase 5 follow-ups.

**File:** `backend/app/core/ratelimit.py:80-85`, `backend/app/core/config.py:92`
**Issue:**
- The key `f"{host}:{principal.user_id}"` gives a token holder a fresh 5/minute budget from every IP.
- `memory://` gives every uvicorn worker its own budget, so N workers mean N times the limits.

Both matter more once CR-01 turns the route into a current-password check.

**Fix:** Key the password limiter on `principal.user_id` only. Use a shared store such as Redis, or a single worker, before scaling out. The Phase 5 note in the module docstring should mention this.

### IN-03: [INFO] `check_supabase.py real_token` can leave a live auth user behind

**Resolution:** FIXED in `31b1ecc`. Temporary users carry a service-only `app_metadata` marker. The id is read inside the `try` and the sweep always runs in `finally`; leftovers are swept first. Only users matching `^smoke-[0-9a-f]{8}@members\.invalid$` that also carry the marker are deleted. A new `smoke_users_cleaned` check FAILs if any remain. Offline tests added.

**File:** `backend/scripts/check_supabase.py:144-151`
**Issue:** `user_id = created.json()["id"]` runs after the user has been created but before the `try/finally` that deletes it. If the response body cannot be parsed, a `smoke-*@members.invalid` account with a random, unrecorded password is left in the live project. The delete response is also never checked, so a failed clean-up goes unnoticed.
**Fix:** Parse the id inside the `try`, guard the delete with `if user_id`, and report a FAIL if the delete is not 2xx.

### IN-04: [INFO] Impossible-state guard: "deleted between authentication and this read" in `GET /me`

**Resolution:** FIXED in `cc393e7`. The dead branch is removed and a test pins that `GET /me` uses one repository (one Session) per request.

**File:** `backend/app/routers/me.py:49-50`
**Category:** necessity
**Issue:** `read_me` gets the same `ProfileRepository` instance, and so the same `Session`, that `authenticate` used. FastAPI caches dependencies per request, and both routes depend on `get_profile_repository` with `use_cache=True`. `authenticate` already loaded the row through `session.get(Profile, user_id)` (`backend/app/services/profiles.py:38-42`). That second `session.get` is answered from the identity map inside the same transaction and cannot return `None`. The guard rests on reading the caching semantics, so it is Info rather than Warning.
**Fix:** Drop the branch, or keep it with a comment marking it as purely defensive. It is harmless either way.

## Resolution Summary (gsd-code-fixer, 2026-12-08)

All 15 findings are resolved on branch `gsd/phase-01-foundation-secure-api-core`, one commit each (`9a056b4..cc393e7`). IN-02 is accepted as documented, as instructed.

| ID | Status | Commit |
|---|---|---|
| CR-01 | fixed (human verification of the live Supabase path recommended) | `9dc157a` |
| WR-01 | fixed | `076ceaf` |
| WR-02 | fixed (concurrency logic; human verification recommended) | `870c70d` |
| WR-03 | fixed | `833705d` |
| WR-04 | fixed | `d80ed16` |
| WR-05 | fixed | `dbc5bb8` |
| WR-06 | fixed | `885282c` |
| WR-07 | fixed | `3980f41` |
| WR-08 | fixed: production downgrade refused; `require` kept by measured necessity | `bac9dec` |
| WR-09 | fixed (`supabase_admin` default ACL exempted explicitly in `check_supabase.py`) | `20aa4e2` |
| WR-10 | fixed | `a12805a` |
| IN-01 | fixed | `6b88e19` |
| IN-02 | accepted, documented | `f2a6e6c` |
| IN-03 | fixed | `31b1ecc` |
| IN-04 | fixed (branch removed) | `cc393e7` |

Verification after the last fix, run in the main checkout (no worktree):
- `pytest backend/tests --require-db -q`: 274 passed, 0 skipped.
- `ruff check backend --no-cache`: clean. A pre-existing I001 in `test_hardening.py`, hidden by the ruff cache, was fixed in `9dc157a`.
- `check_supabase.py`: ALL CHECKS PASSED (10 checks, including the new `smoke_users_cleaned`).

The seeded users' passwords were not changed, migrations 0001 and 0002 were not touched (no 0003 was needed), no package was added, and `backend/.env` was never read.

---

_Reviewed: 2026-12-08T17:52:34Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
