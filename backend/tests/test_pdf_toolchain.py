"""The invoice PDF toolchain: ReportLab + the committed Noto Sans fonts print the rupee sign.

No database. Proves (UI-SPEC Surface D) that the committed fonts carry U+20B9, that a PDF made
with them contains the amount and the amount in words, that pypdf reads both back from the bytes,
and that rendering is deterministic (ReportLab invariant mode).
"""

from __future__ import annotations

import io
from pathlib import Path

import pytest
from pypdf import PdfReader
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

FONT_DIR = Path(__file__).resolve().parents[1] / "app" / "assets" / "fonts"
REGULAR = FONT_DIR / "NotoSans-Regular.ttf"
BOLD = FONT_DIR / "NotoSans-Bold.ttf"

AMOUNT = "₹4,914.00"
WORDS = "Rupees Four Thousand Nine Hundred Fourteen Only"


@pytest.fixture(scope="module")
def fonts() -> dict[str, TTFont]:
    regular = TTFont("NotoSans", str(REGULAR))
    bold = TTFont("NotoSans-Bold", str(BOLD))
    pdfmetrics.registerFont(regular)
    pdfmetrics.registerFont(bold)
    return {"NotoSans": regular, "NotoSans-Bold": bold}


def _render() -> bytes:
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=A4, invariant=1)
    pdf.setFont("NotoSans-Bold", 14)
    pdf.drawString(50, 780, AMOUNT)
    pdf.setFont("NotoSans", 11)
    pdf.drawString(50, 750, WORDS)
    pdf.showPage()
    pdf.save()
    return buffer.getvalue()


def test_the_font_files_are_committed_with_their_licence():
    assert REGULAR.is_file()
    assert BOLD.is_file()
    assert (FONT_DIR / "OFL.txt").is_file()


@pytest.mark.parametrize("name", ["NotoSans", "NotoSans-Bold"])
def test_the_font_maps_the_rupee_sign(fonts, name):
    assert 0x20B9 in fonts[name].face.charToGlyph


def test_a_one_page_pdf_prints_the_amount_and_the_words_and_pypdf_reads_them_back(fonts):
    data = _render()
    reader = PdfReader(io.BytesIO(data))
    assert len(reader.pages) == 1
    text = reader.pages[0].extract_text()
    assert AMOUNT in text
    assert WORDS in text


def test_rendering_twice_gives_identical_bytes(fonts):
    assert _render() == _render()
