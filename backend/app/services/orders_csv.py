"""Orders CSV export (ORD-05, D-15): the orders the admin list shows, as a spreadsheet file.

Same filters as the list (one statement builder). Every free-text cell goes through
``csvsafe.safe`` so retailer-typed text can never run as a formula in the owner's spreadsheet.
Timestamps are India time; money is plain text such as ``4914.00``. The last three columns
(payment method, payment state label, invoice number) come from the same rule as the list.
"""

from __future__ import annotations

import csv
import io
from datetime import datetime

from sqlalchemy.orm import Session

from app.services.csvsafe import safe
from app.services.orders import IST, OrderFilters, admin_orders_statement
from app.services.payments import payment_state

COLUMNS = (
    "order_no",
    "placed_at",
    "status",
    "payment_method",
    "payment_status",
    "business_name",
    "username",
    "item_count",
    "subtotal",
    "gst_total",
    "total",
    "delivery_address",
    "notes",
    "Payment method",
    "Payment",
    "Invoice number",
)

PAYMENT_LABELS = {
    "pending": "Payment pending",
    "paid": "Paid",
    "failed": "Payment failed",
    "refunded": "Refunded",
    "credit_unpaid": "Credit - unpaid",
    "none": "None",
}


def export_file_name(now: datetime) -> str:
    """``orders-YYYYMMDD-HHMM.csv`` in India time, so downloads on the same day differ."""
    return f"orders-{now.astimezone(IST).strftime('%Y%m%d-%H%M')}.csv"


def export_orders_csv(db: Session, filters: OrderFilters) -> bytes:
    """Every order matching ``filters`` in the list's sort order, UTF-8 with a BOM for Excel."""
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(COLUMNS)
    for order, username, business_name, item_count, invoice_no, paid_exists, *_ in db.execute(
        admin_orders_statement(filters)
    ):
        writer.writerow(
            [
                safe(order.order_no),
                order.placed_at.astimezone(IST).strftime("%Y-%m-%d %H:%M"),
                order.status,
                order.payment_method,
                order.payment_status,
                safe(business_name or ""),
                safe(username),
                item_count,
                str(order.subtotal),
                str(order.gst_total),
                str(order.total),
                safe(order.delivery_address or ""),
                safe(order.notes or ""),
                order.payment_method,
                PAYMENT_LABELS[payment_state(order, bool(paid_exists))],
                safe(invoice_no or ""),
            ]
        )
    return buffer.getvalue().encode("utf-8-sig")
