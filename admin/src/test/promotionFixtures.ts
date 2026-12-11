import type { ProductAdminOut } from "../pages/products/api";
import type { BannerAdminOut, FeaturedAdminOut } from "../pages/promotions/api";

/** One banner as GET /admin/promotions/banners sends it. Override only what a test is about. */
export function banner(overrides: Partial<BannerAdminOut> & Pick<BannerAdminOut, "id" | "title">): BannerAdminOut {
  return {
    subtitle: null,
    image_url: `/media/banners/${overrides.id}/full`,
    thumb_url: `/media/banners/${overrides.id}/thumb`,
    link_type: "none",
    link_id: null,
    link_label: null,
    starts_on: null,
    ends_on: null,
    sort_order: 0,
    is_active: true,
    status: "live",
    updated_at: "2026-12-09T10:00:00Z",
    ...overrides,
  };
}

/** One featured entry as GET /admin/promotions/featured sends it. Override only what a test is about. */
export function featured(
  overrides: Partial<FeaturedAdminOut> & Pick<FeaturedAdminOut, "id" | "product_name">,
): FeaturedAdminOut {
  return {
    product_id: `p-${overrides.id}`,
    product_sku: "SKU-1",
    thumb_url: null,
    product_active: true,
    kind: "featured",
    discount_label: null,
    starts_on: null,
    ends_on: null,
    sort_order: 0,
    is_active: true,
    status: "live",
    updated_at: "2026-12-09T10:00:00Z",
    ...overrides,
  };
}

/** One product as the picker's search (GET /admin/products) sends it. */
export function productRow(id: string, name: string, sku: string): ProductAdminOut {
  return {
    id,
    sku,
    name,
    category_id: "c-tea",
    category_name: "Tea",
    parent_category_name: null,
    unit: "pack",
    pack_size: null,
    icon: null,
    price: "100.00",
    mrp: null,
    gst_rate: "5.00",
    moq: 1,
    qty_step: 1,
    stock_qty: 10,
    stock_status: "in_stock",
    is_active: true,
    thumb_url: null,
    updated_at: "2026-12-09T10:00:00Z",
  };
}

/** The paged list answer. */
export const bannerPage = <T = BannerAdminOut>(items: T[], extra: { page?: number; total?: number } = {}) => ({
  items,
  page: extra.page ?? 1,
  page_size: 25,
  total: extra.total ?? items.length,
});
