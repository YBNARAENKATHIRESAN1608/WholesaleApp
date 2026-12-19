"""Promotions, featured products, push tokens, the audit log and business settings."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, uuid_pk


class Promotion(TimestampMixin, Base):
    __tablename__ = "promotions"
    __table_args__ = (
        CheckConstraint(
            "link_type IN ('none', 'product', 'category')", name="ck_promotions_link_type"
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    title: Mapped[str] = mapped_column(Text, nullable=False)
    subtitle: Mapped[str | None] = mapped_column(Text)
    image_path: Mapped[str | None] = mapped_column(Text)
    link_type: Mapped[str] = mapped_column(Text, nullable=False, server_default="none")
    link_product_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("products.id", ondelete="SET NULL")
    )
    link_category_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("categories.id", ondelete="SET NULL")
    )
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))


class FeaturedProduct(TimestampMixin, Base):
    __tablename__ = "featured_products"
    __table_args__ = (
        CheckConstraint("kind IN ('product_of_day', 'featured')", name="ck_featured_products_kind"),
        Index("ix_featured_products_product_id", "product_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    product_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    discount_label: Mapped[str | None] = mapped_column(Text)
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))


class DeviceToken(TimestampMixin, Base):
    __tablename__ = "device_tokens"
    __table_args__ = (
        CheckConstraint("platform IN ('android', 'ios')", name="ck_device_tokens_platform"),
        Index("ix_device_tokens_member_id", "member_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    member_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False
    )
    expo_push_token: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    platform: Mapped[str] = mapped_column(Text, nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class MemberNotification(TimestampMixin, Base):
    """One short inbox row for a member-facing order, payment or account event (NTF-01)."""

    __tablename__ = "member_notifications"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('order_status', 'payment', 'account')", name="ck_member_notifications_kind"
        ),
        CheckConstraint(
            "length(title) BETWEEN 1 AND 120", name="ck_member_notifications_title_length"
        ),
        CheckConstraint("length(body) <= 300", name="ck_member_notifications_body_length"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    member_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    order_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("orders.id", ondelete="SET NULL")
    )
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


Index(
    "ix_member_notifications_member_id_created_at",
    MemberNotification.member_id,
    MemberNotification.created_at.desc(),
)


class AuditLog(TimestampMixin, Base):
    __tablename__ = "audit_log"
    __table_args__ = (
        Index("ix_audit_log_created_at", "created_at"),
        Index("ix_audit_log_entity", "entity_type", "entity_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("profiles.id", ondelete="SET NULL")
    )
    action: Mapped[str] = mapped_column(Text, nullable=False)
    entity_type: Mapped[str] = mapped_column(Text, nullable=False)
    entity_id: Mapped[str | None] = mapped_column(Text)
    details: Mapped[dict] = mapped_column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))


class BusinessSettings(TimestampMixin, Base):
    """A single row. The four flags marked below hold defaults still awaiting confirmation."""

    __tablename__ = "business_settings"
    __table_args__ = (
        CheckConstraint("singleton IS TRUE", name="ck_business_settings_singleton"),
        CheckConstraint(
            "stock_reserve_at IN ('placement', 'confirmation')",
            name="ck_business_settings_stock_reserve_at",
        ),
        CheckConstraint(
            "low_stock_threshold BETWEEN 0 AND 100000",
            name="ck_business_settings_low_stock_threshold_range",
        ),
        CheckConstraint(
            "payment_timeout_minutes BETWEEN 10 AND 1440",
            name="ck_business_settings_payment_timeout_minutes_range",
        ),
        CheckConstraint(
            "invoice_prefix ~ '^[A-Z0-9]{1,5}$'", name="ck_business_settings_invoice_prefix"
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    singleton: Mapped[bool] = mapped_column(
        Boolean, unique=True, nullable=False, server_default=text("true")
    )
    legal_name: Mapped[str | None] = mapped_column(Text)
    gstin: Mapped[str | None] = mapped_column(Text)
    address: Mapped[str | None] = mapped_column(Text)
    state: Mapped[str | None] = mapped_column(Text)
    state_code: Mapped[str | None] = mapped_column(String(2))
    invoice_prefix: Mapped[str] = mapped_column(Text, nullable=False, server_default="INV")
    alert_email: Mapped[str | None] = mapped_column(Text)
    prices_include_gst: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    credit_enabled_by_default: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    stock_reserve_at: Mapped[str] = mapped_column(
        Text, nullable=False, server_default="placement"
    )
    delivery_charge: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, server_default=text("0")
    )
    low_stock_threshold: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=text("10")
    )
    payment_timeout_minutes: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=text("10")
    )
