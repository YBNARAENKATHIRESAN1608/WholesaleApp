---
phase: 02-catalogue-stock-admin-panel
plan: 04
subsystem: api
tags: [fastapi, pillow, webp, media, rate-limit, raw-body-upload]
status: complete

requires:
  - phase: 02-catalogue-stock-admin-panel
    provides: audit.record (plan 02-01), Pillow 13.0.0 installed after owner approval (plan 02-01), member_visible_products and image_urls (plan 02-03)
  - phase: 01-foundation-auth
    provides: get_current_user / require_admin, AppWideSlowAPIMiddleware, PasswordRateLimiter pattern
provides:
  - "POST /admin/products/{id}/images: raw-body JPEG/PNG/WebP upload, re-encoded to full (<=1600 px) and thumbnail (<=400 px) WebP with metadata removed (CAT-06, D-05)"
  - "PUT .../images/order (exact permutation) and DELETE .../images/{image_id}; at most 5 photos per product"
  - "GET /media/{image_id}/{thumb|full}: login required, members see visible products only, image/webp, private one-day cache, nosniff (D-19)"
  - "Per-client media rate bucket (RATE_LIMIT_MEDIA, default 1200/minute), separate from the app-wide 120/minute (D-20)"
  - "app.core.body.read_capped_body, reused by the CSV upload in plan 02-05"
affects: [02-05, 02-12, 02-13, phase-03, phase-05]

actuals:
  tokens: 36000
  tasks: 3
  commits: 3
plan_head_before: 70f7ab040a82f43df8e9d0ed4d55d1c89e0619dc
plan_head_after: adb2ac45b4f51848b6e2a40d24386eac1f1204d5
commits: 3

tech-stack:
  added: []
  patterns:
    - "Upload routes declare no file, form or body parameters, so nothing is read before the auth dependencies; the body is read afterwards with a capped streaming reader"
    - "A route-level max_body_size sits 1 MiB above the real cap, so an over-size photo still gets the specific image_too_large code and only absurd bodies hit the generic 413"
    - "Row is deleted and committed before its files are unlinked, so a failed unlink leaves a stray file, never a broken link"
    - "Media rate limit is a branch at the top of AppWideSlowAPIMiddleware.dispatch: media requests use only their own bucket, checked before authentication, fail closed with 503"

key-files:
  created:
    - backend/app/core/body.py
    - backend/app/services/images.py
    - backend/app/routers/admin_images.py
    - backend/app/routers/media.py
    - backend/tests/test_admin_images.py
    - backend/tests/test_media.py
  modified:
    - backend/app/core/config.py
    - backend/app/core/ratelimit.py
    - backend/app/main.py
    - backend/.env.example

key-decisions:
  - "Route-level max_body_size (FastAPI 0.165 supports it) is set to 8 MiB + 1 MiB, not 8 MiB, so the authoritative read_capped_body answers 413 image_too_large for ordinary over-size files; a body over 9 MiB is stopped earlier with the generic http_413"
  - "MEDIA_ROOT is resolved to an absolute path in Settings (dev default backend/media, already git-ignored)"
  - "Photo order is sort_order 0..n-1 with 0 the main photo; removal renumbers the rest so a count of photos always equals max sort_order + 1"

patterns-established:
  - "Raw-body upload handler: content-type check, capped read, CPU work in run_in_threadpool, then DB work in run_in_threadpool"
  - "Stored paths are relative POSIX paths built from UUIDs only; resolve_media_path refuses anything that resolves outside the media root or is not a file"

requirements-completed: [CAT-06]

