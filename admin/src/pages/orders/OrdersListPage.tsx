import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { Badge } from "../../components/Badge";
import { CellText, DataTable, type Column } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { PageHeader } from "../../components/PageHeader";
import { Pagination } from "../../components/Pagination";
import { usePageTitle } from "../../hooks/usePageTitle";
import { formatDateTime, formatMoney, formatQty } from "../../lib/format";
import { listOrders, orderKeys, type AdminOrderRow, type OrderListParams, type OrderSort } from "./api";
import { OrderStatusBadge } from "./OrderStatus";

const PAGE_SIZE = 25;
const DEFAULT_SORT: OrderSort = "-placed_at";
const SORTS: readonly OrderSort[] = [
  "placed_at",
  "-placed_at",
  "total",
  "-total",
  "order_no",
  "-order_no",
];

/** List state lives in the address bar (UI-SPEC), so refresh, back and forward all work. */
function readParams(search: URLSearchParams): OrderListParams {
  const page = Number.parseInt(search.get("page") ?? "", 10);
  const sort = search.get("sort");
  return {
    sort: SORTS.includes(sort as OrderSort) ? (sort as OrderSort) : DEFAULT_SORT,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    page_size: PAGE_SIZE,
  };
}

export function paymentLabel(status: string): string {
  return status === "pending" ? "Payment pending" : status.charAt(0).toUpperCase() + status.slice(1);
}

export function OrdersListPage() {
  usePageTitle("Orders");
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);

  const query = useQuery({
    queryKey: orderKeys.list(params),
    queryFn: () => listOrders(params),
    placeholderData: keepPreviousData,
  });

  function update(changes: Record<string, string | null>, replace = false) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace });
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

  const columns: Column<AdminOrderRow>[] = [
    {
      key: "order_no",
      header: "Order",
      sortable: true,
      sticky: true,
      render: (row) => (
        <span className="cell-order">
          <Link to={`/orders/${row.id}`} className="cell-link" title={row.order_no}>
            {row.order_no}
          </Link>
          <span className="cell-order-badge">
            <OrderStatusBadge status={row.status} />
          </span>
        </span>
      ),
    },
    {
      key: "placed_at",
      header: "Placed",
      sortable: true,
      render: (row) => <CellText>{formatDateTime(row.placed_at)}</CellText>,
    },
    {
      key: "business_name",
      header: "Business",
      render: (row) => <CellText>{row.business_name ?? row.username}</CellText>,
    },
    {
      key: "item_count",
      header: "Items",
      align: "right",
      hideBelow: 1024,
      render: (row) => formatQty(row.item_count),
    },
    {
      key: "total",
      header: "Total",
      sortable: true,
      align: "right",
      render: (row) => formatMoney(row.total),
    },
    {
      key: "payment_status",
      header: "Payment",
      hideBelow: 1024,
      render: (row) => <Badge tone="neutral">{paymentLabel(row.payment_status)}</Badge>,
    },
    {
      key: "status",
      header: "Status",
      hideBelow: 768,
      render: (row) => <OrderStatusBadge status={row.status} />,
    },
  ];

  return (
    <div className="page-content">
      <PageHeader title="Orders" />
      <DataTable
        caption="Orders"
        regionLabel="Orders table"
        columns={columns}
        rows={query.data?.items ?? []}
        getRowKey={(row) => row.id}
        sort={params.sort ?? DEFAULT_SORT}
        onSortChange={(sort) => update({ sort: sort === DEFAULT_SORT ? null : sort, page: null })}
        things="orders"
        error={query.isError}
        onRetry={() => void query.refetch()}
        emptyState={
          <EmptyState
            heading="No orders yet"
            body="Orders from retailers will appear here as soon as they are placed."
          />
        }
        loading={query.isPending}
        fetching={query.isFetching && !query.isPending}
      />
      <Pagination
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        noun={{ one: "order", many: "orders" }}
        onPageChange={(next) => update({ page: next === 1 ? null : String(next) })}
      />
    </div>
  );
}
