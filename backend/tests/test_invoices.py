"""The invoice PDF routes: download, ownership, caching and the missing-details path.

Reference order: 24 Premium Tea at 100.00 + 24 Basmati Rice at 95.00, both 5% GST: taxable 4680.00,
GST 234.00 (CGST 117.00 + SGST 117.00), total 4914.00. The gateway is ``FakeRazorpay``; the PDF is
read back with pypdf. Invoice files go to a temporary INVOICE_ROOT.
"""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import re
from decimal import Decimal

import pytest
from pypdf import PdfReader
from sqlalchemy import func, select

from app.models import AuditLog, BusinessSettings, Invoice, Payment
from app.services import invoice_pdf, numbering
from app.services.catalogue import now_utc
from app.services.invoices import format_invoice_no, invoice_file_name
from tests.conftest import TEST_WEBHOOK_SECRET

pytestmark = pytest.mark.db

RETURN_URL = "wholesale://payment-result"
TOTAL = Decimal("4914.00")
ADMIN_MESSAGE = "Add your business details in Settings to print invoices."
MEMBER_MESSAGE = "The invoice is not ready yet. Please call the shop."


# ---- helpers ------------------------------------------------------------------------------------


def invoice_no_of(seq: int = 1) -> str:
    start_year, _ = numbering.financial_year(now_utc())
    return format_invoice_no("INV", start_year, seq)


def order_no_of(order) -> str:
    return order.order_no


def pdf_text(data: bytes) -> str:
    return "\n".join(page.extract_text() for page in PdfReader(io.BytesIO(data)).pages)


def squashed(text: str) -> str:
    return re.sub(r"\s+", "", text)


def post_captured(client, razorpay_order_id: str, amount_paise: int) -> None:
    entity = {
        "id": "pay_TEST0001",
        "order_id": razorpay_order_id,
        "amount": amount_paise,
        "currency": "INR",
        "status": "captured",
    }
    body = json.dumps(
        {"event": "payment.captured", "payload": {"payment": {"entity": entity}}}
    ).encode()
    signature = hmac.new(TEST_WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()
    response = client.post(
        "/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": signature}
    )
    assert response.status_code == 200


def pay(client, db_session, headers, member, order) -> None:
    """Open a payment session and deliver the signed captured webhook: the order is paid."""
    started = client.post(
        f"/orders/{order.id}/payment-session",
        json={"return_url": RETURN_URL},
        headers=headers(member),
    )
    assert started.status_code == 201
    razorpay_order_id = db_session.scalar(
        select(Payment.razorpay_order_id).where(Payment.order_id == order.id)
    )
    post_captured(client, razorpay_order_id, int(order.total * 100))


def audit_count(db_session, action: str) -> int:
    return db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == action)
    )


def complete_settings(row: BusinessSettings, state_code: str = "33", state: str = "Tamil Nadu"):
    row.legal_name = "Test Wholesale Pvt Ltd"
    row.gstin = "33AAAAA0000A1Z5"
    row.address = "9 Market Road, Chennai"
    row.state = state
    row.state_code = state_code


# ---- fixtures -----------------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def invoice_root(db_app, tmp_path):
    root = (tmp_path / "invoices").resolve()
    db_app.state.settings.INVOICE_ROOT = root
    return root


@pytest.fixture
def settings_row(db_session):
    row = BusinessSettings()
    complete_settings(row)
    db_session.add(row)
    db_session.flush()
    return row


@pytest.fixture
def admin(make_profile):
    return make_profile(role="admin", username="owner")


@pytest.fixture
def tea(make_product):
    return make_product(name="Premium Tea", unit="250 g", price=Decimal("100.00"), hsn_code="0902")


@pytest.fixture
def rice(make_product):
    return make_product(name="Basmati Rice", unit="5 kg", price=Decimal("95.00"), hsn_code="1006")


@pytest.fixture
def reference_order(make_member, make_order, tea, rice):
    member = make_member()
    order = make_order(member, [(tea, 24), (rice, 24)])
    assert order.total == TOTAL
    return member, order


# ---- the tracer ---------------------------------------------------------------------------------


def test_the_member_downloads_the_reference_orders_gst_invoice(
    db_client, db_session, member_headers, settings_row, reference_order
):
    member, order = reference_order
    pay(db_client, db_session, member_headers, member, order)

    response = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content.startswith(b"%PDF")

    text = pdf_text(response.content)
    flat = squashed(text)
    for expected in (
        "TAX INVOICE",
        invoice_no_of(),
        order_no_of(order),
        "0902",
        "1006",
        "₹4,680.00",
        "CGST",
        "SGST",
        "₹117.00",
        "₹4,914.00",
        "Rupees Four Thousand Nine Hundred Fourteen Only",
        "Test Wholesale Pvt Ltd",
        "GSTIN: 33AAAAA0000A1Z5",
        "Test Traders",
        "Place of supply: Tamil Nadu (33)",
        "Paid online (Razorpay)",
        "This is a computer-generated invoice and needs no signature.",
        "Page 1 of 1",
    ):
        assert squashed(expected) in flat, expected
    assert "IGST" not in text
    assert "Rs." not in text
    assert "pay_TEST0001" not in text  # no Razorpay id on the invoice

    invoice = db_session.scalars(select(Invoice)).one()
    assert response.headers["content-disposition"] == (
        f'attachment; filename="{invoice.invoice_no.replace("/", "-")}.pdf"'
    )


