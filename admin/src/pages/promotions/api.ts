import type { QueryClient } from "@tanstack/react-query";
import { ApiError, apiFetch, apiJson } from "../../lib/api";
import type { Page } from "../members/api";

/*
 * Banners, the product of the day and featured products (Plan 04-06 backend, D-15, D-17).
 * Dates are whole days in India time, sent and read as "YYYY-MM-DD". They are never turned into
 * `Date` objects here, so no time zone can move a day.
 */

export type PromotionStatus = "live" | "scheduled" | "ended" | "off";
/** A featured entry is also "product_hidden" when its product is inactive, so the app hides it. */
export type FeaturedStatus = PromotionStatus | "product_hidden";
export type LinkType = "none" | "product" | "category";
export type FeaturedKind = "product_of_day" | "featured";

/** One row of GET /admin/promotions/banners. */
export interface BannerAdminOut {
  id: string;
  title: string;
  subtitle: string | null;
  /** "/media/banners/{id}/full", or null while the banner has no picture. */
  image_url: string | null;
  thumb_url: string | null;
  link_type: LinkType;
  link_id: string | null;
  /** The server's own wording: "Product: Premium Tea 250 g" or "Category: Tea / Green tea". */
  link_label: string | null;
  starts_on: string | null;
  ends_on: string | null;
  sort_order: number;
  is_active: boolean;
  status: PromotionStatus;
  updated_at: string;
}

/** One row of GET /admin/promotions/featured (used by the Featured tab, plan 04-15). */
export interface FeaturedAdminOut {
  id: string;
  product_id: string;
  product_name: string;
  product_sku: string;
  thumb_url: string | null;
  product_active: boolean;
  kind: FeaturedKind;
  discount_label: string | null;
  starts_on: string | null;
  ends_on: string | null;
  sort_order: number;
  is_active: boolean;
  status: FeaturedStatus;
  updated_at: string;
}

export type PromotionSort = "sort_order" | "-sort_order" | "starts_at" | "-starts_at";
export const PROMOTION_SORTS: readonly PromotionSort[] = ["sort_order", "-sort_order", "starts_at", "-starts_at"];
export const DEFAULT_PROMOTION_SORT: PromotionSort = "sort_order";

export interface PromotionListParams {
  sort?: PromotionSort;
  page?: number;
  page_size?: number;
}

/** What the form sends to add a banner. A field that is null is cleared. */
export interface BannerFields {
  title: string;
  subtitle: string | null;
  link_type: LinkType;
  link_id: string | null;
  starts_on: string | null;
  ends_on: string | null;
  sort_order: number;
  is_active: boolean;
}

/** Editing sends the fields and the version the form loaded (T-04-106). Every field is optional. */
export interface BannerPatchBody extends Partial<BannerFields> {
  expected_updated_at?: string;
}

