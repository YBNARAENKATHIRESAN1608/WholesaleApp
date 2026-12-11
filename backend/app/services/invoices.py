"""GST invoices: numbering, tax split and the frozen snapshot (INV-03, D-10, D-12, D-13).

``issue_for_order`` never commits. The caller (``payments.mark_paid`` today) commits once, so the
invoice number comes from the same transaction as the payment: a rollback rolls the counter back
too and the numbers of a financial year stay gap-free.

The snapshot freezes everything the PDF shows (seller, buyer, lines, tax split, payment line), so a
later edit of Settings, a member or a product never changes an invoice that was already issued.
"""

from __future__ import annotations

import logging
import os
import re
import secrets
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models import BusinessSettings, Invoice, Order, OrderItem, Profile
from app.services import audit, gst_states, invoice_pdf, numbering
from app.services.catalogue import now_utc
from app.services.money import CENT

logger = logging.getLogger(__name__)

DEFAULT_PREFIX = "INV"
SNAPSHOT_VERSION = 1
SELLER_REQUIRED = ("legal_name", "gstin", "address", "state_code")

LABEL_PAID_ONLINE = "Paid online (Razorpay)"
LABEL_PAID_SHOP = "Paid (settled by the shop)"
LABEL_ON_CREDIT = "On credit, to be settled with the shop"


def format_invoice_no(prefix: str, start_year: int, seq: int) -> str:
    """``INV/26-27/0001``."""
    return f"{prefix}/{start_year % 100:02d}-{(start_year + 1) % 100:02d}/{seq:04d}"


def seller_details_missing(row: BusinessSettings | None) -> list[str]:
    """The seller fields an invoice needs that Settings still leaves empty."""
    if row is None:
        return list(SELLER_REQUIRED)
    return [name for name in SELLER_REQUIRED if not (getattr(row, name) or "").strip()]


def split_tax(line_gst: Decimal, intra_state: bool) -> tuple[Decimal, Decimal, Decimal]:
    """``(cgst, sgst, igst)`` for one line. Intra-state: half each (CGST rounded half-up to the
    paisa, SGST the remainder, so the two always sum to the line GST); inter-state: all IGST."""
    zero = Decimal("0.00")
    if not intra_state:
        return zero, zero, line_gst.quantize(CENT)
    cgst = (line_gst / 2).quantize(CENT, rounding=ROUND_HALF_UP)
    return cgst, (line_gst - cgst).quantize(CENT), zero


def invoice_for_order(db: Session, order_id: UUID) -> Invoice | None:
    return db.execute(select(Invoice).where(Invoice.order_id == order_id)).scalar_one_or_none()


def _money(value: Decimal) -> str:
    return str(value.quantize(CENT))


def _state_name(code: str | None) -> str | None:
    return gst_states.state_name(code) if code else None


def _payment_label(order: Order, provider: str | None) -> str:
    """The payment line follows how the money was really settled, not the method chosen at checkout.

    ``provider`` is the payment row that triggered the invoice: ``razorpay`` (paid online),
    ``offline`` (the owner marked it paid) or ``None`` (a credit order invoiced at confirmation).
    """
    if provider == "razorpay":
        return LABEL_PAID_ONLINE
    return LABEL_PAID_SHOP if order.payment_status == "paid" else LABEL_ON_CREDIT


