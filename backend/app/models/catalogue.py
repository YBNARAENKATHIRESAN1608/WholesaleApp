"""Catalogue: categories, products, product images and per-member prices."""

from __future__ import annotations

import uuid
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, uuid_pk


class Category(TimestampMixin, Base):
    __tablename__ = "categories"
    __table_args__ = (Index("ix_categories_parent_id", "parent_id"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("categories.id", ondelete="RESTRICT")
    )
    slug: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    icon: Mapped[str | None] = mapped_column(Text)
    image_path: Mapped[str | None] = mapped_column(Text)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))


class Product(TimestampMixin, Base):
    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint("moq > 0", name="ck_products_moq_positive"),
        CheckConstraint("qty_step > 0", name="ck_products_qty_step_positive"),
        CheckConstraint("price >= 0", name="ck_products_price_non_negative"),
        CheckConstraint("mrp >= 0", name="ck_products_mrp_non_negative"),
        CheckConstraint("gst_rate BETWEEN 0 AND 28", name="ck_products_gst_rate_range"),
        CheckConstraint("stock_qty >= 0", name="ck_products_stock_non_negative"),
        Index("ix_products_category_id", "category_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    category_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("categories.id", ondelete="RESTRICT"), nullable=False
    )
    sku: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    unit: Mapped[str | None] = mapped_column(Text)  # pack size such as "250 g"
    pack_size: Mapped[str | None] = mapped_column(Text)  # such as "Carton of 12"
    hsn_code: Mapped[str | None] = mapped_column(String(8))
    icon: Mapped[str | None] = mapped_column(Text)
    moq: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    qty_step: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    price: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)  # ex-GST
    mrp: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    gst_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    stock_qty: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))


class ProductImage(TimestampMixin, Base):
    __tablename__ = "product_images"
    __table_args__ = (Index("ix_product_images_product_id", "product_id"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    product_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    full_path: Mapped[str] = mapped_column(Text, nullable=False)
    thumb_path: Mapped[str] = mapped_column(Text, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))


class MemberPrice(TimestampMixin, Base):
    __tablename__ = "member_prices"
    __table_args__ = (
        CheckConstraint("price >= 0", name="ck_member_prices_price_non_negative"),
        UniqueConstraint("member_id", "product_id", name="uq_member_prices_member_product"),
        Index("ix_member_prices_product_id", "product_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    member_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False
    )
    product_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    price: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
