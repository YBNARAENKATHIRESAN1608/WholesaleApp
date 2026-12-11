import type { BannerAdminOut } from "../pages/promotions/api";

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

/** The paged list answer. */
export const bannerPage = (items: BannerAdminOut[], extra: { page?: number; total?: number } = {}) => ({
  items,
  page: extra.page ?? 1,
  page_size: 25,
  total: extra.total ?? items.length,
});