# ---- access -------------------------------------------------------------------------------------


def test_another_member_gets_404_and_the_admin_gets_the_same_pdf(
    db_client, db_session, make_member, member_headers, admin, settings_row, reference_order
):
    member, order = reference_order
    pay(db_client, db_session, member_headers, member, order)
    stranger = make_member(username="stranger")

    own = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))
    other = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(stranger))
    owner = db_client.get(f"/admin/orders/{order.id}/invoice", headers=member_headers(admin))

    assert own.status_code == 200
    assert other.status_code == 404
    assert other.json()["code"] == "not_found"
    assert owner.status_code == 200
    assert owner.content == own.content
    assert owner.headers["content-type"] == "application/pdf"
    assert owner.headers["cache-control"] == "no-store"


def test_a_member_token_is_refused_on_the_admin_route(
    db_client, db_session, member_headers, settings_row, reference_order
):
    member, order = reference_order
    pay(db_client, db_session, member_headers, member, order)

    response = db_client.get(f"/admin/orders/{order.id}/invoice", headers=member_headers(member))

    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"


def test_an_order_without_an_invoice_is_404_for_the_member_and_the_admin(
    db_client, member_headers, admin, settings_row, reference_order
):
    member, order = reference_order

    own = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))
    owner = db_client.get(f"/admin/orders/{order.id}/invoice", headers=member_headers(admin))

    assert (own.status_code, own.json()["code"]) == (404, "not_found")
    assert (owner.status_code, owner.json()["code"]) == (404, "not_found")


def test_an_unknown_order_is_404_and_no_login_is_401(
    db_client, member_headers, admin, settings_row, reference_order
):
    member, order = reference_order
    unknown = "00000000-0000-4000-8000-000000000000"

    assert (
        db_client.get(f"/orders/{unknown}/invoice", headers=member_headers(member)).status_code
        == 404
    )
    assert (
        db_client.get(f"/admin/orders/{unknown}/invoice", headers=member_headers(admin)).status_code
        == 404
    )
    assert db_client.get(f"/orders/{order.id}/invoice").status_code == 401
    assert db_client.get(f"/admin/orders/{order.id}/invoice").status_code == 401


# ---- the missing-details path (D-13, D-10) -------------------------------------------------------


def test_missing_business_details_reserve_the_number_but_refuse_the_pdf_until_completed(
    db_client, db_session, member_headers, admin, settings_row, reference_order
):
    member, order = reference_order
    settings_row.gstin = None
    db_session.flush()
    pay(db_client, db_session, member_headers, member, order)

    invoice = db_session.scalars(select(Invoice)).one()
    assert invoice.invoice_no == invoice_no_of()  # the number is reserved at payment
    assert invoice.snapshot["seller_complete"] is False

    member_response = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))
    admin_response = db_client.get(
        f"/admin/orders/{order.id}/invoice", headers=member_headers(admin)
    )
    assert member_response.status_code == 409
    assert member_response.json() == {"detail": MEMBER_MESSAGE, "code": "business_details_missing"}
    assert admin_response.status_code == 409
    assert admin_response.json() == {"detail": ADMIN_MESSAGE, "code": "business_details_missing"}
    assert audit_count(db_session, "invoice.seller_filled") == 0

    settings_row.gstin = "33AAAAA0000A1Z5"
    db_session.flush()
    first = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))
    second = db_client.get(f"/admin/orders/{order.id}/invoice", headers=member_headers(admin))

    assert first.status_code == 200
    assert second.content == first.content
    assert squashed("GSTIN: 33AAAAA0000A1Z5") in squashed(pdf_text(first.content))
    db_session.refresh(invoice)
    assert invoice.snapshot["seller_complete"] is True
    assert invoice.snapshot["seller"]["gstin"] == "33AAAAA0000A1Z5"
    assert audit_count(db_session, "invoice.seller_filled") == 1  # once, after two downloads

    # From then on the snapshot never changes, whatever Settings say.
    settings_row.legal_name = "Renamed Traders"
    settings_row.gstin = "29BBBBB1111B1Z5"
    db_session.flush()
    again = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))
    assert again.content == first.content
    db_session.refresh(invoice)
    assert invoice.snapshot["seller"]["legal_name"] == "Test Wholesale Pvt Ltd"
    assert audit_count(db_session, "invoice.seller_filled") == 1


