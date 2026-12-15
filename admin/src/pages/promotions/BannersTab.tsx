import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { CellText, DataTable, type Column } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { Pagination } from "../../components/Pagination";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { formatQty } from "../../lib/format";
import {
  DEFAULT_PROMOTION_SORT,
  PROMOTION_SORTS,
  formatDateRange,
  invalidatePromotions,
  listBanners,
  promotionKeys,
  putBannerInLists,
  updateBanner,
  type BannerAdminOut,
  type PromotionListParams,
  type PromotionSort,
} from "./api";
import { BannerThumb } from "./BannerImage";
import { PromotionStatusBadge } from "./PromotionStatusBadge";

const PAGE_SIZE = 25;
const TOGGLE_FAILED = "We could not change the banner. Nothing was changed. Try again in a moment.";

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

/** "Nothing", or the server's own wording of the link: "Product: Tea 250 g", "Category: Tea". */
function opensText(banner: BannerAdminOut): string {
  if (banner.link_type === "none") return "Nothing";
  if (banner.link_label) return banner.link_label;
  return banner.link_type === "product" ? "Product" : "Category";
}

/** The Banners tab of the Promotions page (PRM-01, D-15, UI-SPEC B2). */
export function BannersTab() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  // The value being saved for a banner. While it is set the switch shows it; a failure clears it,
  // which rolls the switch back to what the server last said.
  const [saving, setSaving] = useState<Record<string, boolean>>({});

  const query = useQuery({
    queryKey: promotionKeys.bannerList(params),
    queryFn: () => listBanners(params),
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

  async function toggle(banner: BannerAdminOut, next: boolean) {
    if (saving[banner.id] !== undefined) return;
    setSaving((current) => ({ ...current, [banner.id]: next }));
    try {
      const saved = await updateBanner(banner.id, { is_active: next });
      putBannerInLists(queryClient, saved);
      void invalidatePromotions(queryClient);
      toast.success(next ? "Banner shown on the home screen." : "Banner hidden from the home screen.");
    } catch {
      toast.error(TOGGLE_FAILED);
    } finally {
      setSaving((current) => {
        const rest = { ...current };
        delete rest[banner.id];
        return rest;
      });
    }
  }

  const columns: Column<BannerAdminOut>[] = [
    {
      key: "banner",
      header: "Banner",
      sticky: true,
      render: (row) => (
        <span className="banner-cell">
          <BannerThumb path={row.thumb_url} version={row.updated_at} />
          <span className="banner-cell-text">
            <Link to={`/promotions/banners/${row.id}`} className="cell-link" title={row.title}>
              {row.title}
            </Link>
            {row.subtitle ? (
              <span className="cell-text text-small text-muted" title={row.subtitle}>
                {row.subtitle}
              </span>
            ) : null}
          </span>
        </span>
      ),
    },
    {
      key: "opens",
      header: "Opens",
      hideBelow: 768,
      render: (row) => <CellText>{opensText(row)}</CellText>,
    },
    {
      key: "starts_at",
      header: "Dates",
      sortable: true,
      hideBelow: 1024,
      render: (row) => formatDateRange(row.starts_on, row.ends_on),
    },
    {
      key: "sort_order",
      header: "Order",
      sortable: true,
      align: "right",
      hideBelow: 768,
      render: (row) => formatQty(row.sort_order),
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
            label={`Show ${row.title} on the home screen`}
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
        caption="Banners"
        regionLabel="Banners table"
        columns={columns}
        rows={query.data?.items ?? []}
        getRowKey={(row) => row.id}
        sort={params.sort ?? DEFAULT_PROMOTION_SORT}
        onSortChange={(sort) => update({ sort: sort === DEFAULT_PROMOTION_SORT ? null : sort, page: null })}
        things="banners"
        error={query.isError}
        onRetry={() => void query.refetch()}
        emptyState={
          <EmptyState
            heading="No banners yet"
            body="Banners appear at the top of the app home screen. Add one to announce an offer."
          />
        }
        loading={query.isPending}
        fetching={query.isFetching && !query.isPending}
      />
      <Pagination
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        noun={{ one: "banner", many: "banners" }}
        onPageChange={(next) => update({ page: next === 1 ? null : String(next) })}
      />
    </>
  );
}
