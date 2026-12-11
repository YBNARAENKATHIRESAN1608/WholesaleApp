---
phase: "03"
slug: "member-app-cart-checkout-orders"
status: verified
threats_open: 0
asvs_level: 1
created: "2026-12-10"
---

# Phase 03 — Security

## Trust Boundaries
| Boundary | Description | Data Crossing |
|---|---|---|
| member app → FastAPI (cart, orders, devices) | require_member and the must-change gate; the server decides money and stock | Orders and money (high) |
| public internet → /account-requests | 2 public routes: rate-limited, body-capped, extra=forbid, honeypot, pending cap | Applicant PII and passwords (high) |
| admin panel → /admin/orders, /admin/account-requests | admin_only (require_admin_role first) | Order state, approvals (high) |
| FastAPI → Supabase Admin API | banned create, unban, delete, ban, global sign-out | Accounts (critical) |
| FastAPI → SMTP / Expo push | after commit, run_safely, no PII in logs | Notifications (medium) |
| npm registry → developer PC | exact pins, ignore-scripts, check-approved, audit gate | Supply chain (high) |
| phone storage | SecureStore (WHEN_UNLOCKED_THIS_DEVICE_ONLY), wiped on every session end | Session tokens (high) |

## Threat Register
- 108 rows: T-03-01 to T-03-91, plus 17 T-03-SC rows.
- **Status:** 89 closed by mitigation found in code, and 19 closed as accepted risk. There are 0 open at or above high.
- **Evidence:** the full file:line evidence table is from the 2026-12-10 gsd-security-auditor run.
- **Plan text amended:** T-03-30's mitigation no longer includes `compare_digest`. It was removed as dead code in WR-07, because the lookup already matches the SHA-256 exactly. The other controls hold: a 32-byte token, hash-only storage, a 30/min limit, and no-store.

## Accepted Risks Log
| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---|---|---|---|---|
| AR-10 | T-03-SC (15 plans) | These plans added no packages. Only the 03-11 commits touched the mobile manifests; the backend and admin manifests are unchanged; freeze equals constraints. | Claude (orchestrator) | 2026-12-10 |
| AR-11 | T-03-13 / IN-05 | Repeated cart PUTs could binary-search the exact stock in about 20 requests. The refusal itself is required (D-05). There are about 50 vetted members, plus an app-wide rate limit. Revisit if exact-stock secrecy matters. | Claude (orchestrator) | 2026-12-10 |
| AR-12 | T-03-31 / IN-01 | `username_taken` lets someone enumerate usernames. This is needed for self-chosen usernames; the route is limited to 5/hour per IP, and usernames are not secrets. | Claude (orchestrator) | 2026-12-10 |
| AR-13 | T-03-50 | The GSTIN wording differs between Settings (as accepted by the owner) and the Members form. This is intentional. | Claude (orchestrator) | 2026-12-10 |
| AR-14 | T-03-84 | Request-form validation on the client is only a convenience; the server re-validates everything with extra=forbid. | Claude (orchestrator) | 2026-12-10 |
| AR-15 | T-03-61, T-03-SC (03-11) | **decode-uri-component audit exception** (GHSA-vcc3-ghjq-m6fr, GHSA-qr28-fpjm-wq7f): expo-router@57.0.32 → query-string@7.1.3. The impact is a client-side denial of service from a crafted deep link; there is no server-side use. No fix exists within SDK 57, and the ESM-only 0.5.1 cannot be used as an override. **Re-check at the Phase 4 SDK 58 upgrade.** Any other high or critical finding is a STOP. | Claude (orchestrator) | 2026-12-10 |
| AR-16 | T-03-29 residual / IN-02 | The public request limits use the socket IP and are kept in memory; behind Caddy they would become one shared bucket. Carried forward to Phase 5 with T-01-31 and AR-01. | Claude (orchestrator) | 2026-12-10 |

**Phase 2 AR-09 is resolved:** T-03-48 clears the admin cache on every session end, T-03-45 makes /media no-store, and T-03-63 wipes the app on every session end.

**Owner notice:** the orchestrator approved react-native-reanimated, gesture-handler, worklets, react-dom, expo-asset and react-test-renderer at exact SDK 57 bundled pins, overriding the research list of packages not to install, because expo-router 57 requires them.

**Carry-forward:**
- **Phase 4:**
  - Refuse payment for orders that are not `placed` (IN-12).
  - Re-check AR-15 at the SDK 58 upgrade.
  - Verify live that ban_duration on create works (IN-13).
- **Phase 5:** the trusted proxy setting and a shared limiter store (AR-16).
- **Low residuals:** IN-11 (reject deletes the auth user before commit) and IN-06 (session chunk overwrite).

## Security Audit Trail
| Audit Date | Threats Total | Closed | Open | Run By |
|---|---|---|---|---|
| 2026-12-10 | 108 | 108 (89 mitigated + 19 accepted) | 0 | gsd-security-auditor (ASVS L1, block_on high) |

## Sign-Off
- [x] All threats have a disposition
- [x] Accepted risks documented
- [x] `threats_open: 0` confirmed
- [x] `status: verified`

**Approval:** verified 2026-12-10
