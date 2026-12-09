import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { AuthImage } from "../../components/AuthImage";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { CellText, DataTable, type Column } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { FilterBar } from "../../components/FilterBar";
import { PageHeader } from "../../components/PageHeader";
import { Pagination } from "../../components/Pagination";
import { usePageTitle } from "../../hooks/usePageTitle";
import { formatDateTime, formatGst, formatMoney, formatQty } from "../../lib/format";
import { categoriesKey, listCategories } from "../categories/api";
import { CategoryOptions } from "../categories/CategoryOptions";
import { getSettings, settingsKey } from "../settings/api";
import {
  imageIdFromUrl,
  listProducts,
  productKeys,
  type ProductAdminOut,
  type ProductListParams,
  type ProductSort,
  type StockFilter,
} from "./api";
import { AdjustStockDialog, type StockTarget } from "./AdjustStockDialog";
import { StockBadge } from "./StockBadge";

const PAGE_SIZE = 25;
const DEFAULT_SORT: ProductSort = "name";
const SORTS: readonly ProductSort[] = [
  "name",
  "-name",
  "sku",
  "-sku",
  "price",
  "-price",
  "stock_qty",
  "-stock_qty",
  "updated_at",
  "-updated_at",
];

const STATUS_OPTIONS = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "hidden", label: "Hidden" },
];
const STOCK_OPTIONS = [
  { value: "", label: "All" },
  { value: "low", label: "Low stock" },
  { value: "out", label: "Out of stock" },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A value from the address bar, or "" when it is not one of the known choices. */
function known(value: string | null, options: { value: string }[]): string {
  return options.some((option) => option.value === value) ? (value as string) : "";
}

/** List state lives in the address bar (UI-SPEC), so refresh, back and forward all work. */
function readParams(search: URLSearchParams): ProductListParams {
  const page = Number.parseInt(search.get("page") ?? "", 10);
  const sort = search.get("sort");
  const status = known(search.get("status"), STATUS_OPTIONS);
  const stock = known(search.get("stock"), STOCK_OPTIONS);
  const category = search.get("category") ?? "";
  return {
    q: search.get("q")?.trim() || undefined,
    category_id: UUID.test(category) ? category : undefined,
    is_active: status === "" ? undefined : status === "active",
    stock: stock === "" ? undefined : (stock as StockFilter),
    sort: SORTS.includes(sort as ProductSort) ? (sort as ProductSort) : DEFAULT_SORT,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    page_size: PAGE_SIZE,
  };
}

export function ProductsListPage() {
  usePageTitle("Products");
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const [adjusting, setAdjusting] = useState<StockTarget | null>(null);

  const query = useQuery({
    queryKey: productKeys.list(params),
    queryFn: () => listProducts(params),
    placeholderData: keepPreviousData,
  });
  const categories = useQuery({ queryKey: categoriesKey, queryFn: listCategories });
  // The saved threshold is only needed for the helper under the Stock filter.
  const settings = useQuery({
    queryKey: settingsKey,
    queryFn: getSettings,
    enabled: params.stock === "low",
  });

  function update(changes: Record<string, string | null>, replace = false) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace });
  }

  const filterValues = {
    search: searchParams.get("q") ?? "",
    category: params.category_id ?? "",
    status: known(searchParams.get("status"), STATUS_OPTIONS),
    stock: known(searchParams.get("stock"), STOCK_OPTIONS),
  };
  const filtersActive =
    params.q !== undefined ||
    params.category_id !== undefined ||
    params.is_active !== undefined ||
    params.stock !== undefined;
  const clearFilters = () =>
    update({ q: null, category: null, status: null, stock: null, page: null });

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

  const columns: Column<ProductAdminOut>[] = [
    {
      key: "photo",
      header: "Photo",
      render: (row) => (
        <AuthImage imageId={imageIdFromUrl(row.thumb_url)} size="thumb" alt="" icon={row.icon} px={48} />
      ),
    },
    {
      key: "name",
      header: "Name",
      sortable: true,
      sticky: true,
      render: (row) => (
        <span className="cell-name">
          <Link to={`/products/${row.id}`} className="cell-link" title={row.name}>
            {row.name}
          </Link>
          <span className="cell-sku-line text-small text-muted">{row.sku}</span>
        </span>
      ),
    },
    { key: "sku", header: "SKU", sortable: true, hideBelow: 768 },
    {
      key: "category",
      header: "Category",
      hideBelow: 1024,
      render: (row) => (
        <CellText>
          {row.parent_category_name
            ? `${row.parent_category_name} › ${row.category_name}`
            : row.category_name}
        </CellText>
      ),
    },
    {
      key: "price",
      header: "Price ex-GST",
      sortable: true,
      align: "right",
      render: (row) => formatMoney(row.price),
    },
    {
      key: "gst_rate",
      header: "GST",
      align: "right",
      hideBelow: 768,
      render: (row) => formatGst(row.gst_rate),
    },
    {
      key: "stock_qty",
      header: "Stock",
      sortable: true,
      align: "right",
      render: (row) => (
        <span className="cell-stock">
          <span>{formatQty(row.stock_qty)}</span>
          <StockBadge status={row.stock_status} />
        </span>
      ),
    },
    {
      key: "is_active",
      header: "Visibility",
      hideBelow: 1024,
      render: (row) =>
        row.is_active ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Hidden</Badge>,
    },
    {
      key: "updated_at",
      header: "Updated",
      sortable: true,
      hideBelow: 1024,
      render: (row) => <CellText>{formatDateTime(row.updated_at)}</CellText>,
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <Button
          variant="secondary"
          className="button-small"
          aria-label={`Adjust stock for ${row.name}`}
          onClick={() => setAdjusting({ id: row.id, name: row.name, stock_qty: row.stock_qty })}
        >
          Adjust stock
        </Button>
      ),
    },
  ];

  const stockHelper =
    params.stock === "low"
      ? settings.data
        ? `Low stock means ${settings.data.low_stock_threshold} or fewer. You can change this in Settings.`
        : null
      : params.stock === "out"
        ? "Out of stock means fewer left than the minimum order quantity. For example, 5 in stock with a minimum order of 10."
        : null;

  return (
    <div className="page-content">
      <PageHeader
        title="Products"
        action={
          <Link to="/products/new" className="button button-primary">
            Add product
          </Link>
        }
      />
      <FilterBar
        search={filterValues.search}
        placeholder="Search by name or SKU"
        selects={[
          {
            name: "category",
            label: "Category",
            options: [{ value: "", label: "All categories" }],
            // Sub-categories sit in an optgroup under their parent (see CategoryOptions).
            extraOptions: <CategoryOptions categories={categories.data ?? []} />,
            value: filterValues.category,
          },
          { name: "status", label: "Status", options: STATUS_OPTIONS, value: filterValues.status },
          { name: "stock", label: "Stock", options: STOCK_OPTIONS, value: filterValues.stock },
        ]}
        onChange={(name, value) =>
          name === "search"
            ? update({ q: value, page: null }, true)
            : update({ [name]: value, page: null })
        }
        onClear={clearFilters}
      />
      {stockHelper ? (
        <p className="field-hint" role="note">
          {stockHelper}
        </p>
      ) : null}
      <DataTable
        caption="Products"
        regionLabel="Products table"
        columns={columns}
        rows={query.data?.items ?? []}
        getRowKey={(row) => row.id}
        sort={params.sort ?? DEFAULT_SORT}
        onSortChange={(sort) => update({ sort: sort === DEFAULT_SORT ? null : sort, page: null })}
        things="products"
        error={query.isError}
        onRetry={() => void query.refetch()}
        emptyState={
          filtersActive ? (
            <EmptyState
              heading="No products match your search"
              body="Try a different word, or clear the filters."
              actions={
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              heading="No products yet"
              body="Add your first product, or bring many in at once from a CSV file."
              actions={
                <>
                  <Link to="/products/new" className="button button-primary">
                    Add product
                  </Link>
                  <Link to="/import-export" className="button button-secondary">
                    Import from CSV
                  </Link>
                </>
              }
            />
          )
        }
        loading={query.isPending}
        fetching={query.isFetching && !query.isPending}
      />
      <Pagination
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        noun={{ one: "product", many: "products" }}
        onPageChange={(next) => update({ page: next === 1 ? null : String(next) })}
      />
      {adjusting ? <AdjustStockDialog product={adjusting} onClose={() => setAdjusting(null)} /> : null}
    </div>
  );
}
