// Catalogue reads for the member app: Home, categories, product list and product detail.
// Every call goes through apiJson (Bearer token, one refresh and retry). Money stays a string.
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { apiJson } from "../lib/api";

export type StockStatus = "in_stock" | "low_stock" | "out_of_stock";

export interface CategoryChild {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  sort_order: number;
}

export interface CategoryNode extends CategoryChild {
  children: CategoryChild[];
}

export interface ProductCardData {
  id: string;
  sku: string;
  name: string;
  /** The size, for example "250 g". */
  unit: string | null;
  /** The pack, for example "Carton of 12". */
  pack_size: string | null;
  icon: string | null;
  thumb_url: string | null;
  price: string;
  mrp: string | null;
  gst_rate: string;
  moq: number;
  qty_step: number;
  stock_status: StockStatus;
  /** Home only: the owner's discount label such as "10% OFF". Never used to compute a price. */
  discount_label?: string | null;
}

export interface ProductImageUrls {
  thumb_url: string;
  full_url: string;
}

export interface ProductDetailData extends ProductCardData {
  description: string | null;
  hsn_code: string | null;
  category_id: string;
  category_name: string;
  images: ProductImageUrls[];
}

export interface BannerData {
  id: string;
  title: string;
  subtitle: string | null;
  image_url: string | null;
  /** "none", "product", "category" or null: only the last two open something. */
  link_type: string | null;
  link_id: string | null;
  /** The name of the product or category the banner opens, for the spoken label. */
  link_name?: string | null;
}

/** A featured card or the product of the day: the card plus the owner's discount label (display text only). */
export type FeaturedCardData = ProductCardData & { discount_label: string | null };

export interface HomeData {
  banners: BannerData[];
  product_of_the_day: FeaturedCardData | null;
  featured: FeaturedCardData[];
  categories: CategoryNode[];
}

export interface ProductPage {
  items: ProductCardData[];
  page: number;
  page_size: number;
  total: number;
}

export const PAGE_SIZE = 20;
export const HOME_PRODUCT_COUNT = 8;

/** The display name: "Premium Tea 250 g" (name and size). */
export function displayName(product: Pick<ProductCardData, "name" | "unit">): string {
  return product.unit ? `${product.name} ${product.unit}` : product.name;
}

export function useHome() {
  return useQuery({
    queryKey: ["home"],
    queryFn: async () => {
      const data = await apiJson<Partial<HomeData>>("/home");
      // A missing key is treated as empty (UI-SPEC "API Dependencies the UI Assumes").
      return {
        banners: data.banners ?? [],
        product_of_the_day: data.product_of_the_day ?? null,
        featured: data.featured ?? [],
        categories: data.categories ?? [],
      } satisfies HomeData;
    },
  });
}

export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: () => apiJson<CategoryNode[]>("/categories"),
  });
}

/** The first 8 products by name for the Home grid. */
export function useHomeProducts() {
  return useQuery({
    queryKey: ["products", "home"],
    queryFn: () => apiJson<ProductPage>(`/products?page_size=${HOME_PRODUCT_COUNT}`),
  });
}

export interface ProductFilter {
  categoryId?: string;
  q?: string;
}

export function productsPath(filter: ProductFilter, page: number): string {
  const params: string[] = [];
  if (filter.categoryId) params.push(`category_id=${encodeURIComponent(filter.categoryId)}`);
  const q = filter.q?.trim();
  if (q) params.push(`q=${encodeURIComponent(q)}`);
  params.push(`page=${page}`, `page_size=${PAGE_SIZE}`);
  return `/products?${params.join("&")}`;
}

/** Products 20 at a time. The next page exists while page * page_size < total. */
export function useProducts(filter: ProductFilter) {
  const categoryId = filter.categoryId || undefined;
  const q = filter.q?.trim() || undefined;
  return useInfiniteQuery({
    queryKey: ["products", { categoryId, q }],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => apiJson<ProductPage>(productsPath({ categoryId, q }, pageParam)),
    getNextPageParam: (last) => (last.page * last.page_size < last.total ? last.page + 1 : undefined),
    // Old rows stay on screen (at 60% opacity) while a new search loads.
    placeholderData: keepPreviousData,
  });
}

export function useProduct(id: string | undefined) {
  return useQuery({
    queryKey: ["product", id],
    queryFn: () => apiJson<ProductDetailData>(`/products/${encodeURIComponent(id ?? "")}`),
    enabled: Boolean(id),
  });
}
