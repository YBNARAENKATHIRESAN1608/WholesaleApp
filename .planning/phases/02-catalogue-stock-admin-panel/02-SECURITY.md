---
phase: "02"
slug: "catalogue-stock-admin-panel"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-09"
---

# Phase 02 — Security

> Per-phase security contract: threat register, accepted risks and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| browser (admin panel) → FastAPI `/admin/*` | Admin-only routes behind `require_admin` and the must-change gate | Accounts, catalogue, stock, settings (high) |
| member app → FastAPI catalogue / `/media` | Logged-in members; only visible items, never the exact stock | Catalogue and photos (medium) |
| FastAPI → Supabase Admin API | Create user, password reset, ban, global sign-out (service key, server-side only) | Temporary passwords and account state (critical) |
| FastAPI → Supabase Postgres | Session pooler over TLS; live migration 0003, upgrade only | All business data (high) |
| uploads (image / CSV) → server | Raw bodies, capped before parsing; Pillow re-encodes images, CSV validated all-or-nothing | Untrusted files (high) |
| npm / pip registries → developer PC | Exact pins only, owner-approved, install scripts allow-listed | Supply chain (high) |
| admin bundle → browser | Only the public `VITE_*` values; scanned by check:secrets | Public keys only (high) |

---

## Threat Register

The register has 69 rows: T-02-01 to T-02-55, plus 14 per-plan T-02-SC rows. The full evidence table (file:line) is in the 2026-12-09 audit summarised below. Status at the audit:

- **Closed by mitigation found in code:** 55. These are T-02-01 to T-02-36, T-02-38, T-02-39, T-02-41 to T-02-44, T-02-46 to T-02-52, T-02-54 and T-02-55, plus T-02-SC for plans 02-01, 02-04, 02-06 and 02-09.
- **Closed as accepted risk (all low):** 14, logged below as AR-05 to AR-09.
- **Open at or above high:** 0.

*Status: open · closed · open — below the high threshold (non-blocking)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-05 | T-02-SC (plans 02-02, 03, 05, 07, 08, 10, 11, 12, 13, 14) | These plans added no packages: requirements and constraints changed only in 02-01, and package.json and the lockfile only in 02-06. pip freeze equals constraints.txt, and check:approved passes. | Claude (orchestrator), per the security audit | 2026-12-09 |
| AR-06 | T-02-40 | Client-side form validation is only a convenience. Every server model uses `extra="forbid"` and validates each field again. | Claude (orchestrator) | 2026-12-09 |
| AR-07 | T-02-45 | Browser photo pre-checks exist only for speed. The server checks every upload again with Pillow (format list, verify, pixel cap, frame rules, re-encode). | Claude (orchestrator) | 2026-12-09 |
| AR-08 | T-02-53 | URL filter, sort and search parameters are untrusted. The server accepts only typed values from an allow-list, and escapes LIKE input. | Claude (orchestrator) | 2026-12-09 |
| AR-09 | T-02-37 (IN-02) | Three session-end paths (SIGNED_OUT listener, expiry with no unsaved form, 403 refused) sign out locally but do not clear the in-memory query cache. The impact is low: the cache exists only in memory in that tab, and RequireAdmin hides every screen until an admin signs in again. **To be fixed at the start of Phase 3**, together with IN-03 (the photo disk cache after sign-out). | Claude (orchestrator) | 2026-12-09 |

**Carry-forward to Phase 5:** a strict Content-Security-Policy for the admin panel (IN-09); asserting the Supabase access-token lifetime in check_supabase; the media rate-limit bucket inherits T-01-31 and AR-01 (socket IP, in-memory counters). The Phase 1 carry-forwards are unchanged.

**Owner checks still pending** (in 02-VERIFICATION human_verification): the CSV round trip through Excel (CR-01), the two-window stale-edit test (CR-02/WR-05), and a real phone photo (WR-04).

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-09 | 69 | 69 (55 mitigated + 14 accepted) | 0 | gsd-security-auditor (ASVS L1, block_on high) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in the Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-09
