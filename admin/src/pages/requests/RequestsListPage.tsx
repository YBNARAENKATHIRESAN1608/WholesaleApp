import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { Button } from "../../components/Button";
import { CellText, DataTable, type Column } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { FilterBar } from "../../components/FilterBar";
import { PageHeader } from "../../components/PageHeader";
import { Pagination } from "../../components/Pagination";
import { usePageTitle } from "../../hooks/usePageTitle";
import { formatDateTime } from "../../lib/format";
import {
  listRequests,
  requestKeys,
  type AccountRequestRow,
  type RequestListParams,
  type RequestSort,
  type RequestStatusValue,
} from "./api";
import { RequestStatusBadge } from "./RequestStatus";

const PAGE_SIZE = 25;
const SORTS: readonly RequestSort[] = ["requested_at", "-requested_at", "business_name", "-business_name"];

/** Pending is the default, so it is the "no filter" choice and is left out of the address. */
const STATUS_OPTIONS = [
  { value: "", label: "Pending" },
  { value: "approved", label: "Accepted" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All" },
];

/** The queue is worked oldest first; everything else reads newest first (UI-SPEC B3). */
function defaultSort(status: RequestListParams["status"]): RequestSort {
  return status === "pending" ? "requested_at" : "-requested_at";
}

/** List state lives in the address bar, so refresh, back and forward all work. Unknown values fall back. */
function readParams(search: URLSearchParams): RequestListParams {
  const page = Number.parseInt(search.get("page") ?? "", 10);
  const rawStatus = search.get("status");
  const status = STATUS_OPTIONS.some((option) => option.value !== "" && option.value === rawStatus)
    ? (rawStatus as RequestStatusValue | "all")
    : "pending";
  const rawSort = search.get("sort");
  return {
    status,
    q: search.get("q")?.trim() || undefined,
    sort: SORTS.includes(rawSort as RequestSort) ? (rawSort as RequestSort) : undefined,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    page_size: PAGE_SIZE,
  };
}

export function RequestsListPage() {
  usePageTitle("Requests");
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const status = params.status ?? "pending";
  const effectiveSort = params.sort ?? defaultSort(status);

  const query = useQuery({
    queryKey: requestKeys.list(params),
    queryFn: () => listRequests(params),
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

  const filterValues = {
    search: searchParams.get("q") ?? "",
    status: status === "pending" ? "" : status,
  };
  const filtersActive = params.q !== undefined || filterValues.status !== "";
  const clearFilters = () => update({ q: null, status: null, page: null });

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

  const columns: Column<AccountRequestRow>[] = [
    {
      key: "business_name",
      header: "Business",
      sortable: true,
      sticky: true,
      render: (row) => (
        <Link to={`/requests/${row.id}`} className="cell-link" title={row.business_name}>
          {row.business_name}
        </Link>
      ),
    },
    {
      key: "contact_name",
      header: "Contact person",
      render: (row) => <CellText>{row.contact_name}</CellText>,
    },
    {
      key: "phone",
      header: "Phone",
      hideBelow: 768,
      render: (row) => <CellText>{row.phone}</CellText>,
    },
    {
      key: "email",
      header: "E-mail",
      hideBelow: 1024,
      render: (row) => <CellText>{row.email}</CellText>,
    },
    {
      key: "requested_at",
      header: "Requested",
      sortable: true,
      render: (row) => <CellText>{formatDateTime(row.requested_at)}</CellText>,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <RequestStatusBadge status={row.status} />,
    },
  ];

  return (
    <div className="page-content">
      <PageHeader title="Requests" />
      <p className="text-small text-muted">Shops that asked for an account in the app.</p>
      <FilterBar
        search={filterValues.search}
        placeholder="Search by business, contact or username"
        selects={[{ name: "status", label: "Status", options: STATUS_OPTIONS, value: filterValues.status }]}
        onChange={(name, value) =>
          name === "search" ? update({ q: value, page: null }, true) : update({ [name]: value, page: null })
        }
        onClear={clearFilters}
      />
      <DataTable
        caption="Requests"
        regionLabel="Requests table"
        columns={columns}
        rows={query.data?.items ?? []}
        getRowKey={(row) => row.id}
        sort={effectiveSort}
        onSortChange={(sort) => update({ sort: sort === defaultSort(status) ? null : sort, page: null })}
        things="requests"
        error={query.isError}
        onRetry={() => void query.refetch()}
        emptyState={
          filtersActive ? (
            <EmptyState
              heading="No requests found"
              body="Try a different word, or clear the filters."
              actions={
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              heading="No requests waiting"
              body="When a shop asks for an account in the app, it will appear here."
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
        noun={{ one: "request", many: "requests" }}
        onPageChange={(next) => update({ page: next === 1 ? null : String(next) })}
      />
    </div>
  );
}
