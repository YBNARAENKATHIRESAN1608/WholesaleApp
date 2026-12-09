import type { QueryClient } from "@tanstack/react-query";
import { apiJson } from "../../lib/api";
import type { Page } from "../members/api";

/*
 * Money and GST rate are JSON strings ("95.00", "5.00"). The browser never turns them into
 * floats: they are shown with formatMoney / formatGst and sent back as the strings typed (D-16).
 */

export type StockStatus = "in_stock" | "low_stock" | "out_of_stock";

/** One row of GET /admin/products (Plan 02-03). */
export interface ProductAdminOut {
  id: string;
  sku: string;
  name: string;
  category_id: string;
  category_name: string;
  parent_category_name: string | null;
  unit: string | null;
  pack_size: string | null;
  icon: string | null;
  price: string;
  mrp: string | null;
  gst_rate: string;
  moq: number;
  qty_step: number;
  stock_qty: number;
  stock_status: StockStatus;
  is_active: boolean;
  /** "/media/{image_id}/thumb", or null when the product has no photo. */
  thumb_url: string | null;
  updated_at: string;
}

export interface ProductImageOut {
  id: string;
  thumb_url: string;
  full_url: string;
  sort_order: number;
}

export interface ProductDetailAdminOut extends ProductAdminOut {
  description: string | null;
  hsn_code: string | null;
  images: ProductImageOut[];
}

export type ProductSort =
  | "name"
  | "-name"
  | "sku"
  | "-sku"
  | "price"
  | "-price"
  | "stock_qty"
  | "-stock_qty"
  | "updated_at"
  | "-updated_at";

export type StockFilter = "low" | "out";

export interface ProductListParams {
  q?: string;
  category_id?: string;
  is_active?: boolean;
  stock?: StockFilter;
  sort?: ProductSort;
  page?: number;
  page_size?: number;
}

/** Filter values come from the address bar; the server validates them again. */
export function listProducts(params: ProductListParams): Promise<Page<ProductAdminOut>> {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.category_id) search.set("category_id", params.category_id);
  if (params.is_active !== undefined) search.set("is_active", String(params.is_active));
  if (params.stock) search.set("stock", params.stock);
  if (params.sort) search.set("sort", params.sort);
  if (params.page) search.set("page", String(params.page));
  if (params.page_size) search.set("page_size", String(params.page_size));
  const query = search.toString();
  return apiJson<Page<ProductAdminOut>>(`/admin/products${query ? `?${query}` : ""}`);
}

/** Query keys: the list key carries its params so each filter, sort and page is cached on its own. */
export const productKeys = {
  all: ["products"] as const,
  list: (params: ProductListParams) => ["products", params] as const,
  detail: (id: string) => ["product", id] as const,
};

const MEDIA_URL = /^\/media\/([0-9a-fA-F-]{8,64})\/(?:thumb|full)$/;

/** The image id inside "/media/{id}/thumb", or null when there is no photo (or the address is odd). */
export function imageIdFromUrl(url: string | null): string | null {
  if (url === null) return null;
  return MEDIA_URL.exec(url)?.[1] ?? null;
}

// ---------- Reads and writes of one product (Plan 02-12) ----------

/** The fields an admin edits. Money and GST are two-decimal strings; optional text is null when blank. */
export interface ProductFields {
  sku: string;
  name: string;
  category_id: string;
  description: string | null;
  unit: string;
  pack_size: string | null;
  hsn_code: string | null;
  icon: string | null;
  moq: number;
  qty_step: number;
  price: string;
  mrp: string | null;
  gst_rate: string;
  is_active: boolean;
}

/** Creating a product also sets its opening stock. */
export interface ProductCreateBody extends ProductFields {
  stock_qty: number;
}

/**
 * Editing never carries `stock_qty` (the server refuses it): every later stock change is an
 * adjustment with a record. `expected_updated_at` is the version the screen loaded (T-02-43).
 */
export interface ProductUpdateBody extends ProductFields {
  expected_updated_at: string;
}

function send(method: "POST" | "PATCH", body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function getProduct(id: string): Promise<ProductDetailAdminOut> {
  return apiJson<ProductDetailAdminOut>(`/admin/products/${encodeURIComponent(id)}`);
}

export function createProduct(body: ProductCreateBody): Promise<ProductDetailAdminOut> {
  return apiJson<ProductDetailAdminOut>("/admin/products", send("POST", body));
}

export function updateProduct(id: string, body: ProductUpdateBody): Promise<ProductDetailAdminOut> {
  return apiJson<ProductDetailAdminOut>(`/admin/products/${encodeURIComponent(id)}`, send("PATCH", body));
}

/** After a change, refresh every cached list and the changed product itself. */
export function invalidateProducts(client: QueryClient, id?: string): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: productKeys.all }),
    id ? client.invalidateQueries({ queryKey: productKeys.detail(id) }) : Promise.resolve(),
  ]);
}
