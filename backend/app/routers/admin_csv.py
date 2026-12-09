"""Admin product CSV: download every product, check a file, import it (CAT-07, D-10..D-12).

The import handler declares no body parameter, so FastAPI reads nothing from the request until
the admin check has passed; the raw body is then read with a cap.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request, Response
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.body import read_capped_body
from app.core.db import get_db
from app.core.errors import ApiError
from app.services import csv_products
from app.services.profiles import Principal

router = APIRouter(prefix="/admin/products", tags=["admin"])

# The route-level limit is defence in depth, a little above the real cap so that an
# over-size file gets the specific ``csv_too_large`` answer from read_capped_body.
BODY_LIMIT_MARGIN = 1024 * 1024
MAX_CSV_BYTES = 2 * 1024 * 1024
IST = timezone(timedelta(hours=5, minutes=30))  # India has no daylight saving


def export_file_name(now: datetime) -> str:
    """``products-YYYYMMDD-HHMM.csv`` in India time, so downloads on the same day differ.

    The admin panel names the file the same way (exportStamp in pages/import-export/api.ts).
    """
    return f"products-{now.astimezone(IST).strftime('%Y%m%d-%H%M')}.csv"


@router.get("/export.csv")
def export_csv(db: Session = Depends(get_db)) -> Response:
    data = csv_products.export_products_csv(db)
    filename = export_file_name(datetime.now(IST))
    return Response(
        content=data,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.post("/import", max_body_size=MAX_CSV_BYTES + BODY_LIMIT_MARGIN)
async def import_csv(
    request: Request,
    dry_run: bool = True,
    principal: Principal = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type != "text/csv":
        raise ApiError(415, "Upload a CSV file", "unsupported_csv")
    settings = request.app.state.settings
    data = await read_capped_body(request, settings.CSV_MAX_BYTES, code="csv_too_large")
    if dry_run:
        result = await run_in_threadpool(csv_products.check_products_csv, db, data, settings)
        return result.as_dict()
    result, applied = await run_in_threadpool(
        csv_products.apply_products_csv, db, principal.user_id, data, settings
    )
    return {**result.as_dict(), "applied": applied}
