import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AuthImage } from "../../components/AuthImage";
import { Badge } from "../../components/Badge";
import { CellText, DataTable, type Column } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { Pagination } from "../../components/Pagination";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { useSearchParams } from "react-router";
import { imageIdFromUrl } from "../products/api";
import {
  DEFAULT_PROMOTION_SORT,
  PROMOTION_SORTS,
  formatDateRange,
  invalidatePromotions,
  listFeatured,
  overlapMessage,
  overlapProductName,
  promotionKeys,
  putFeaturedInLists,
  updateFeatured,
  type FeaturedAdminOut,
  type PromotionListParams,
  type PromotionSort,
} from "./api";
import { PromotionStatusBadge } from "./PromotionStatusBadge";

const PAGE_SIZE = 25;
const TOGGLE_FAILED = "We could not change the featured product. Nothing was changed. Try again in a moment.";

/** List state lives in the address bar, so refresh, back and forward all work. */
function readParams(search: URLSearchParams): PromotionListParams {
  const page = Number.parseInt(search.get("page") ?? "", 10);
  const sort = search.get("sort");
  return {
    sort: PROMOTION_SORTS.includes(sort as PromotionSort) ? (sort as PromotionSort) : DEFAULT_PROMOTION_SORT,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    page_size: PAGE_SIZE,
  };
}

/** The Featured products tab of the Promotions page (PRM-02, D-15, D-16, UI-SPEC B2). */
export function FeaturedTab({ onEdit }: { onEdit: (entry: FeaturedAdminOut) => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  // The value being saved for an entry. While it is set the switch shows it; a failure clears it,
  // which rolls the switch back to what the server last said.
  const [saving, setSaving] = useState<Record<string, boolean>>({});

  const query = useQuery({
    queryKey: promotionKeys.featuredList(params),
    queryFn: () => listFeatured(params),
    placeholderData: keepPreviousData,
  });

  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next);
  }

  const total = query.data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = params.page ?? 1;
  // A pasted address can point past the last page: go to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > lastPage) {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (lastPage === 1) next.delete("page");
          else next.set("page", String(lastPage));
          return next;
        },
        { replace: true },
      );
    }
  }, [query.data, query.isPlaceholderData, page, lastPage, setSearchParams]);

  async function toggle(entry: FeaturedAdminOut, next: boolean) {
    if (saving[entry.id] !== undefined) return;
    setSaving((current) => ({ ...current, [entry.id]: next }));
    try {
      const saved = await updateFeatured(entry.id, { is_active: next });
      putFeaturedInLists(queryClient, saved);
      void invalidatePromotions(queryClient);
      toast.success(next ? "Featured product shown." : "Featured product hidden.");
    } catch (error) {
      // Showing a second product of the day in the same dates is refused by name.
      const other = overlapProductName(error);
      toast.error(other ? overlapMessage(other) : TOGGLE_FAILED);
    } finally {
      setSaving((current) => {
        const rest = { ...current };
        delete rest[entry.id];
        return rest;
      });
    }
  }

  const columns: Column<FeaturedAdminOut>[] = [
    {
      key: "product",
      header: "Product",
      sticky: true,
      render: (row) => (
        <span className="banner-cell">
          <AuthImage imageId={imageIdFromUrl(row.thumb_url)} size="thumb" alt="" px={48} />
          <span className="banner-cell-text">
            <button type="button" className="cell-link featured-name" title={row.product_name} onClick={() => onEdit(row)}>
              {row.product_name}
            </button>
            <span className="cell-text text-small text-muted" title={row.product_sku}>
              {row.product_sku}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: "kind",
      header: "Type",
      render: (row) =>
        row.kind === "product_of_day" ? (
          <Badge tone="accent" icon="star">
            Product of the day
          </Badge>
        ) : (
          <Badge tone="neutral" icon="star">
            Featured
          </Badge>
        ),
    },
    {
      key: "label",
      header: "Label",
      hideBelow: 768,
      render: (row) => <CellText>{row.discount_label ?? "None"}</CellText>,
    },
    {
      key: "starts_at",
      header: "Dates",
      sortable: true,
      hideBelow: 1024,
      render: (row) => formatDateRange(row.starts_on, row.ends_on),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <PromotionStatusBadge status={row.status} />,
    },
    {
      key: "show",
      header: "Show",
      render: (row) => (
        <span className="promo-switch">
          <Switch
            label={`Show ${row.product_name} on the home screen`}
            checked={saving[row.id] ?? row.is_active}
            disabled={saving[row.id] !== undefined}
            busy={saving[row.id] !== undefined}
            onChange={(next) => void toggle(row, next)}
          />
        </span>
      ),
    },
  ];

  return (
    <>
      <DataTable
        caption="Featured products"
        regionLabel="Featured products table"
        columns={columns}
        rows={query.data?.items ?? []}
        getRowKey={(row) => row.id}
        sort={params.sort ?? DEFAULT_PROMOTION_SORT}
        onSortChange={(sort) => update({ sort: sort === DEFAULT_PROMOTION_SORT ? null : sort, page: null })}
        things="featured products"
        error={query.isError}
        onRetry={() => void query.refetch()}
        emptyState={
          <EmptyState
            heading="Nothing featured yet"
            body="Pick a product of the day or featured products to show on the home screen."
          />
        }
        loading={query.isPending}
        fetching={query.isFetching && !query.isPending}
      />
      <Pagination
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        noun={{ one: "featured product", many: "featured products" }}
        onPageChange={(next) => update({ page: next === 1 ? null : String(next) })}
      />
      <p className="text-small text-muted featured-note">
        The label is only a tag. It does not change the price the retailer pays.
      </p>
    </>
  );
}
