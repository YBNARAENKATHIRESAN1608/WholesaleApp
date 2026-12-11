"""The GST tax invoice PDF (UI-SPEC Surface D, D-11, D-12).

``render_invoice_pdf`` draws the document from the frozen invoice snapshot ONLY: it never reads the
database or Settings, and it runs ReportLab in invariant mode, so the same snapshot always gives the
same bytes. The embedded Noto Sans fonts carry the rupee sign; if a font file is missing the
renderer raises ``InvoiceFontMissing`` instead of falling back to a font that prints "Rs." or a box.
"""

from __future__ import annotations

import io
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    KeepTogether,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.services.amount_words import format_inr, rupees_in_words
from app.services.numbering import IST

FONT_DIR = Path(__file__).resolve().parents[1] / "assets" / "fonts"
REGULAR_FONT = "NotoSans"
BOLD_FONT = "NotoSans-Bold"
_FONT_FILES = {REGULAR_FONT: "NotoSans-Regular.ttf", BOLD_FONT: "NotoSans-Bold.ttf"}

MARGIN = 36
CONTENT_WIDTH = A4[0] - 2 * MARGIN  # about 523 pt
INK = colors.HexColor("#232a31")
MUTED = colors.HexColor("#5b6673")
HEADER_FILL = colors.HexColor("#f3f4f6")
HAIRLINE = colors.HexColor("#bfc5cc")

FOOTER_TEXT = "This is a computer-generated invoice and needs no signature."


class InvoiceFontMissing(RuntimeError):  # noqa: N818 - the name is part of the contract
    """A Noto Sans font file is missing: the invoice must not print without the rupee sign."""


def register_fonts() -> None:
    """Register ``NotoSans`` and ``NotoSans-Bold`` (idempotent). Raises ``InvoiceFontMissing``."""
    paths = {name: FONT_DIR / file for name, file in _FONT_FILES.items()}
    missing = [path.name for path in paths.values() if not path.is_file()]
    if missing:
        raise InvoiceFontMissing(f"Invoice font file missing in {FONT_DIR}: {', '.join(missing)}")
    registered = set(pdfmetrics.getRegisteredFontNames())
    for name, path in paths.items():
        if name not in registered:
            try:
                pdfmetrics.registerFont(TTFont(name, str(path)))
            except Exception as exc:  # a corrupt or unreadable file is as bad as a missing one
                raise InvoiceFontMissing(f"Invoice font file unreadable: {path.name}") from exc
    pdfmetrics.registerFontFamily(
        REGULAR_FONT,
        normal=REGULAR_FONT,
        bold=BOLD_FONT,
        italic=REGULAR_FONT,
        boldItalic=BOLD_FONT,
    )


def _style(name: str, size: float, *, bold: bool = False, muted: bool = False, **extra: Any):
    return ParagraphStyle(
        name,
        fontName=BOLD_FONT if bold else REGULAR_FONT,
        fontSize=size,
        leading=round(size * 1.3, 2),
        textColor=MUTED if muted else INK,
        **extra,
    )


class _Styles:
    def __init__(self) -> None:
        self.title = _style("title", 18, bold=True)
        self.meta = _style("meta", 10, alignment=TA_RIGHT)
        self.label = _style("label", 12, bold=True)
        self.body = _style("body", 10)
        self.body_bold = _style("body_bold", 10, bold=True)
        self.right = _style("right", 10, alignment=TA_RIGHT)
        self.cell = _style("cell", 8)
        self.cell_right = _style("cell_right", 8, alignment=TA_RIGHT)
        self.head = _style("head", 8, bold=True)
        self.head_right = _style("head_right", 8, bold=True, alignment=TA_RIGHT)
        self.total_label = _style("total_label", 12, bold=True)
        self.total_value = _style("total_value", 12, bold=True, alignment=TA_RIGHT)


def _text(value: object) -> str:
    """User text made safe for ReportLab's mini-markup; line breaks kept."""
    return escape("" if value is None else str(value).strip()).replace("\n", "<br/>")


