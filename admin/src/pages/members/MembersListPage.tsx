import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { useAuth } from "../../auth/AuthProvider";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { CellText, DataTable, type Column } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { FilterBar } from "../../components/FilterBar";
import { PageHeader } from "../../components/PageHeader";
import { Pagination } from "../../components/Pagination";
import { formatDateTime } from "../../lib/format";
import { usePageTitle } from "../../hooks/usePageTitle";
import {
  listMembers,
  memberKeys,
  type MemberListParams,
  type MemberOut,
  type MemberRole,
  type MemberSort,
} from "./api";

const PAGE_SIZE = 25;
const DEFAULT_SORT: MemberSort = "-created_at";
const SORTS: readonly MemberSort[] = [
  "username",
  "-username",
  "business_name",
  "-business_name",
  "created_at",
  "-created_at",
];

const TYPE_OPTIONS = [
  { value: "", label: "All" },
  { value: "member", label: "Members" },
  { value: "admin", label: "Admins" },
];
const STATUS_OPTIONS = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "deactivated", label: "Deactivated" },
];

/** A value from the address bar, or "" when it is not one of the known choices. */
function known(value: string | null, options: { value: string }[]): string {
  return options.some((option) => option.value === value) ? (value as string) : "";
}

/** List state lives in the address bar (UI-SPEC), so refresh, back and forward all work. */
function readParams(search: URLSearchParams): MemberListParams {
  const page = Number.parseInt(search.get("page") ?? "", 10);
  const sort = search.get("sort");
  const type = known(search.get("type"), TYPE_OPTIONS);
  const status = known(search.get("status"), STATUS_OPTIONS);
  return {
    q: search.get("q")?.trim() || undefined,
    role: type === "" ? undefined : (type as MemberRole),
    is_active: status === "" ? undefined : status === "active",
    sort: SORTS.includes(sort as MemberSort) ? (sort as MemberSort) : DEFAULT_SORT,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    page_size: PAGE_SIZE,
  };
}

export function MembersListPage() {
  usePageTitle("Members");
  const { username: me } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);

  const query = useQuery({
    queryKey: memberKeys.list(params),
    queryFn: () => listMembers(params),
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
    type: known(searchParams.get("type"), TYPE_OPTIONS),
    status: known(searchParams.get("status"), STATUS_OPTIONS),
  };
  const filtersActive = params.q !== undefined || params.role !== undefined || params.is_active !== undefined;
  const clearFilters = () => update({ q: null, type: null, status: null, page: null });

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

  const columns: Column<MemberOut>[] = [
    {
      key: "username",
      header: "Username",
      sortable: true,
      sticky: true,
      render: (row) => (
        <span className="cell-username">
          <Link to={`/members/${row.id}`} className="cell-link" title={row.username}>
            {row.username}
          </Link>
          {me !== null && row.username.toLowerCase() === me.toLowerCase() ? (
            <Badge tone="neutral" icon="check">
              You
            </Badge>
          ) : null}
        </span>
      ),
    },
    { key: "business_name", header: "Business name", sortable: true },
    { key: "contact_name", header: "Contact person" },
    { key: "phone", header: "Phone", hideBelow: 768 },
    {
      key: "role",
      header: "Account type",
      render: (row) =>
        row.role === "admin" ? (
          <Badge tone="accent" icon="sliders">
            Admin
          </Badge>
        ) : (
          <Badge tone="neutral" icon="users">
            Member
          </Badge>
        ),
    },
    {
      key: "is_active",
      header: "Status",
      render: (row) => (
        <span className="cell-status">
          {row.is_active ? (
            <Badge tone="success">Active</Badge>
          ) : (
            <Badge tone="danger">Deactivated</Badge>
          )}
          {row.must_change_password ? (
            <span className="text-small text-muted">Has not signed in yet</span>
          ) : null}
        </span>
      ),
    },
    {
      key: "credit_allowed",
      header: "Credit",
      hideBelow: 1024,
      render: (row) =>
        row.role === "admin" ? (
          <span className="text-muted">Not used</span>
        ) : row.credit_allowed ? (
          <Badge tone="accent" icon="card">
            Credit on
          </Badge>
        ) : (
          <span className="text-muted">Off</span>
        ),
    },
    {
      key: "created_at",
      header: "Created",
      sortable: true,
      hideBelow: 1024,
      render: (row) => <CellText>{formatDateTime(row.created_at)}</CellText>,
    },
  ];

  return (
    <div className="page-content">
      <PageHeader
        title="Members"
        action={
          <Link to="/members/new" className="button button-primary">
            Add member
          </Link>
        }
      />
      <FilterBar
        search={filterValues.search}
        placeholder="Search by username, business or phone"
        selects={[
          { name: "type", label: "Account type", options: TYPE_OPTIONS, value: filterValues.type },
          { name: "status", label: "Status", options: STATUS_OPTIONS, value: filterValues.status },
        ]}
        onChange={(name, value) =>
          name === "search"
            ? update({ q: value, page: null }, true)
            : update({ [name]: value, page: null })
        }
        onClear={clearFilters}
      />
      <DataTable
        caption="Members"
        regionLabel="Members table"
        columns={columns}
        rows={query.data?.items ?? []}
        getRowKey={(row) => row.id}
        sort={params.sort ?? DEFAULT_SORT}
        onSortChange={(sort) => update({ sort: sort === DEFAULT_SORT ? null : sort, page: null })}
        things="members"
        error={query.isError}
        onRetry={() => void query.refetch()}
        emptyState={
          filtersActive ? (
            <EmptyState
              heading="No members found"
              body="Try a different name, or clear the filters."
              actions={
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              heading="No retailers yet"
              body="Add a member so a shop can sign in and order."
              actions={
                <Link to="/members/new" className="button button-primary">
                  Add member
                </Link>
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
        noun={{ one: "member", many: "members" }}
        onPageChange={(next) => update({ page: next === 1 ? null : String(next) })}
      />
    </div>
  );
}
