"""Home screen API: the one call the app's Home tab makes (Research Pattern 12).

The response has its final field names already. Phase 3 filled only ``categories``; Phase 4 fills
the banners, the product of the day and the featured list, so the app never changes shape. Only
live items appear: switched on, inside their India-day dates, and (for products) visible to members.
A discount label is display text; every price shown is the product's own price (D-16).
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.core.db import get_db
from app.models import Product
from app.routers import catalogue as catalogue_routes
from app.routers.catalogue import CategoryNode, ProductCard
from app.services import promotions
from app.services.catalogue import StockStatus
from app.services.profiles import Principal

router = APIRouter(tags=["home"])


class BannerOut(BaseModel):
    id: UUID
    title: str
    subtitle: str | None
    image_url: str | None
    link_type: str | None
    link_id: UUID | None
    # The linked product's name and unit, or the category's name, so the app can say "Opens {name}".
    link_name: str | None


class FeaturedCard(ProductCard):
    # Display text such as "10% OFF". The card's price is the product's own price, always.
    discount_label: str | None


class HomeOut(BaseModel):
    banners: list[BannerOut]
    product_of_the_day: FeaturedCard | None
    featured: list[FeaturedCard]
    categories: list[CategoryNode]


def _featured_card(
    product: Product, thumb_url: str | None, status: StockStatus, label: str | None
) -> FeaturedCard:
    return FeaturedCard(
        **catalogue_routes._card_fields(product, thumb_url, status), discount_label=label
    )


def _banner_out(item: promotions.LiveBanner) -> BannerOut:
    row = item.row
    image_url, _thumb_url = promotions.banner_image_urls(row)
    link_type, link_id = promotions.link_target(row)
    return BannerOut(
        id=row.id,
        title=row.title,
        subtitle=row.subtitle,
        image_url=image_url,
        link_type=link_type,
        link_id=link_id,
        link_name=item.link_name,
    )


@router.get("/home", response_model=HomeOut)
def read_home(
    principal: Principal = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HomeOut:
    at = promotions.now()
    product_of_the_day, featured = promotions.home_featured(db, at, _featured_card)
    return HomeOut(
        banners=[_banner_out(item) for item in promotions.live_banners(db, at)],
        product_of_the_day=product_of_the_day,
        featured=featured,
        # Built by the very function behind GET /categories, so the two can never differ.
        categories=catalogue_routes.list_categories(principal=principal, db=db),
    )
