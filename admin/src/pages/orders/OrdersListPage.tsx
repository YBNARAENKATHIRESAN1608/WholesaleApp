import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Button } from "../../components/Button";
import { CellText, DataTable, type Column } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { FilterBar } from "../../components/FilterBar";
import { PageHeader } from "../../components/PageHeader";
import { Pagination } from "../../components/Pagination";
import { useToast } from "../../components/Toast";
import { usePageTitle } from "../../hooks/usePageTitle";
import { genericMessage, SAVE_FAILED } from "../../lib/formErrors";
import { formatDateTime, formatMoney, formatQty } from "../../lib/format";
import { listMembers, memberKeys } from "../members/api";
import {
  exportOrdersCsv,
  listOrders,
  orderKeys,
  PAYMENT_FILTERS,
  type AdminOrderRow,
  type OrderListParams,
  type OrderSort,
  type OrderStatusValue,
  type PaymentFilter,
} from "./api";
import { OrderStatusBadge } from "./OrderStatus";
import { PaymentBadge, ReviewBadge } from "./PaymentBadge";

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

const STATUS_OPTIONS = [
  { value: "", label: "All" },
  { value: "pending", label: "Pending (Placed or Confirmed)" },
  { value: "placed", label: "Placed" },
  { value: "confirmed", label: "Confirmed" },
  { value: "packed", label: "Packed" },
  { value: "dispatched", label: "Dispatched" },
  { value: "delivered", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
];

const MEMBER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REVERSED_DATES = "The end date is before the start date.";
const DOWNLOAD_FAILED = "We could not download the file. Check your internet connection and try again.";

/** A value from the address bar, or "" when it is not one of the known choices. */
function known(value: string | null, options: { value: string }[]): string {
  return options.some((option) => option.value === value) ? (value as string) : "";
}

/** "2026-12-01" when the address holds a real calendar date, otherwise nothing. */
function isoDate(value: string | null): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : undefined;
}

/** List state lives in the address bar (UI-SPEC), so refresh, back and forward all work. */
function readParams(search: URLSearchParams): OrderListParams {
  const page = Number.parseInt(search.get("page") ?? "", 10);
  const sort = search.get("sort");
  const status = known(search.get("status"), STATUS_OPTIONS);
  const payment = known(search.get("payment"), PAYMENT_FILTERS);
  const member = search.get("member");
  return {
    status: status === "" ? undefined : (status as OrderStatusValue | "pending"),
    payment: payment === "" ? undefined : (payment as PaymentFilter),
    member_id: member !== null && MEMBER_ID.test(member) ? member : undefined,
    q: search.get("q")?.trim() || undefined,
    placed_from: isoDate(search.get("from")),
    placed_to: isoDate(search.get("to")),
    sort: SORTS.includes(sort as OrderSort) ? (sort as OrderSort) : DEFAULT_SORT,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    page_size: PAGE_SIZE,
  };
}

