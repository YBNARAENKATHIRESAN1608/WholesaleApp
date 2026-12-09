"""Product CSV export and import (CAT-07; D-10, D-11, D-12).

The export and the import use the same columns, so an exported file can be edited in a
spreadsheet and imported back. Every exported row carries a ``version`` (the product's
``updated_at``): an existing product is only updated when the file still holds the version the
product has now, so importing an old file can never undo changes made in the app since the download
(stock adjustments, price edits). Text cells that a spreadsheet could run as a formula are written
with one extra leading apostrophe (OWASP CSV injection) and import strips exactly that one
apostrophe, so the round trip is lossless.

``check_products_csv`` never writes. ``apply_products_csv`` always re-checks the uploaded bytes
(an earlier dry run is never trusted) and then applies the whole file in one transaction.
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models import Category, Product, StockMovement
from app.services import audit
from app.services.catalogue import normalise_sku, now_utc
from app.services.stock import MAX_STOCK

COLUMNS = (
    "sku",
    "name",
    "category_slug",
    "description",
    "unit",
    "pack_size",
    "hsn_code",
    "moq",
    "qty_step",
    "price",
    "mrp",
    "gst_rate",
    "stock_qty",
    "is_active",
    "version",
)
# A file without these columns is still read: a file that only adds new products needs no version.
OPTIONAL_COLUMNS = ("version",)
TEXT_COLUMNS = ("sku", "name", "category_slug", "description", "unit", "pack_size")
# OWASP: a cell starting with one of these can be run as a formula by a spreadsheet. The
# full-width forms are included because some spreadsheet programs fold them to the ASCII ones.
DANGEROUS_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n", "＝", "＋", "－", "＠")

MAX_NUMBER = 1_000_000
# At most 10 digits: enough for every limit below, and a very long digit run never reaches int(),
# which refuses more than 4,300 digits with a ValueError (a 500 instead of a row error).
_WHOLE_RE = re.compile(r"^[0-9]{1,10}$")
_MONEY_RE = re.compile(r"^[0-9]{1,10}(\.[0-9]{1,2})?$")
_GST_RE = re.compile(r"^[0-9]{1,2}(\.[0-9]{1,2})?$")
_BOOLS = {"true": True, "yes": True, "1": True, "false": False, "no": False, "0": False}
MAX_VERSION_LENGTH = 40
CHANGED_SINCE_EXPORT = (
    "This product was changed in the app after you downloaded the file. "
    "Download a fresh file and re-apply your edits."
)
VERSION_REQUIRED = (
    "version: this product is already in the app, so its row needs the version from a "
    "downloaded file. Download a fresh file and re-apply your edits."
)
INVALID_VERSION = (
    "version: this is not a version from a downloaded file. "
    "Download a fresh file and re-apply your edits."
)
MAX_SHOWN_TEXT = 100


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def version_text(updated_at: datetime) -> str:
    """The ``version`` cell: the product's ``updated_at`` in UTC, to the microsecond."""
    return _as_utc(updated_at).isoformat(timespec="microseconds")


def _safe(text: str) -> str:
    """Write a text cell so a spreadsheet shows it as text: one extra leading apostrophe."""
    if text.startswith(DANGEROUS_PREFIXES) or text.startswith("'"):
        return "'" + text
    return text


def _unsafe(text: str) -> str:
    """Undo ``_safe``: strip exactly one leading apostrophe it could have added."""
    if len(text) > 1 and text[0] == "'" and (text[1] == "'" or text[1] in DANGEROUS_PREFIXES):
        return text[1:]
    return text


# ---- export ---------------------------------------------------------------------------------


def export_products_csv(db: Session) -> bytes:
    """Every product (hidden ones too), by SKU, as UTF-8 with a BOM so Excel reads it right."""
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(COLUMNS)
    rows = db.execute(
        select(Product, Category.slug)
        .join(Category, Category.id == Product.category_id)
        .order_by(Product.sku)
    )
    for product, slug in rows:
        writer.writerow(
            [
                _safe(product.sku),
                _safe(product.name),
                _safe(slug),
                _safe(product.description or ""),
                _safe(product.unit or ""),
                _safe(product.pack_size or ""),
                product.hsn_code or "",
                product.moq,
                product.qty_step,
                str(product.price),
                "" if product.mrp is None else str(product.mrp),
                str(product.gst_rate),
                product.stock_qty,
                "true" if product.is_active else "false",
                version_text(product.updated_at),
            ]
        )
    return buffer.getvalue().encode("utf-8-sig")


# ---- check ----------------------------------------------------------------------------------