coverage:
  - id: D1
    description: "A JPEG upload becomes a 1600 px and a 400 px WebP under MEDIA_ROOT/products/<product>/<image>-full|thumb.webp, relative paths in the database, audited with the acting admin"
    requirement: CAT-06
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_images.py#test_a_jpeg_upload_becomes_a_full_and_a_thumbnail_webp"
        status: pass
    human_judgment: false
  - id: D2
    description: "GIF, TIFF, text, truncated, wrong content type, empty, 100 MP, animated PNG/WebP are 415 unsupported_image with nothing stored; over 8 MiB is 413 image_too_large (declared and chunked)"
    requirement: CAT-06
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_images.py (parametrised refusal test, 8 MiB and chunked tests)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Stored photos carry no EXIF or GPS, orientation is applied, alpha is kept"
    requirement: CAT-06
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_images.py#test_exif_orientation_is_applied_and_exif_and_gps_are_removed"
        status: pass
    human_judgment: false
  - id: D4
    description: "At most 5 photos (409 too_many_images, nothing written), exact-permutation reorder (422 not_a_permutation), removal deletes files and renumbers, each audited"
    requirement: CAT-06
    verification:
      - kind: integration
        ref: "backend/tests/test_admin_images.py (sixth photo, reorder, remove tests)"
        status: pass
    human_judgment: false
  - id: D5
    description: "/media needs a login; a member gets 404 for a photo of a hidden product, hidden sub-category or hidden parent, the admin 200; an escaping stored path or a missing file is 404"
    requirement: CAT-06
    verification:
      - kind: integration
        ref: "backend/tests/test_media.py (visibility, traversal and missing-file tests)"
        status: pass
    human_judgment: false
  - id: D6
    description: "Media has its own limit: 40 thumbnails never 429 and leave the app-wide bucket alone; RATE_LIMIT_MEDIA enforced including unauthenticated requests; a failing limit store is 503; an invalid rate stops startup"
    requirement: CAT-06
    verification:
      - kind: integration
        ref: "backend/tests/test_media.py (rate limit tests)"
        status: pass
    human_judgment: false

duration: 1 session
completed: 2026-12-09
---

# Phase 2 Plan 04: Product Photos and the Authenticated /media Route Summary

**Raw-body photo upload re-encoded by Pillow into 1600 px and 400 px metadata-free WebP, served only through a login-gated /media route with its own per-client rate limit.**

## Accomplishments

- Tracer slice first: one JPEG upload through the admin route, resized, stored, recorded, audited and fetched back through `/media`, then expanded.
- Upload routes read nothing before authentication (no file, form or body parameters); `read_capped_body` refuses a declared or streamed body over 8 MiB with `image_too_large`.
- Pillow pipeline: format allow-list at open, `verify()` then re-open, 40 MP cap, single frame only, JPEG draft decode, EXIF orientation applied, WebP re-encode with no exif or icc arguments.
- Photo management: five per product (checked under a product row lock), exact-permutation reorder, removal with renumbering, every change audited.
- `/media/{image_id}/{thumb|full}` sits behind `get_current_user`; members are filtered through `member_visible_products()`; stored paths are checked with `resolve().is_relative_to(MEDIA_ROOT)`.
- `MediaRateLimiter` and a `/media/` branch in the app-wide middleware: separate bucket, checked before auth, fail closed.

## Task Commits

1. **Task 1 (tracer): upload, resize, store, serve** - `2995440`
2. **Task 2: reorder, remove, bad-file refusals** - `4c9957c`
3. **Task 3: media rate limit and visibility tests** - `adb2ac4`

## Verification

- `pytest backend/tests --require-db`: 534 passed, 0 skipped.
- `pytest backend/tests/test_deny_by_default.py --no-db`: 46 passed (the walkers cover the three new photo routes and `/media`).
- `ruff check backend`: clean.
- No route uses `UploadFile`, `File(` or `Form(`.

## Deviations from Plan

None - plan executed as written. One judgement call inside the plan's own wording: the optional route-level `max_body_size` was set to 8 MiB + 1 MiB so the specific `image_too_large` code still answers for a 8 MiB + 1 byte body, as the behaviour list requires (see key-decisions).

## Notes

- Opening a 40 MP to 80 MP image makes Pillow emit a `DecompressionBombWarning` (it appears once in the test run). The upload is still refused with 415 by our own pixel cap; the warning is informational.
- `process_upload` runs in the threadpool, so a slow decode does not block the event loop. Worker threads share the request's SQLAlchemy session one after another, as the existing sync routes already do.
- Rate-limit keys remain the socket address only (Phase 5 trusted-proxy follow-up already recorded in `ratelimit.py`).

## Known Stubs

None.

## Threat Flags

None. The new surface (photo upload, `/media`, filesystem under `MEDIA_ROOT`) is all covered by T-02-22 to T-02-28 in the plan.

## Self-Check: PASSED

- Files created: body.py, images.py, admin_images.py, media.py, test_admin_images.py, test_media.py - found.
- Commits 2995440, 4c9957c, adb2ac4 - reachable from HEAD.