def issue_for_order(
    db: Session,
    order: Order,
    actor_id: UUID | None,
    *,
    now: datetime | None = None,
    provider: str | None = None,
) -> Invoice:
    """The order's invoice: the existing one, or a new one with the next number. Never commits.

    ``provider`` is the settlement that issues the invoice (see ``_payment_label``).
    """
    existing = invoice_for_order(db, order.id)
    if existing is not None:
        return existing

    issued_at = now or now_utc()
    settings = db.scalars(select(BusinessSettings).limit(1)).first()
    profile = db.get(Profile, order.member_id)
    items = list(
        db.scalars(
            select(OrderItem)
            .where(OrderItem.order_id == order.id)
            .order_by(OrderItem.product_name, OrderItem.id)
        )
    )

    seller_state_code = (settings.state_code if settings else None) or None
    # Without a buyer state (an old profile) or a seller state (Settings not filled in yet, D-13)
    # the sale is treated as inside the seller's own state, the usual case for this shop: only two
    # known and different codes make it an inter-state (IGST) sale (D-12).
    buyer_state_code = order.buyer_state_code or (profile.state_code if profile else None) or None
    supply_code = buyer_state_code or seller_state_code
    intra_state = not (buyer_state_code and seller_state_code) or (
        buyer_state_code == seller_state_code
    )

    lines: list[dict[str, Any]] = []
    totals = {key: Decimal("0.00") for key in ("taxable", "cgst", "sgst", "igst", "total")}
    for number, item in enumerate(items, start=1):
        cgst, sgst, igst = split_tax(item.line_gst, intra_state)
        lines.append(
            {
                "n": number,
                "description": (
                    f"{item.product_name} {item.unit}" if item.unit else item.product_name
                ),
                "hsn": item.hsn_code or None,
                "quantity": item.quantity,
                "rate": _money(item.unit_price),
                "taxable": _money(item.line_subtotal),
                "gst_rate": str(item.gst_rate),
                "cgst": _money(cgst),
                "sgst": _money(sgst),
                "igst": _money(igst),
                "amount": _money(item.line_total),
            }
        )
        totals["taxable"] += item.line_subtotal
        totals["cgst"] += cgst
        totals["sgst"] += sgst
        totals["igst"] += igst
        totals["total"] += item.line_total

    start_year, financial_year = numbering.financial_year(issued_at)
    seq = numbering.next_number(db, "invoice", issued_at)
    prefix = (settings.invoice_prefix if settings else None) or DEFAULT_PREFIX
    invoice_no = format_invoice_no(prefix, start_year, seq)
    tax_type = "cgst_sgst" if intra_state else "igst"

    snapshot = {
        "version": SNAPSHOT_VERSION,
        "invoice_no": invoice_no,
        "issued_at": issued_at.astimezone(UTC).isoformat(),
        "order_no": order.order_no,
        "seller": {
            "legal_name": (settings.legal_name if settings else None) or None,
            "gstin": (settings.gstin if settings else None) or None,
            "address": (settings.address if settings else None) or None,
            "state_code": seller_state_code,
            "state_name": _state_name(seller_state_code),
        },
        "seller_complete": not seller_details_missing(settings),
        "buyer": {
            "business_name": (profile.business_name if profile else None) or None,
            "address": order.delivery_address,
            "gstin": (profile.gstin if profile else None) or None,
            "state_code": buyer_state_code,
            "state_name": _state_name(buyer_state_code),
        },
        "place_of_supply": {"state_code": supply_code, "state_name": _state_name(supply_code)},
        "tax_type": tax_type,
        "lines": lines,
        "totals": {key: _money(value) for key, value in totals.items()},
        "payment": {"method": order.payment_method, "label": _payment_label(order, provider)},
    }

    invoice = Invoice(
        invoice_no=invoice_no,
        order_id=order.id,
        financial_year=financial_year,
        seq=seq,
        tax_type=tax_type,
        taxable_value=totals["taxable"],
        cgst=totals["cgst"],
        sgst=totals["sgst"],
        igst=totals["igst"],
        total=totals["total"],
        snapshot=snapshot,
        issued_at=issued_at,
    )
    db.add(invoice)
    db.flush()  # the invoice id, for the audit row
    audit.record(
        db,
        actor_id,
        "invoice.issue",
        "invoice",
        str(invoice.id),
        {"invoice_no": invoice_no, "order_no": order.order_no},
    )
    return invoice


# ---- the PDF: seller completion, file name, cache (INV-02, INV-04, D-10, D-11, D-13) -------------


class InvoiceNotPrintable(Exception):  # noqa: N818 - the name is part of the contract
    """The invoice number is reserved but Settings still lack the seller details (D-13)."""


def invoice_file_name(invoice_no: str) -> str:
    """``INV/26-27/0001`` -> ``INV-26-27-0001.pdf`` (letters, digits, dot, dash, underscore)."""
    return re.sub(r"[^A-Za-z0-9._-]+", "-", invoice_no).strip("-") + ".pdf"


def _decimal(value: Any) -> Decimal:
    return Decimal(str(value or "0"))


