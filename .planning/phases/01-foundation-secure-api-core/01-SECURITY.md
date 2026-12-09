---
phase: "01"
slug: "foundation-secure-api-core"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-09"
---

# Phase 01 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| client → FastAPI | Every request, header, token and body is untrusted | Bearer JWTs, JSON bodies (high) |
| browser on another origin → FastAPI | Cross-origin reads refused except from the admin origin | Session-bearing requests (high) |
| Razorpay → /webhooks/razorpay | Unauthenticated by design; only the HMAC signature proves origin | Payment events (high) |
| FastAPI → Supabase Auth (JWKS + Admin API) | Outbound HTTPS; Admin calls carry the service key | Signing keys, service key, passwords (critical) |
| FastAPI / Alembic → Supabase Postgres | Session pooler over TLS (`sslmode=require`) as the table owner | All business data (high) |
| Internet → Supabase PostgREST | Anyone with the anon key can call it | Would expose `public` tables — locked down (high) |
| seed / check scripts → Supabase Admin API | Service key used from the developer PC | Generated initial passwords (critical) |
| FastAPI → logs | Logs may be read by the server operator | Must never contain secrets (high) |
| developer PC → git | `backend/.env` and the initial-passwords file stay local | All secrets (critical) |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-01-01 | Spoofing | TokenVerifier | high | mitigate | Alg allowlist, required claims, kid/alg-to-key match, UUID sub, role `authenticated`, anonymous refused (tokens.py:38-44, 310-345) | closed |
| T-01-02 | Spoofing | JWKS revocation | high | mitigate | Cache TTL ≤ 600 s, key set replaced on refresh, expired cache never served (tokens.py:123-245; config.py:165-170) | closed |
| T-01-03 | DoS | JWKS fetch amplification / outage | medium | mitigate | Single-flight fetch outside the lock; unknown-kid cooldown ≥ 30 s; after a failed fetch with an empty cache, back-off of `failure_retry_seconds` (5 s); waiters block ≤ 5 s then 503 (tokens.py:125-237; WR-02 fix 870c70d) | closed |
| T-01-04 | EoP | config AUTH_MODE/ENV | high | mitigate | ENV defaults to production; production refuses local auth, needs service key and https ADMIN_ORIGIN (config.py:78, 207-214) | closed |
| T-01-05 | Info Disclosure | .env, service key, DB password | high | mitigate | SecretStr + repr=False, hidden input in errors, scripts never print URLs, `.env` gitignored and untracked | closed |
| T-01-06 | Info Disclosure | PostgREST on profiles | high | mitigate | RLS on, privileges and default privileges revoked (0001:25-102); lockdown check reads pg_tables (dbsecurity.py:80-89) | closed |
| T-01-07 | Spoofing | Public / anonymous sign-up | high | mitigate | Sign-up disabled in Supabase; live check (check_supabase.py:131-141); no profile → 401 (auth.py:35-37) | closed |
| T-01-08 | Tampering | Live-schema downgrade | high | mitigate | Downgrade guard before connect and per revision (alembic/env.py:32-54) | closed |
| T-01-09 | Tampering | Shared DB during tests | high | mitigate | `assert_test_schema` before every create/drop/migrate; isolated `_env_file=None`; small pool (tests/dbutil.py, conftest.py) | closed |
| T-01-10 | Info Disclosure | DB connection | medium | mitigate | `sslmode=require` forced; production refuses weaker modes (db.py:36-38; config.py:215-224) | closed |
| T-01-SC (01-01) | Tampering | pip installs | high | mitigate | Approved list, exact pins, constraints equal installed freeze | closed |
| T-01-11 | Info Disclosure | All public tables via PostgREST | high | mitigate | `_lock_down` on all 16 tables (0002:25-470); live REST probes with anon and service_role keys (check_supabase.py:254-292) | closed |
| T-01-12 | EoP | Seeded ramesh/admin | high | mitigate | Random passwords to an out-of-repo file only, crash-safe PENDING lines, must_change_password, refuses production (app/seed) | closed |
| T-01-13 | Tampering | Live schema changes | high | mitigate | 0002 chained on untouched 0001; profiles OID unchanged (17706) | closed |
| T-01-14 | Info Disclosure | Script output | high | mitigate | PASS/FAIL lines and exception class only; tests assert no password in stdout | closed |
| T-01-15 | Spoofing | Anonymous Supabase users | medium | mitigate | Live check + `is_anonymous` refused | closed |
| T-01-16 | Spoofing | Smoke-test user | low | mitigate | Random credentials, swept in `finally` | closed |
| T-01-17 | Tampering | Money arithmetic | medium | mitigate | Numeric(12,2) columns, Decimal in code | closed |
| T-01-18 | EoP | service_role via PostgREST | medium | mitigate | service_role privileges revoked; probed live | closed |
| T-01-SC (01-02) | Tampering | pip installs | low | mitigate | No new packages; freeze equals constraints | closed |
| T-01-19 | EoP | must-change gate | high | mitigate | Gate on every route except `/me/password` (main.py:75-81; auth.py:43-47) | closed |
| T-01-20 | Info Disclosure | Password change via Admin API | high | mitigate | Service key server-side only; 502 without upstream detail; flag cleared only after success (me.py) | closed |
| T-01-21 | EoP | Routes added without auth | high | mitigate | Deny-by-default router + test walking every route in dev and prod settings, with canaries | closed |
| T-01-22 | EoP | /admin reached by a member | high | mitigate | `require_admin` on the admin router; structural + walker tests | closed |
| T-01-23 | Spoofing | alg confusion / none | high | mitigate | Token-matrix tests | closed |
| T-01-24 | Spoofing | Unsigned Razorpay webhook | high | mitigate | HMAC-SHA256 over raw body, constant-time compare, fails closed without secret (webhooks.py:51-61) | closed |
| T-01-25 | DoS | Oversized webhook body | medium | mitigate | Content-Length refused > 1 MiB; stream cut at cap | closed |
| T-01-26 | Info Disclosure | Secrets in logs | high | mitigate | Redacting formatter on root and uvicorn handlers; no `fileConfig` | closed |
| T-01-27 | Info Disclosure | Stack traces / echoed input | medium | mitigate | debug=False; generic 422/500 bodies | closed |
| T-01-28 | Info Disclosure | API schema exposure | medium | mitigate | /docs, /redoc, /openapi.json off in production | closed |
| T-01-29 | DoS | Flooding / password brute force | medium | mitigate | App-wide limit + moving-window limit on `/me/password` keyed on IP and user | closed |
| T-01-30 | Tampering | Cross-origin requests | medium | mitigate | One allowed origin, no credentials, `*` rejected | closed |
| T-01-31 | Spoofing | X-Forwarded-For spoofing | low | transfer | Keys use the socket peer; trusted proxy headers transferred to Phase 5 (Caddy) | closed |
| T-01-SC (01-03) | Tampering | pip installs | low | mitigate | Freeze equals constraints | closed |