def _money(value: object) -> str:
    return format_inr(Decimal(str(value or "0")))


def _rate(value: object) -> str:
    rate = Decimal(str(value or "0")).normalize()
    return f"{rate:f}%"


def _india_date(iso: str) -> str:
    moment = datetime.fromisoformat(iso).astimezone(IST)
    return f"{moment.day} {moment:%b %Y}"


def _state_line(block: dict[str, Any]) -> str | None:
    code = block.get("state_code")
    if not code:
        return None
    name = block.get("state_name")
    return f"State: {name} ({code})" if name else f"State: {code}"


def _party(styles: _Styles, heading: str, block: dict[str, Any], name_key: str, gstin: str):
    cell: list[Any] = [Paragraph(heading, styles.label)]
    cell.append(Paragraph(_text(block.get(name_key)), styles.body_bold))
    if block.get("address"):
        cell.append(Paragraph(_text(block["address"]), styles.body))
    cell.append(Paragraph(_text(gstin), styles.body))
    state = _state_line(block)
    if state:
        cell.append(Paragraph(_text(state), styles.body))
    return cell


def _items_table(styles: _Styles, snapshot: dict[str, Any], igst: bool) -> Table:
    head = ["#", "Description", "HSN", "Qty", "Rate", "Taxable value", "GST %"]
    head += ["IGST"] if igst else ["CGST", "SGST"]
    head += ["Amount"]
    numeric = {0, 3, 4, 5, 6} | set(range(7, len(head)))
    rows: list[list[Paragraph]] = [
        [
            Paragraph(label, styles.head_right if i in numeric else styles.head)
            for i, label in enumerate(head)
        ]
    ]
    for line in snapshot.get("lines", []):
        values = [
            str(line.get("n", "")),
            _text(line.get("description")),
            _text(line.get("hsn") or "-"),
            str(line.get("quantity", "")),
            _money(line.get("rate")),
            _money(line.get("taxable")),
            _rate(line.get("gst_rate")),
        ]
        values += (
            [_money(line.get("igst"))]
            if igst
            else [_money(line.get("cgst")), _money(line.get("sgst"))]
        )
        values += [_money(line.get("amount"))]
        rows.append(
            [
                Paragraph(v, styles.cell_right if i in numeric else styles.cell)
                for i, v in enumerate(values)
            ]
        )

    fixed = [16, 36, 26, 56, 64, 32, 60, 64] if igst else [16, 36, 26, 54, 60, 30, 52, 52, 60]
    widths = [fixed[0], CONTENT_WIDTH - sum(fixed)] + fixed[1:]
    table = Table(rows, colWidths=widths, repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), HEADER_FILL),
                ("LINEABOVE", (0, 0), (-1, 0), 0.5, HAIRLINE),
                ("LINEBELOW", (0, 0), (-1, -1), 0.5, HAIRLINE),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    return table