export function OrdersListPage() {
  usePageTitle("Orders");
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);

  const toast = useToast();
  const datesId = useId();
  const [exporting, setExporting] = useState(false);

  const datesReversed =
    params.placed_from !== undefined && params.placed_to !== undefined && params.placed_to < params.placed_from;

  const query = useQuery({
    queryKey: orderKeys.list(params),
    queryFn: () => listOrders(params),
    placeholderData: keepPreviousData,
    // A reversed range is never sent: the inline message says what to fix.
    enabled: !datesReversed,
  });

  const memberQuery = useQuery({
    queryKey: memberKeys.list({ role: "member", page_size: 100 }),
    queryFn: () => listMembers({ role: "member", page_size: 100 }),
    staleTime: 60_000,
  });
  const memberOptions = [
    { value: "", label: "All members" },
    ...(memberQuery.data?.items ?? []).map((member) => ({
      value: member.id,
      label: member.business_name ?? member.username,
    })),
  ];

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
    status: params.status ?? "",
    payment: params.payment ?? "",
    member: params.member_id ?? "",
  };
  const barActive =
    filterValues.search !== "" ||
    filterValues.status !== "" ||
    filterValues.payment !== "" ||
    filterValues.member !== "";
  const datesActive = params.placed_from !== undefined || params.placed_to !== undefined;
  const filtersActive = params.q !== undefined || barActive || datesActive;
  const clearFilters = () =>
    update({ q: null, status: null, payment: null, member: null, from: null, to: null, page: null });

  async function onExport() {
    if (exporting || datesReversed) return;
    setExporting(true);
    try {
      await exportOrdersCsv({ ...params, page: undefined, page_size: undefined });
      toast.success("Orders CSV downloaded.");
    } catch (error) {
      const message = genericMessage(error);
      toast.error(message === SAVE_FAILED ? DOWNLOAD_FAILED : message);
    } finally {
      setExporting(false);
    }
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
      key: "payment_state",
      header: "Payment",
      hideBelow: 1024,
      render: (row) => (
        <span className="payment-badges">
          <PaymentBadge state={row.payment_state} />
          {row.needs_review ? <ReviewBadge /> : null}
        </span>
      ),
    },
    {
      key: "invoice_number",
      header: "Invoice",
      hideBelow: 1024,
      render: (row) =>
        row.invoice_number ? (
          <span className="text-small">{row.invoice_number}</span>
        ) : (
          <span className="text-small text-muted">None</span>
        ),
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
      <PageHeader
        title="Orders"
        action={
          <div className="export-action">
            <Button
              variant="secondary"
              icon="download"
              pending={exporting}
              pendingLabel="Preparing…"
              disabled={datesReversed}
              onClick={() => void onExport()}
            >
              Export orders CSV
            </Button>
            {filtersActive ? (
              <p className="text-small text-muted">Exports only the orders that match your filters.</p>
            ) : null}
          </div>
        }
      />
      <FilterBar
        search={filterValues.search}
        placeholder="Search by order number or business"
        selects={[
          { name: "status", label: "Status", options: STATUS_OPTIONS, value: filterValues.status },
          { name: "payment", label: "Payment", options: PAYMENT_FILTERS, value: filterValues.payment },
          { name: "member", label: "Member", options: memberOptions, value: filterValues.member },
        ]}
        onChange={(name, value) =>
          name === "search" ? update({ q: value, page: null }, true) : update({ [name]: value, page: null })
        }
        onClear={clearFilters}
      />
      <div className="filter-dates">
        <div className="field">
          <label className="field-label" htmlFor={`${datesId}-from`}>
            Placed from
          </label>
          <input
            id={`${datesId}-from`}
            className="input"
            type="date"
            value={searchParams.get("from") ?? ""}
            max={params.placed_to}
            onChange={(event) => update({ from: event.target.value, page: null })}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor={`${datesId}-to`}>
            Placed to
          </label>
          <input
            id={`${datesId}-to`}
            className="input"
            type="date"
            value={searchParams.get("to") ?? ""}
            min={params.placed_from}
            aria-invalid={datesReversed || undefined}
            aria-describedby={datesReversed ? `${datesId}-error` : undefined}
            onChange={(event) => update({ to: event.target.value, page: null })}
          />
        </div>
        {datesActive && !barActive ? (
          <Button variant="text" onClick={clearFilters}>
            Clear filters
          </Button>
        ) : null}
      </div>
      {datesReversed ? (
        <p id={`${datesId}-error`} className="field-error" role="alert">
          {REVERSED_DATES}
        </p>
      ) : (
        <>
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
              filtersActive ? (
                <EmptyState
                  heading="No orders match your filters"
                  body="Try different dates, or clear the filters."
                  actions={
                    <Button variant="secondary" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  heading="No orders yet"
                  body="Orders from retailers will appear here as soon as they are placed."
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
            noun={{ one: "order", many: "orders" }}
            onPageChange={(next) => update({ page: next === 1 ? null : String(next) })}
          />
        </>
      )}
    </div>
  );
}