*Status: open · closed · open — below high threshold (non-blocking)*
*Severity: critical > high > medium > low — only open threats at or above workflow.security_block_on count toward threats_open*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-01 | T-01-29 / UF-1 | `POST /me/password` verifies the current password with a live Supabase sign-in, so it can be used to guess passwords. It requires a valid session, is rate-limited per IP+user, and Supabase applies its own sign-in limits. Counters are in-process memory until Phase 5 (accepted IN-02 in 01-REVIEW). | Claude (orchestrator), per 01-REVIEW | 2026-12-09 |
| AR-02 | UF-2 | After a password change, access tokens already issued stay valid until expiry (≤ 1 h); `logout?scope=others` revokes refresh tokens only. Revisit token lifetime in Phase 5. | Claude (orchestrator) | 2026-12-09 |
| AR-03 | T-01-11 / UF-3 | `supabase_admin` default privileges in `public` cannot be revoked by us and are exempted in `check_supabase.py`. Object-level lockdown checks still catch any table, view or function it creates. | Claude (orchestrator) | 2026-12-09 |
| AR-04 | T-01-10 / UF-4 | `sslmode=require` encrypts but does not verify the server certificate (`verify-full` failed with the system CA). Move to `verify-full` with Supabase's CA in Phase 5. | Claude (orchestrator) | 2026-12-09 |

**Carry-forward to Phase 5:** configure trusted proxy headers in Caddy and key rate limits on the real client IP (T-01-31); shared rate-limit store; `verify-full` TLS; token lifetime review.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-09 | 34 | 34 | 0 | gsd-security-auditor (ASVS L1, block_on high) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-09