def complete_seller_if_ready(db: Session, invoice: Invoice, actor_id: UUID | None) -> bool:
    """Fill the seller block from today's Settings, ONCE, while the snapshot is incomplete.

    The invoice row is locked first, so two downloads at the same moment fill it once. The tax
    split is worked out again from the now-known seller state (an inter-state buyer turns the
    CGST + SGST that was assumed into IGST) and the invoice's own columns follow. Once complete the
    snapshot never changes again (D-10). Never commits: returns True when it changed the invoice.
    """
    if (invoice.snapshot or {}).get("seller_complete"):
        return False
    row = db.scalars(select(BusinessSettings).limit(1)).first()
    if row is None or seller_details_missing(row):
        return False
    locked = db.execute(
        select(Invoice)
        .where(Invoice.id == invoice.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()
    snapshot = locked.snapshot or {}
    if snapshot.get("seller_complete"):
        return False

    seller_code = (row.state_code or "").strip()
    buyer_code = ((snapshot.get("buyer") or {}).get("state_code")) or None
    supply_code = buyer_code or seller_code
    intra_state = not buyer_code or buyer_code == seller_code

    zero = Decimal("0.00")
    totals = {"cgst": zero, "sgst": zero, "igst": zero}
    lines = []
    for line in snapshot.get("lines", []):
        line_gst = (
            _decimal(line.get("cgst")) + _decimal(line.get("sgst")) + _decimal(line.get("igst"))
        )
        cgst, sgst, igst = split_tax(line_gst, intra_state)
        lines.append({**line, "cgst": _money(cgst), "sgst": _money(sgst), "igst": _money(igst)})
        totals["cgst"] += cgst
        totals["sgst"] += sgst
        totals["igst"] += igst

    tax_type = "cgst_sgst" if intra_state else "igst"
    updated = {
        **snapshot,
        "seller": {
            "legal_name": (row.legal_name or "").strip(),
            "gstin": (row.gstin or "").strip(),
            "address": (row.address or "").strip(),
            "state_code": seller_code,
            "state_name": _state_name(seller_code),
        },
        "seller_complete": True,
        "place_of_supply": {"state_code": supply_code, "state_name": _state_name(supply_code)},
        "tax_type": tax_type,
        "lines": lines,
        "totals": {
            **(snapshot.get("totals") or {}),
            "cgst": _money(totals["cgst"]),
            "sgst": _money(totals["sgst"]),
            "igst": _money(totals["igst"]),
        },
    }
    locked.snapshot = updated  # a new object, so the JSONB change is noticed
    locked.tax_type = tax_type
    locked.cgst = totals["cgst"]
    locked.sgst = totals["sgst"]
    locked.igst = totals["igst"]
    audit.record(
        db,
        actor_id,
        "invoice.seller_filled",
        "invoice",
        str(locked.id),
        {"invoice_no": locked.invoice_no, "tax_type": tax_type},
    )
    return True


def _resolve_cached(root: Path, relative: str | None) -> Path | None:
    """The cached PDF for a stored relative path, or None when it escapes the root or is absent."""
    if not relative:
        return None
    base = root.resolve()
    try:
        target = (base / relative).resolve()
    except (OSError, ValueError):
        return None
    if not target.is_relative_to(base) or not target.is_file():
        return None
    return target


def _store_pdf(root: Path, financial_year: str, invoice_id: UUID, pdf: bytes) -> str:
    """Write the PDF atomically under the root and return its RELATIVE POSIX path."""
    relative = f"{financial_year}/{invoice_id}.pdf"
    base = root.resolve()
    target = (base / relative).resolve()
    if not target.is_relative_to(base):  # the folder name is ours, but never trust a join
        raise OSError("invoice path escapes the invoice folder")
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(f".{secrets.token_hex(8)}.tmp")
    try:
        temporary.write_bytes(pdf)
        os.replace(temporary, target)  # same folder, so the swap is atomic
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise
    return relative


def invoice_pdf_bytes(
    db: Session, settings: Settings, invoice: Invoice, actor_id: UUID | None
) -> bytes:
    """The invoice PDF: the cached file when there is one, else rendered once and cached.

    Raises ``InvoiceNotPrintable`` while the seller details are missing in the snapshot and in
    Settings. The render reads the frozen snapshot only (D-11).
    """
    if complete_seller_if_ready(db, invoice, actor_id):
        db.commit()
    if not (invoice.snapshot or {}).get("seller_complete"):
        raise InvoiceNotPrintable("seller details missing")

    cached = _resolve_cached(settings.INVOICE_ROOT, invoice.pdf_path)
    if cached is not None:
        try:
            return cached.read_bytes()
        except OSError:
            logger.warning("Could not read a cached invoice PDF; rendering it again")

    pdf = invoice_pdf.render_invoice_pdf(invoice.snapshot)
    try:
        invoice.pdf_path = _store_pdf(
            settings.INVOICE_ROOT, invoice.financial_year, invoice.id, pdf
        )
        db.commit()
    except OSError:
        db.rollback()
        logger.warning("Could not cache an invoice PDF; it is rendered again on the next download")
    return pdf