export interface FeaturedFields {
  product_id: string;
  kind: FeaturedKind;
  discount_label: string | null;
  starts_on: string | null;
  ends_on: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface FeaturedPatchBody extends Partial<FeaturedFields> {
  expected_updated_at?: string;
}

/** Query keys: every promotion query starts with "promotions" so one call can refresh them all. */
export const promotionKeys = {
  all: ["promotions"] as const,
  banners: ["promotions", "banners"] as const,
  bannerList: (params: PromotionListParams) => ["promotions", "banners", params] as const,
  banner: (id: string) => ["promotions", "banner", id] as const,
  featured: ["promotions", "featured"] as const,
  featuredList: (params: PromotionListParams) => ["promotions", "featured", params] as const,
  featuredOne: (id: string) => ["promotions", "featured-one", id] as const,
  /** The product picker's server search. */
  productSearch: (q: string) => ["promotions", "product-search", q] as const,
};

function listQuery(params: PromotionListParams): string {
  const search = new URLSearchParams();
  if (params.sort) search.set("sort", params.sort);
  if (params.page) search.set("page", String(params.page));
  if (params.page_size) search.set("page_size", String(params.page_size));
  const query = search.toString();
  return query ? `?${query}` : "";
}

function send(method: "POST" | "PATCH", body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

const bannerPath = (id: string) => `/admin/promotions/banners/${encodeURIComponent(id)}`;
const featuredPath = (id: string) => `/admin/promotions/featured/${encodeURIComponent(id)}`;

// ---------- Banners ----------

export function listBanners(params: PromotionListParams): Promise<Page<BannerAdminOut>> {
  return apiJson<Page<BannerAdminOut>>(`/admin/promotions/banners${listQuery(params)}`);
}

export function getBanner(id: string): Promise<BannerAdminOut> {
  return apiJson<BannerAdminOut>(bannerPath(id));
}

export function createBanner(body: BannerFields): Promise<BannerAdminOut> {
  return apiJson<BannerAdminOut>("/admin/promotions/banners", send("POST", body));
}

export function updateBanner(id: string, body: BannerPatchBody): Promise<BannerAdminOut> {
  return apiJson<BannerAdminOut>(bannerPath(id), send("PATCH", body));
}

/** The raw file is the request body and the file's own type is the Content-Type (the server checks it again). */
export async function uploadBannerImage(id: string, file: File): Promise<BannerAdminOut> {
  const res = await apiFetch(`${bannerPath(id)}/image`, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  });
  return (await res.json()) as BannerAdminOut;
}

export async function deleteBanner(id: string): Promise<void> {
  await apiFetch(bannerPath(id), { method: "DELETE" });
}

// ---------- Featured products ----------

export function listFeatured(params: PromotionListParams): Promise<Page<FeaturedAdminOut>> {
  return apiJson<Page<FeaturedAdminOut>>(`/admin/promotions/featured${listQuery(params)}`);
}

export function createFeatured(body: FeaturedFields): Promise<FeaturedAdminOut> {
  return apiJson<FeaturedAdminOut>("/admin/promotions/featured", send("POST", body));
}

export function updateFeatured(id: string, body: FeaturedPatchBody): Promise<FeaturedAdminOut> {
  return apiJson<FeaturedAdminOut>(featuredPath(id), send("PATCH", body));
}

export async function deleteFeatured(id: string): Promise<void> {
  await apiFetch(featuredPath(id), { method: "DELETE" });
}

/** After a change: every banner and featured list (and the open banner) is read again. */
export function invalidatePromotions(client: QueryClient): Promise<unknown> {
  return client.invalidateQueries({ queryKey: promotionKeys.all });
}

/** Show a saved banner in every cached list at once, so a switch does not wait for a refetch. */
export function putBannerInLists(client: QueryClient, saved: BannerAdminOut): void {
  client.setQueriesData<Page<BannerAdminOut>>({ queryKey: promotionKeys.banners }, (old) =>
    old ? { ...old, items: old.items.map((row) => (row.id === saved.id ? saved : row)) } : old,
  );
}

/** Show a saved featured entry in every cached list at once, so a switch does not wait for a refetch. */
export function putFeaturedInLists(client: QueryClient, saved: FeaturedAdminOut): void {
  client.setQueriesData<Page<FeaturedAdminOut>>({ queryKey: promotionKeys.featured }, (old) =>
    old ? { ...old, items: old.items.map((row) => (row.id === saved.id ? saved : row)) } : old,
  );
}

/**
 * The 409 `overlap` answer to a second product of the day in the same dates. The server names the
 * other product in `product_name`; null when the error is anything else.
 */
export function overlapProductName(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.code !== "overlap") return null;
  const body = error.body as { product_name?: unknown; extra?: { product_name?: unknown } } | null | undefined;
  const name = body?.product_name ?? body?.extra?.product_name;
  return typeof name === "string" && name.trim() !== "" ? name : "another product";
}

/** The Callout text for an overlap refusal (UI-SPEC copywriting). */
export function overlapMessage(product: string): string {
  return `Another product of the day is already set for these dates (${product}). Change the dates or switch that one off.`;
}

// ---------- Dates ----------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-09" becomes { day: 9, month: "Dec", year: 2026 }, or null when it is not a date. */
function dayParts(iso: string | null): { day: number; month: string; year: number } | null {
  const match = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  if (!match) return null;
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return null;
  return { day: Number(match[3]), month, year: Number(match[1]) };
}

/**
 * The Dates column: "9 Dec – 20 Dec 2026", "From 9 Dec 2026", "Until 20 Dec 2026" or "Always".
 * A range that crosses a year shows both years.
 */
export function formatDateRange(startsOn: string | null, endsOn: string | null): string {
  const start = dayParts(startsOn);
  const end = dayParts(endsOn);
  if (start && end) {
    const from = start.year === end.year ? `${start.day} ${start.month}` : `${start.day} ${start.month} ${start.year}`;
    return `${from} – ${end.day} ${end.month} ${end.year}`;
  }
  if (start) return `From ${start.day} ${start.month} ${start.year}`;
  if (end) return `Until ${end.day} ${end.month} ${end.year}`;
  return "Always";
}
