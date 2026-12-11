"""Carts, orders, payments, invoices and the stock ledger."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, uuid_pk


class Cart(TimestampMixin, Base):
    __tablename__ = "carts"

    id: Mapped[uuid.UUID] = uuid_pk()
    member_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("profiles.id", ondelete="CASCADE"), unique=True, nullable=False
    )


class CartItem(TimestampMixin, Base):
    __tablename__ = "cart_items"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_cart_items_quantity_positive"),
        UniqueConstraint("cart_id", "product_id", name="uq_cart_items_cart_product"),
        Index("ix_cart_items_product_id", "product_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    cart_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("carts.id", ondelete="CASCADE"), nullable=False
    )
    product_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)


class Order(TimestampMixin, Base):
    __tablename__ = "orders"
    __table_args__ = (
        CheckConstraint(
            "status IN ('placed', 'confirmed', 'packed', 'dispatched', 'delivered', 'cancelled')",
            name="ck_orders_status",
        ),
        CheckConstraint("payment_method IN ('online', 'credit')", name="ck_orders_payment_method"),
        CheckConstraint(
            "payment_status IN ('pending', 'paid', 'failed', 'refunded')",
            name="ck_orders_payment_status",
        ),
        CheckConstraint("subtotal >= 0", name="ck_orders_subtotal_non_negative"),
        CheckConstraint("gst_total >= 0", name="ck_orders_gst_total_non_negative"),
        CheckConstraint("total >= 0", name="ck_orders_total_non_negative"),
        CheckConstraint(
            "idempotency_key IS NULL OR length(idempotency_key) BETWEEN 8 AND 64",
            name="ck_orders_idempotency_key_length",
        ),
        CheckConstraint(
            "cancel_reason IS NULL OR cancel_reason IN ('member', 'admin', 'expired')",
            name="ck_orders_cancel_reason",
        ),
        Index("ix_orders_member_created", "member_id", "created_at"),
        Index("ix_orders_status", "status"),
        Index("ix_orders_placed_at", "placed_at"),
        # One order per (member, key): a retried "place order" finds the first one (D-21).
        Index(
            "uq_orders_member_idempotency_key",
            "member_id",
            "idempotency_key",
            unique=True,
            postgresql_where=text("idempotency_key IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    order_no: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    member_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("profiles.id", ondelete="RESTRICT"), nullable=False
    )
    status: Mapped[str] = mapped_column(Text, nullable=False, server_default="placed")
    payment_method: Mapped[str] = mapped_column(Text, nullable=False, server_default="online")
    payment_status: Mapped[str] = mapped_column(Text, nullable=False, server_default="pending")
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    gst_total: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    total: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    delivery_address: Mapped[str] = mapped_column(Text, nullable=False)
    buyer_state_code: Mapped[str | None] = mapped_column(String(2))
    notes: Mapped[str | None] = mapped_column(Text)
    placed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    packed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    dispatched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    idempotency_key: Mapped[str | None] = mapped_column(Text)
    # Why the order was cancelled: member, admin or expired (an unpaid online order timed out).
    cancel_reason: Mapped[str | None] = mapped_column(Text)


class OrderItem(TimestampMixin, Base):
    """One order line. Product details are copied (snapshot) so later edits never change it."""

    __tablename__ = "order_items"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_order_items_quantity_positive"),
        Index("ix_order_items_order_id", "order_id"),
        Index("ix_order_items_product_id", "product_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    order_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("orders.id", ondelete="CASCADE"), nullable=False
    )
    product_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    sku: Mapped[str] = mapped_column(Text, nullable=False)
    product_name: Mapped[str] = mapped_column(Text, nullable=False)
    unit: Mapped[str | None] = mapped_column(Text)
    hsn_code: Mapped[str | None] = mapped_column(String(8))
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    gst_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    line_subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    line_gst: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    line_total: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)


class Payment(TimestampMixin, Base):
    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint(
            "status IN ('created', 'pending', 'paid', 'failed', 'refunded')",
            name="ck_payments_status",
        ),
        CheckConstraint(
            "failure_reason IS NULL OR length(failure_reason) <= 300",
            name="ck_payments_failure_reason_length",
        ),
        CheckConstraint("attempts >= 0", name="ck_payments_attempts_non_negative"),
        CheckConstraint("note IS NULL OR length(note) <= 200", name="ck_payments_note_length"),
        Index("ix_payments_order_id", "order_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    order_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    provider: Mapped[str] = mapped_column(Text, nullable=False, server_default="razorpay")
    razorpay_order_id: Mapped[str | None] = mapped_column(Text, unique=True)
    # Unique: a duplicate webhook for the same payment cannot create a second row.
    razorpay_payment_id: Mapped[str | None] = mapped_column(Text, unique=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, server_default="INR")
    status: Mapped[str] = mapped_column(Text, nullable=False, server_default="created")
    raw_event: Mapped[dict | None] = mapped_column(JSONB)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    refunded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    failure_reason: Mapped[str | None] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    note: Mapped[str | None] = mapped_column(Text)


class Invoice(TimestampMixin, Base):
    __tablename__ = "invoices"
    __table_args__ = (
        CheckConstraint("seq > 0", name="ck_invoices_seq_positive"),
        CheckConstraint("tax_type IN ('cgst_sgst', 'igst')", name="ck_invoices_tax_type"),
        UniqueConstraint("financial_year", "seq", name="uq_invoices_financial_year_seq"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    invoice_no: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    order_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("orders.id", ondelete="RESTRICT"), unique=True, nullable=False
    )
    financial_year: Mapped[str] = mapped_column(String(7), nullable=False)  # e.g. 2026-27
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    tax_type: Mapped[str] = mapped_column(Text, nullable=False)
    taxable_value: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, server_default=text("0")
    )
    cgst: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False, server_default=text("0"))
    sgst: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False, server_default=text("0"))
    igst: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False, server_default=text("0"))
    total: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False, server_default=text("0"))
    pdf_path: Mapped[str | None] = mapped_column(Text)
    # Everything the PDF shows, frozen when the number is issued (see services/invoices.py).
    snapshot: Mapped[dict] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    issued_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class StockMovement(TimestampMixin, Base):
    """Append-only ledger of every stock change."""

    __tablename__ = "stock_movements"
    __table_args__ = (
        CheckConstraint("change <> 0", name="ck_stock_movements_change_non_zero"),
        CheckConstraint("stock_after >= 0", name="ck_stock_movements_stock_after_non_negative"),
        CheckConstraint(
            "reason IN ('seed', 'admin_set', 'order_placed', 'order_cancelled', "
            "'csv_import', 'adjustment', 'new_delivery', 'damaged', 'returned', "
            "'count_correction', 'other', 'order_expired')",
            name="ck_stock_movements_reason",
        ),
        Index("ix_stock_movements_product_created", "product_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    product_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    change: Mapped[int] = mapped_column(Integer, nullable=False)
    stock_after: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    order_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("orders.id", ondelete="SET NULL")
    )
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("profiles.id", ondelete="SET NULL")
    )
    note: Mapped[str | None] = mapped_column(Text)


class NumberCounter(TimestampMixin, Base):
    """The last number issued per (kind, financial year): order and invoice numbers (D-24)."""

    __tablename__ = "number_counters"
    __table_args__ = (
        CheckConstraint("kind IN ('order', 'invoice')", name="ck_number_counters_kind"),
        CheckConstraint("last_seq > 0", name="ck_number_counters_last_seq_positive"),
        UniqueConstraint("kind", "financial_year", name="uq_number_counters_kind_financial_year"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    financial_year: Mapped[str] = mapped_column(String(7), nullable=False)  # e.g. 2026-27
    last_seq: Mapped[int] = mapped_column(Integer, nullable=False)


class PaymentSession(TimestampMixin, Base):
    """A short-lived token that opens the in-app Razorpay checkout page for one order (D-02).

    Only the sha256 of the token is stored: the raw token is returned once and kept nowhere.
    """

    __tablename__ = "payment_sessions"
    __table_args__ = (
        CheckConstraint("length(token_hash) = 64", name="ck_payment_sessions_token_hash_length"),
        CheckConstraint("length(return_url) <= 300", name="ck_payment_sessions_return_url_length"),
        Index("ix_payment_sessions_order_id", "order_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    order_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    member_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False
    )
    token_hash: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    razorpay_order_id: Mapped[str] = mapped_column(Text, nullable=False)
    return_url: Mapped[str] = mapped_column(Text, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
