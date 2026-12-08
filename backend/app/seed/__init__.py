"""Idempotent demo seed: categories, products, stock ledger, settings and the two accounts.

``seed`` only ever inserts. Existing rows are never overwritten and no password is ever changed.
It flushes but never commits: the caller owns the transaction.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import BusinessSettings, Category, Product, Profile, StockMovement
from app.seed.data import ADMIN_USER, BUSINESS_DEFAULTS, CATEGORIES, DEMO_MEMBER, PRODUCTS
from app.services.auth_admin import AuthAdmin, member_email


@dataclass
class SeedReport:
    categories: int = 0
    products: int = 0
    stock_movements: int = 0
    business_settings: int = 0
    created_users: list[str] = field(default_factory=list)
    linked_users: list[str] = field(default_factory=list)

    def counts(self) -> dict[str, int]:
        return {
            "categories": self.categories,
            "products": self.products,
            "stock_movements": self.stock_movements,
            "business_settings": self.business_settings,
            "accounts_created": len(self.created_users),
            "accounts_linked": len(self.linked_users),
        }


def _add_profile(session: Session, **fields) -> Profile:
    profile = Profile(**fields)
    session.add(profile)
    session.flush()
    return profile


def _seed_categories(session: Session, report: SeedReport) -> dict[str, Category]:
    by_slug = {c.slug: c for c in session.scalars(select(Category))}

    def ensure(slug: str, **fields) -> Category:
        if slug not in by_slug:
            category = Category(slug=slug, **fields)
            session.add(category)
            session.flush()
            by_slug[slug] = category
            report.categories += 1
        return by_slug[slug]

    for parent_data in CATEGORIES:
        parent = ensure(
            parent_data["slug"],
            name=parent_data["name"],
            icon=parent_data["icon"],
            sort_order=parent_data["sort_order"],
        )
        for order, (slug, name) in enumerate(parent_data["children"], start=1):
            ensure(slug, name=name, parent_id=parent.id, sort_order=order)
    return by_slug


def _seed_products(session: Session, categories: dict[str, Category], report: SeedReport) -> None:
    existing = set(session.scalars(select(Product.sku)))
    for data in PRODUCTS:
        if data["sku"] in existing:
            continue
        fields = {k: v for k, v in data.items() if k != "category_slug"}
        product = Product(category_id=categories[data["category_slug"]].id, **fields)
        session.add(product)
        session.flush()
        report.products += 1
        if product.stock_qty:
            session.add(
                StockMovement(
                    product_id=product.id,
                    change=product.stock_qty,
                    stock_after=product.stock_qty,
                    reason="seed",
                )
            )
            report.stock_movements += 1
    session.flush()


def _seed_settings(session: Session, report: SeedReport) -> None:
    if session.scalar(select(BusinessSettings.id)) is None:
        session.add(BusinessSettings(**BUSINESS_DEFAULTS))
        session.flush()
        report.business_settings += 1


def _seed_users(
    session: Session,
    auth_admin: AuthAdmin,
    password_for: Callable[[str], str],
    report: SeedReport,
) -> None:
    for data in (DEMO_MEMBER, ADMIN_USER):
        username = data["username"]
        if session.scalar(select(Profile.id).where(Profile.username == username)) is not None:
            continue
        email = member_email(username)
        user_id = auth_admin.find_user_id(email)
        if user_id is None:
            # The password is produced (and, in the CLI, written to disk) immediately before the
            # account exists, so a crash can never leave an account with an unknown password.
            user_id = auth_admin.create_user(email, password_for(username))
            report.created_users.append(username)
        else:
            report.linked_users.append(username)
        _add_profile(session, id=user_id, **data)


def seed(
    session: Session, auth_admin: AuthAdmin, *, password_for: Callable[[str], str]
) -> SeedReport:
    report = SeedReport()
    categories = _seed_categories(session, report)
    _seed_products(session, categories, report)
    _seed_settings(session, report)
    _seed_users(session, auth_admin, password_for, report)
    return report