@dataclass
class ParsedRow:
    row: int
    values: dict[str, Any]
    is_new: bool = False
    changed: bool = False


@dataclass
class CheckResult:
    valid: bool
    errors: list[dict[str, Any]]
    warnings: list[dict[str, Any]]
    summary: dict[str, int]
    truncated: bool
    rows: list[ParsedRow] = field(default_factory=list)
    changes: list[dict[str, Any]] = field(default_factory=list)
    changes_truncated: bool = False

    def as_dict(self) -> dict[str, Any]:
        return {
            "valid": self.valid,
            "errors": self.errors,
            "warnings": self.warnings,
            "summary": self.summary,
            "truncated": self.truncated,
            "changes": self.changes,
            "changes_truncated": self.changes_truncated,
        }


class _Bad(Exception):
    """One cell that cannot be accepted: a machine code and a plain message for the owner."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class _Problems:
    def __init__(self, max_errors: int) -> None:
        self.max_errors = max_errors
        self.errors: list[dict[str, Any]] = []
        self.warnings: list[dict[str, Any]] = []
        self.truncated = False

    def error(self, row: int, column: str | None, code: str, message: str, **extra: Any) -> None:
        if len(self.errors) >= self.max_errors:
            self.truncated = True  # one more than the cap exists; the rest are not listed
            return
        self.errors.append(
            {"row": row, "column": column, "code": code, "message": message, **extra}
        )

    def warning(self, row: int, column: str, message: str) -> None:
        self.warnings.append({"row": row, "column": column, "message": message})


def _whole(column: str, cell: str, low: int, high: int) -> int:
    bad = _Bad("invalid_number", f"{column}: enter a whole number from {low:,} to {high:,}.")
    if not _WHOLE_RE.match(cell):
        raise bad
    try:
        value = int(cell)
    except ValueError:  # pragma: no cover - the pattern above already bounds the length
        raise bad from None
    if not low <= value <= high:
        raise bad
    return value


def _money(column: str, cell: str) -> Decimal:
    cleaned = cell.replace(" ", "").replace("₹", "").replace(",", "")
    if not _MONEY_RE.match(cleaned):
        raise _Bad(
            "invalid_money",
            f"{column}: enter an amount such as 95 or 95.50, with at most 2 decimals.",
        )
    return Decimal(cleaned)


def _empty_cell(column: str) -> _Bad:
    return _Bad("required", f"{column}: this cannot be empty.")


def _text(column: str, cell: str, *, limit: int, required: bool) -> str | None:
    if not cell:
        if required:
            raise _empty_cell(column)
        return None
    if len(cell) > limit:
        raise _Bad(
            "too_long",
            f"{column}: this is {len(cell):,} characters. Keep it to {limit:,} or fewer.",
        )
    return cell


_HSN_HELP = "hsn_code: enter 4, 6 or 8 digits, such as 0902."


def _hsn(cell: str, row: int, problems: _Problems) -> str:
    if not re.fullmatch(r"[0-9]{3,8}", cell):
        raise _Bad("invalid_hsn", _HSN_HELP)
    if len(cell) in (3, 5, 7):  # a spreadsheet drops the leading zero of a number-looking cell
        padded = "0" + cell
        problems.warning(row, "hsn_code", f"hsn_code: {cell} was changed to {padded}.")
        return padded
    return cell


def _version(cell: str) -> datetime:
    if len(cell) > MAX_VERSION_LENGTH:
        raise _Bad("invalid_version", INVALID_VERSION)
    try:
        parsed = datetime.fromisoformat(cell)
    except ValueError:
        raise _Bad("invalid_version", INVALID_VERSION) from None
    if parsed.tzinfo is None:  # every exported version has its UTC offset
        raise _Bad("invalid_version", INVALID_VERSION)
    return parsed.astimezone(UTC)


def _parse_cell(column: str, cell: str, row: int, problems: _Problems) -> Any:
    """Parse one cell to its stored value. Raises ``_Bad`` for a cell that cannot be accepted."""
    if column in TEXT_COLUMNS:
        cell = _unsafe(cell)
    if column == "sku":
        if not cell:
            raise _empty_cell(column)
        try:
            return normalise_sku(cell)
        except ValueError as exc:
            raise _Bad("invalid_sku", f"sku: {exc}") from None
    if column == "name":
        return _text(column, cell, limit=200, required=True)
    if column == "category_slug":
        slug = _text(column, cell, limit=200, required=True)
        return slug.lower() if slug else slug
    if column == "description":
        return _text(column, cell, limit=2000, required=False)
    if column == "unit":
        return _text(column, cell, limit=40, required=True)
    if column == "pack_size":
        return _text(column, cell, limit=80, required=False)
    if column == "hsn_code":
        return _hsn(cell, row, problems) if cell else None
    if column in ("moq", "qty_step"):
        if not cell:
            raise _empty_cell(column)
        return _whole(column, cell, 1, MAX_NUMBER)
    if column == "price":
        if not cell:
            raise _empty_cell(column)
        return _money(column, cell)
    if column == "mrp":
        return _money(column, cell) if cell else None
    if column == "gst_rate":
        if not cell:
            raise _empty_cell(column)
        if not _GST_RE.match(cell) or Decimal(cell) > 40:
            raise _Bad("invalid_gst", "gst_rate: enter a GST percentage from 0 to 40, such as 5.")
        return Decimal(cell)
    if column == "stock_qty":
        # The same ceiling as a stock adjustment, so any exported stock can be imported back.
        return _whole(column, cell, 0, MAX_STOCK) if cell else None
    if column == "is_active":
        if not cell:
            raise _empty_cell(column)
        if cell.lower() not in _BOOLS:
            raise _Bad("invalid_bool", "is_active: write true or false.")
        return _BOOLS[cell.lower()]
    if column == "version":
        return _version(cell) if cell else None
    raise AssertionError(column)  # pragma: no cover - COLUMNS is closed


def check_products_csv(db: Session, data: bytes, settings: Any) -> CheckResult:
    """Check the whole file and say what an import would do. Writes nothing."""
    problems = _Problems(settings.CSV_MAX_ERRORS)
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        problems.error(
            1,
            None,
            "not_utf8",
            "This file is not saved as UTF-8. In Excel choose Save As, then "
            "CSV UTF-8 (Comma delimited).",
        )
        return _finish(problems, [])
    try:
        if "\x00" in text:
            raise csv.Error("NUL character")
        records = list(csv.reader(io.StringIO(text, newline="")))
    except csv.Error:
        problems.error(
            1,
            None,
            "unreadable",
            "This file could not be read as a CSV. Start from the exported file.",
        )
        return _finish(problems, [])
    if not records or not any(cell.strip() for cell in records[0]):
        return _empty_file(problems)
    header = [cell.strip().lower() for cell in records[0]]
    if len(header) == 1 and (";" in header[0] or "\t" in header[0]):
        problems.error(
            1,
            None,
            "semicolon_separated",
            "This file uses semicolons between columns. In Excel choose Save As, then "
            "CSV UTF-8 (Comma delimited), and choose that file.",
        )
        return _finish(problems, [])
    missing = [name for name in COLUMNS if name not in header and name not in OPTIONAL_COLUMNS]
    unknown = [name for name in dict.fromkeys(header) if name not in COLUMNS]
    if missing or unknown or len(set(header)) != len(header):
        problems.error(
            1,
            None,
            "header_mismatch",
            "The column names do not match. Missing: "
            f"{', '.join(missing) or 'none'}. Not recognised: {', '.join(unknown) or 'none'}. "
            "Start from the exported file.",
            missing=missing,
            unknown=unknown,
        )
        return _finish(problems, [])

    data_rows = [(n, cells) for n, cells in enumerate(records[1:], start=2) if _has_content(cells)]
    if not data_rows:
        return _empty_file(problems)
    if len(data_rows) > settings.CSV_MAX_ROWS:
        problems.error(
            1,
            None,
            "too_many_rows",
            f"This file is too big. Import up to {settings.CSV_MAX_ROWS:,} products at a time "
            f"({settings.CSV_MAX_BYTES // (1024 * 1024)} MB).",
        )
        return _finish(problems, [])

    categories = {c.slug: c for c in db.scalars(select(Category))}
    slugs = {c.id: slug for slug, c in categories.items()}
    parents = set(db.scalars(select(Category.parent_id).where(Category.parent_id.is_not(None))))

    parsed: list[ParsedRow] = []
    seen: dict[str, int] = {}
    for number, cells in data_rows:
        if len(cells) != len(header):
            problems.error(
                number,
                None,
                "column_count",
                f"This row has {len(cells)} columns but the header has {len(header)}. "
                "Check for a missing or extra comma.",
            )
            continue
        by_name = dict(zip(header, cells, strict=True))
        values: dict[str, Any] = {}
        ok = True
        for column in COLUMNS:
            raw = by_name.get(column, "")
            cell = raw if column == "description" else raw.strip()
            try:
                values[column] = _parse_cell(column, cell, number, problems)
            except _Bad as bad:
                problems.error(number, column, bad.code, bad.message)
                ok = False
        if ok:
            slug = values["category_slug"]
            category = categories.get(slug)
            if category is None:
                problems.error(
                    number,
                    "category_slug",
                    "unknown_category",
                    f"category_slug: there is no category '{slug}'. "
                    "Use a category_slug from the exported file.",
                )
                ok = False
            elif category.id in parents:
                problems.error(
                    number,
                    "category_slug",
                    "category_not_leaf",
                    f"category_slug: '{slug}' has sub-categories. Use one of its sub-categories.",
                )
                ok = False
            else:
                values["category_id"] = category.id
        if ok:
            sku = values["sku"]
            if sku in seen:
                problems.error(
                    number,
                    "sku",
                    "duplicate_sku",
                    f"sku: {sku} is already on row {seen[sku]}. Each SKU can appear once.",
                )
                ok = False
            else:
                seen[sku] = number
        if ok:
            parsed.append(ParsedRow(number, values))

    wanted_skus = [r.values["sku"] for r in parsed]
    existing = {p.sku: p for p in db.scalars(select(Product).where(Product.sku.in_(wanted_skus)))}
    summary = {"create": 0, "update": 0, "unchanged": 0}
    changes = _Changes(settings.CSV_MAX_ERRORS)
    for item in parsed:
        product = existing.get(item.values["sku"])
        if product is None:
            if item.values["stock_qty"] is None:
                problems.error(
                    item.row,
                    "stock_qty",
                    "stock_required",
                    "stock_qty: a new product needs its starting stock (0 or more).",
                )
                continue
            item.is_new = True
            summary["create"] += 1
            changes.add(item, "create", _new_fields(item.values))
            continue
        version = item.values["version"]
        if version is None:
            problems.error(item.row, "version", "version_required", VERSION_REQUIRED)
            continue
        if version != _as_utc(product.updated_at):
            problems.error(item.row, "version", "changed_since_export", CHANGED_SINCE_EXPORT)
            continue
        fields = _changed_fields(product, item.values, slugs)
        item.changed = bool(fields)
        summary["update" if item.changed else "unchanged"] += 1
        if fields:
            changes.add(item, "update", fields)
    problems.errors.sort(key=lambda e: e["row"])
    result = _finish(problems, parsed, summary)
    result.changes = changes.items
    result.changes_truncated = changes.truncated
    return result


def _has_content(cells: list[str]) -> bool:
    return any(cell.strip() for cell in cells)


def _empty_file(problems: _Problems) -> CheckResult:
    problems.error(
        1, None, "empty_file", "This file has no products in it. Start from the exported file."
    )
    return _finish(problems, [])


def _finish(
    problems: _Problems, rows: list[ParsedRow], summary: dict[str, int] | None = None
) -> CheckResult:
    return CheckResult(
        valid=not problems.errors,
        errors=problems.errors,
        warnings=problems.warnings,
        summary=summary or {"create": 0, "update": 0, "unchanged": 0},
        truncated=problems.truncated,
        rows=rows,
    )


_COMPARED = (
    "category_id", "name", "description", "unit", "pack_size", "hsn_code", "moq", "qty_step",
    "price", "mrp", "gst_rate", "is_active",
)


def _stored(product: Product, name: str) -> Any:
    value = getattr(product, name)
    return (value or None) if isinstance(value, str) else value  # "" and NULL are the same


def _shown(value: Any) -> str | None:
    """A stored value as the owner reads it in the check step."""
    if value is None:
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    text = str(value)
    return text if len(text) <= MAX_SHOWN_TEXT else text[: MAX_SHOWN_TEXT - 1] + "\u2026"


def _changed_fields(
    product: Product, values: dict[str, Any], slugs: dict[UUID, str]
) -> list[dict[str, Any]]:
    """Every value the import would change on an existing product: ``{field, old, new}``."""
    fields = []
    for name in _COMPARED:
        old, new = _stored(product, name), values[name]
        if old == new:
            continue
        if name == "category_id":
            fields.append(
                {"field": "category_slug", "old": slugs.get(old), "new": values["category_slug"]}
            )
        else:
            fields.append({"field": name, "old": _shown(old), "new": _shown(new)})
    wanted = values["stock_qty"]
    if wanted is not None and wanted != product.stock_qty:
        fields.append({"field": "stock_qty", "old": str(product.stock_qty), "new": str(wanted)})
    return fields


def _new_fields(values: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {"field": "price", "old": None, "new": _shown(values["price"])},
        {"field": "stock_qty", "old": None, "new": _shown(values["stock_qty"])},
    ]


class _Changes:
    """The per-product list of what an import would change, capped like the problem list."""

    def __init__(self, limit: int) -> None:
        self.limit = limit
        self.items: list[dict[str, Any]] = []
        self.truncated = False

    def add(self, item: ParsedRow, action: str, fields: list[dict[str, Any]]) -> None:
        if len(self.items) >= self.limit:
            self.truncated = True
            return
        self.items.append(
            {"row": item.row, "sku": item.values["sku"], "action": action, "fields": fields}
        )


# ---- apply ----------------------------------------------------------------------------------


def apply_products_csv(
    db: Session, actor_id: UUID, data: bytes, settings: Any
) -> tuple[CheckResult, dict[str, int]]:
    """Import the file: all of it or nothing. The bytes are re-checked, never trusted."""
    result = check_products_csv(db, data, settings)
    if not result.valid:
        raise ApiError(
            422,
            "Nothing was imported. Fix the problems listed and try again.",
            "csv_invalid",
            extra=result.as_dict(),
        )

    skus = [item.values["sku"] for item in result.rows]
    # Stable lock order (by id), so two overlapping imports cannot deadlock.
    locked = {
        p.sku: p
        for p in db.scalars(
            select(Product)
            .where(Product.sku.in_(skus))
            .order_by(Product.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    }
    # The check ran without locks: re-check every version now that the rows are locked, so a
    # change saved between the check and the lock is never overwritten.
    for item in result.rows:
        product = locked.get(item.values["sku"])
        if item.is_new:
            if product is not None:
                raise _changed_elsewhere()
        elif product is None or item.values["version"] != _as_utc(product.updated_at):
            raise _changed_elsewhere()

    created = updated = unchanged = stock_changes = 0
    try:
        with db.begin_nested():
            for item in result.rows:
                values = item.values
                product = locked.get(values["sku"])
                if product is None:
                    product = Product(
                        **{name: values[name] for name in ("sku", *_COMPARED)},
                        stock_qty=values["stock_qty"] or 0,
                    )
                    db.add(product)
                    db.flush()
                    created += 1
                    if product.stock_qty > 0:
                        _movement(db, actor_id, product, product.stock_qty)
                        stock_changes += 1
                    _audit_row(db, actor_id, "product.import_create", product, {})
                    continue
                before = _audited(product)
                changed = False
                for name in _COMPARED:
                    if _stored(product, name) != values[name]:
                        setattr(product, name, values[name])
                        changed = True
                wanted = values["stock_qty"]
                if wanted is not None and wanted != product.stock_qty:
                    change = wanted - product.stock_qty
                    product.stock_qty = wanted
                    _movement(db, actor_id, product, change)
                    stock_changes += 1
                    changed = True
                if changed:
                    updated += 1
                    _audit_row(db, actor_id, "product.import_update", product, before)
                else:
                    unchanged += 1
            audit.record(
                db,
                actor_id,
                "product.import",
                "product",
                None,
                {
                    "created": created,
                    "updated": updated,
                    "unchanged": unchanged,
                    "stock_changes": stock_changes,
                },
            )
            db.flush()
    except IntegrityError:
        db.rollback()
        raise _changed_elsewhere() from None
    db.commit()
    result.summary = {"create": created, "update": updated, "unchanged": unchanged}
    return result, {
        "created": created,
        "updated": updated,
        "unchanged": unchanged,
        "stock_changes": stock_changes,
    }


def _audited(product: Product) -> dict[str, Any]:
    return {name: getattr(product, name) for name in (*_COMPARED, "stock_qty")}


def _audit_row(
    db: Session, actor_id: UUID, action: str, product: Product, before: dict[str, Any]
) -> None:
    """One audit row per created or changed product, with every changed value (D-02)."""
    audit.record(
        db, actor_id, action, "product", str(product.id),
        {"sku": product.sku, **audit.changed_fields(before, _audited(product))},
    )


def _changed_elsewhere() -> ApiError:
    return ApiError(
        409,
        "Products were changed by someone else while importing. Nothing was imported; "
        "check the file again.",
        "changed_elsewhere",
    )


def _movement(db: Session, actor_id: UUID, product: Product, change: int) -> None:
    db.add(
        StockMovement(
            product_id=product.id,
            change=change,
            stock_after=product.stock_qty,
            reason="csv_import",
            actor_id=actor_id,
            created_at=now_utc(),
        )
    )


__all__ = [
    "COLUMNS",
    "DANGEROUS_PREFIXES",
    "OPTIONAL_COLUMNS",
    "TEXT_COLUMNS",
    "CheckResult",
    "apply_products_csv",
    "check_products_csv",
    "export_products_csv",
    "version_text",
]