def _totals_table(styles: _Styles, snapshot: dict[str, Any], igst: bool) -> Table:
    totals = snapshot.get("totals", {})
    rows = [
        [
            Paragraph("Taxable value", styles.body),
            Paragraph(_money(totals.get("taxable")), styles.right),
        ]
    ]
    if igst:
        rows.append(
            [Paragraph("IGST", styles.body), Paragraph(_money(totals.get("igst")), styles.right)]
        )
    else:
        rows.append(
            [Paragraph("CGST", styles.body), Paragraph(_money(totals.get("cgst")), styles.right)]
        )
        rows.append(
            [Paragraph("SGST", styles.body), Paragraph(_money(totals.get("sgst")), styles.right)]
        )
    rows.append(
        [
            Paragraph("Total", styles.total_label),
            Paragraph(_money(totals.get("total")), styles.total_value),
        ]
    )
    table = Table(rows, colWidths=[110, 110], hAlign="RIGHT")
    table.setStyle(
        TableStyle(
            [
                ("LINEABOVE", (0, len(rows) - 1), (-1, len(rows) - 1), 1, INK),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                ("TOPPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
            ]
        )
    )
    return table


class _NumberedCanvas(canvas.Canvas):
    """Two passes: the page states are kept until the last page, so every footer knows the total."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._page_states: list[dict[str, Any]] = []

    def showPage(self) -> None:  # noqa: N802 - ReportLab's name
        self._page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self) -> None:
        total = len(self._page_states)
        for state in self._page_states:
            self.__dict__.update(state)
            self._draw_footer(total)
            super().showPage()
        super().save()

    def _draw_footer(self, total: int) -> None:
        self.setFont(REGULAR_FONT, 8)
        self.setFillColor(MUTED)
        self.drawString(MARGIN, 22, FOOTER_TEXT)
        self.drawRightString(A4[0] - MARGIN, 22, f"Page {self._pageNumber} of {total}")


def render_invoice_pdf(snapshot: dict[str, Any]) -> bytes:
    """The invoice PDF for a snapshot (schema version 1). Same snapshot, same bytes."""
    register_fonts()
    styles = _Styles()
    igst = snapshot.get("tax_type") == "igst"
    seller = snapshot.get("seller", {})
    buyer = snapshot.get("buyer", {})
    supply = snapshot.get("place_of_supply", {})

    meta = [
        Paragraph(f"Invoice no. <b>{_text(snapshot.get('invoice_no'))}</b>", styles.meta),
        Paragraph(f"Invoice date <b>{_text(_india_date(snapshot['issued_at']))}</b>", styles.meta),
        Paragraph(f"Order no. <b>{_text(snapshot.get('order_no'))}</b>", styles.meta),
    ]
    title_row = Table(
        [[Paragraph("TAX INVOICE", styles.title), meta]],
        colWidths=[CONTENT_WIDTH * 0.5, CONTENT_WIDTH * 0.5],
    )
    title_row.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ]
        )
    )

    parties = Table(
        [
            [
                _party(
                    styles, "Sold by", seller, "legal_name", f"GSTIN: {seller.get('gstin') or ''}"
                ),
                _party(
                    styles,
                    "Bill to",
                    buyer,
                    "business_name",
                    f"GSTIN: {buyer.get('gstin') or 'Not registered'}",
                ),
            ]
        ],
        colWidths=[CONTENT_WIDTH / 2, CONTENT_WIDTH / 2],
    )
    parties.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LINEAFTER", (0, 0), (0, 0), 1, HAIRLINE),
                ("LEFTPADDING", (0, 0), (0, 0), 0),
                ("RIGHTPADDING", (0, 0), (0, 0), 10),
                ("LEFTPADDING", (1, 0), (1, 0), 10),
                ("RIGHTPADDING", (1, 0), (1, 0), 0),
            ]
        )
    )

    story: list[Any] = [title_row, Spacer(1, 10), parties, Spacer(1, 8)]
    supply_line = _state_line(supply)
    if supply_line:
        story.append(
            Paragraph(_text("Place of supply: " + supply_line.removeprefix("State: ")), styles.body)
        )
    story += [Spacer(1, 10), _items_table(styles, snapshot, igst), Spacer(1, 10)]

    total = Decimal(str(snapshot.get("totals", {}).get("total") or "0"))
    payment = snapshot.get("payment", {})
    closing: list[Any] = [
        _totals_table(styles, snapshot, igst),
        Spacer(1, 8),
        Paragraph(f"Amount in words: {_text(rupees_in_words(total))}", styles.body),
        Spacer(1, 6),
        Paragraph(f"Payment: {_text(payment.get('label'))}", styles.body),
        Spacer(1, 14),
        Paragraph(f"For {_text(seller.get('legal_name'))}", styles.right),
        Spacer(1, 36),
    ]
    story.append(KeepTogether(closing))

    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=MARGIN,
        rightMargin=MARGIN,
        topMargin=MARGIN,
        bottomMargin=MARGIN,
        title=str(snapshot.get("invoice_no") or "Tax invoice"),
        author=str(seller.get("legal_name") or ""),
        invariant=True,
    )
    doc.build(story, canvasmaker=_NumberedCanvas)
    return buffer.getvalue()