def test_a_seller_state_set_later_turns_an_inter_state_sale_into_igst(
    db_client, db_session, make_member, make_order, tea, member_headers, settings_row
):
    member = make_member()
    order = make_order(member, [(tea, 24)], buyer_state_code="33")
    settings_row.state_code = None
    settings_row.state = None
    db_session.flush()
    pay(db_client, db_session, member_headers, member, order)

    invoice = db_session.scalars(select(Invoice)).one()
    assert invoice.tax_type == "cgst_sgst"  # no seller state yet: the usual in-state sale assumed
    assert invoice.cgst == Decimal("60.00")

    settings_row.state_code = "29"
    settings_row.state = "Karnataka"
    db_session.flush()
    response = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))

    assert response.status_code == 200
    text = pdf_text(response.content)
    assert "IGST" in text
    assert "CGST" not in text
    assert "₹120.00" in text
    db_session.refresh(invoice)
    assert invoice.tax_type == "igst"
    assert (invoice.cgst, invoice.sgst, invoice.igst) == (
        Decimal("0.00"),
        Decimal("0.00"),
        Decimal("120.00"),
    )
    assert invoice.snapshot["place_of_supply"]["state_code"] == "33"
    assert invoice.total == Decimal("2520.00")


def test_an_inter_state_buyer_paying_with_complete_settings_gets_igst(
    db_client, db_session, make_member, make_order, tea, rice, member_headers, settings_row
):
    member = make_member(state="Karnataka", state_code="29")
    order = make_order(member, [(tea, 24), (rice, 24)])
    pay(db_client, db_session, member_headers, member, order)

    response = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))

    text = pdf_text(response.content)
    assert "IGST" in text
    assert "₹234.00" in text
    assert "CGST" not in text
    assert "SGST" not in text
    assert "Place of supply: Karnataka (29)" in text


# ---- the cache (D-11, T-04-41, T-04-42) ---------------------------------------------------------


def test_the_first_download_is_cached_outside_the_media_folder_and_read_back(
    db_client,
    db_app,
    db_session,
    member_headers,
    settings_row,
    reference_order,
    invoice_root,
    monkeypatch,
):
    member, order = reference_order
    pay(db_client, db_session, member_headers, member, order)
    calls = []
    real = invoice_pdf.render_invoice_pdf
    monkeypatch.setattr(
        invoice_pdf, "render_invoice_pdf", lambda snap: calls.append(1) or real(snap)
    )

    first = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))
    second = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))

    assert first.status_code == second.status_code == 200
    assert second.content == first.content
    assert len(calls) == 1  # the second download read the file
    invoice = db_session.scalars(select(Invoice)).one()
    _, year = numbering.financial_year(now_utc())
    assert invoice.pdf_path == f"{year}/{invoice.id}.pdf"
    assert (invoice_root / year / f"{invoice.id}.pdf").read_bytes() == first.content
    media_root = db_app.state.settings.MEDIA_ROOT.resolve()
    assert media_root not in invoice_root.parents
    assert list(invoice_root.rglob("*.tmp")) == []


def test_a_stored_path_that_escapes_the_invoice_folder_is_never_read(
    db_client, db_session, member_headers, settings_row, reference_order, invoice_root, tmp_path
):
    member, order = reference_order
    pay(db_client, db_session, member_headers, member, order)
    secret = tmp_path / "escape.pdf"
    secret.write_bytes(b"%PDF-not-an-invoice")
    invoice = db_session.scalars(select(Invoice)).one()
    invoice.pdf_path = "../escape.pdf"
    db_session.flush()

    response = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))

    assert response.status_code == 200
    assert response.content != b"%PDF-not-an-invoice"
    assert "TAX INVOICE" in pdf_text(response.content)
    db_session.refresh(invoice)
    assert invoice.pdf_path == f"{invoice.financial_year}/{invoice.id}.pdf"
    assert secret.read_bytes() == b"%PDF-not-an-invoice"


def test_a_deleted_cache_file_is_rendered_again(
    db_client, db_session, member_headers, settings_row, reference_order, invoice_root
):
    member, order = reference_order
    pay(db_client, db_session, member_headers, member, order)
    first = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))
    invoice = db_session.scalars(select(Invoice)).one()
    (invoice_root / invoice.pdf_path).unlink()
    second = db_client.get(f"/orders/{order.id}/invoice", headers=member_headers(member))

    assert second.status_code == 200
    assert second.content == first.content


def test_the_invoice_file_name_is_safe():
    assert invoice_file_name("INV/26-27/0001") == "INV-26-27-0001.pdf"
    assert invoice_file_name("A B/../x") == "A-B-..-x.pdf"
