"""Home screen API: the one call the app's Home tab makes (Research Pattern 12).

The response has its final field names already. Phase 3 fills only ``categories``; Phase 4 fills
the banners, the product of the day and the featured list, so the app never changes shape.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.core.db import get_db
from app.routers import catalogue as catalogue_routes
from app.routers.catalogue import CategoryNode, ProductCard
from app.services.profiles import Principal

router = APIRouter(tags=["home"])


class BannerOut(BaseModel):
    id: UUID
    title: str
    subtitle: str | None
    image_url: str | None
    link_type: str | None
    link_id: UUID | None


class HomeOut(BaseModel):
    banners: list[BannerOut]
    product_of_the_day: ProductCard | None
    featured: list[ProductCard]
    categories: list[CategoryNode]


@router.get("/home", response_model=HomeOut)
def read_home(
    principal: Principal = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HomeOut:
    return HomeOut(
        banners=[],
        product_of_the_day=None,
        featured=[],
        # Built by the very function behind GET /categories, so the two can never differ.
        categories=catalogue_routes.list_categories(principal=principal, db=db),
    )
