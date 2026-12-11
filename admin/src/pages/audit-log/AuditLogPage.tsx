import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef } from "react";
import { useSearchParams } from "react-router";
import { Button } from "../../components/Button";
import { type Column, DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { PageHeader } from "../../components/PageHeader";
import { Pagination } from "../../components/Pagination";
import { usePageTitle } from "../../hooks/usePageTitle";
import { AUDIT_LABELS, auditPhrase, ENTITY_TYPE_LABELS } from "../../lib/auditLabels";
import { formatDateTime } from "../../lib/format";
import {
  auditKeys,
  getAuditFilters,
  listAuditEntries,
  type AuditEntry,
  type AuditListParams,
  type AuditSort,
} from "./api";
import { AuditDetail, AuditItem, AuditWho } from "./AuditDetail";
import "./audit-log.css";

const PAGE_SIZE = 25;
const DEFAULT_SORT: AuditSort = "-created_at";
const SORTS: readonly AuditSort[] = ["created_at", "-created_at"];

const SYSTEM = "system";
const REVERSED_DATES = "The end date is before the start date.";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION_CODE = /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/;

/** "2026-12-01" when the address holds a real calendar date, otherwise nothing. */
function isoDate(value: string | null): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : undefined;
}

/** List state lives in the address bar (UI-SPEC), so refresh, back and forward all work. */
function readParams(search: URLSearchParams): AuditListParams {
  const page = Number.parseInt(search.get("page") ?? "", 10);
  const sort = search.get("sort");
  const actor = search.get("actor");
  const action = search.get("action");
  const entityType = search.get("type");
  return {
    actor: actor !== null && (actor === SYSTEM || ID.test(actor)) ? actor : undefined,
    action: action !== null && action.length <= 60 && ACTION_CODE.test(action) ? action : undefined,
    entity_type: entityType !== null && Object.hasOwn(ENTITY_TYPE_LABELS, entityType) ? entityType : undefined,
    from: isoDate(search.get("from")),
    to: isoDate(search.get("to")),
    sort: SORTS.includes(sort as AuditSort) ? (sort as AuditSort) : DEFAULT_SORT,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    page_size: PAGE_SIZE,
  };
}

interface Option {
  value: string;
  label: string;
}

export function AuditLogPage() {
  usePageTitle("Audit log");
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const filterId = useId();
  const triggerRef = useRef<HTMLElement | null>(null);

  const datesReversed = params.from !== undefined && params.to !== undefined && params.to < params.from;

  const query = useQuery({
    queryKey: auditKeys.list(params),
    queryFn: () => listAuditEntries(params),
    placeholderData: keepPreviousData,
    // A reversed range is never sent: the inline message says what to fix.
    enabled: !datesReversed,
  });

  // The list of admins comes from the server. If it cannot be read the page still works: Everyone and System.
  const filtersQuery = useQuery({
    queryKey: auditKeys.filters,
    queryFn: getAuditFilters,
    staleTime: 60_000,
    retry: false,
  });

  function update(changes: Record<string, string | null>, replace = false) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace });
  }

  const actors = filtersQuery.data?.actors ?? [];
  const actorOptions: Option[] = [
    { value: "", label: "Everyone" },
    ...actors.map((actor) => ({ value: actor.id, label: actor.username })),
    { value: SYSTEM, label: "System" },
  ];
  if (params.actor && !actorOptions.some((option) => option.value === params.actor)) {
    actorOptions.splice(actorOptions.length - 1, 0, { value: params.actor, label: "Another admin" });
  }

  // Every phrase the panel knows, plus any code the server reports that the panel does not know yet.
  const codes = new Set([...Object.keys(AUDIT_LABELS), ...(filtersQuery.data?.actions ?? [])]);
  if (params.action) codes.add(params.action);
  const actionOptions: Option[] = [
    { value: "", label: "All actions" },
    ...Array.from(codes, (code) => ({ value: code, label: auditPhrase(code) })).sort((a, b) =>
      a.label.localeCompare(b.label, "en-IN"),
    ),
  ];

  const typeOptions: Option[] = [
    { value: "", label: "All" },
    ...Object.entries(ENTITY_TYPE_LABELS).map(([value, label]) => ({ value, label })),
  ];

  const filtersActive =
    params.actor !== undefined ||
    params.action !== undefined ||
    params.entity_type !== undefined ||
    params.from !== undefined ||
    params.to !== undefined;
  const clearFilters = () =>
    update({ actor: null, action: null, type: null, from: null, to: null, page: null });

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

  // The detail dialog is part of the address: ?entry={id}.
  const entryId = searchParams.get("entry") || null;
  const wasOpen = useRef(false);
  useEffect(() => {
    // After the dialog closes focus goes back to the button that opened it.
    if (wasOpen.current && entryId === null && triggerRef.current?.isConnected) triggerRef.current.focus();
    wasOpen.current = entryId !== null;
  }, [entryId]);

  function openEntry(entry: AuditEntry, button: HTMLElement) {
    triggerRef.current = button;
    update({ entry: entry.id });
  }

  const columns: Column<AuditEntry>[] = [
    {
      key: "created_at",
      header: "When",
      sortable: true,
      sticky: true,
      render: (entry) => <span className="audit-when">{formatDateTime(entry.created_at)}</span>,
    },
    { key: "actor", header: "Who", render: (entry) => <AuditWho entry={entry} /> },
    {
      key: "action",
      header: "Action",
      render: (entry) => <span className="audit-action">{auditPhrase(entry.action, entry.details)}</span>,
    },
    { key: "item", header: "Item", render: (entry) => <AuditItem entry={entry} /> },
    {
      key: "details",
      header: "Details",
      render: (entry) => (
        <Button variant="text" onClick={(event) => openEntry(entry, event.currentTarget)}>
          View details
          <span className="visually-hidden">
            {` of ${auditPhrase(entry.action, entry.details)}, ${formatDateTime(entry.created_at)}`}
          </span>
        </Button>
      ),
    },
  ];

  return (
    <div className="page-content">
      <PageHeader title="Audit log" />
      <p className="text-small text-muted audit-intro">
        A record of every change made in this panel. Entries cannot be edited or deleted.
      </p>
      <div className="filter-bar">
        <FilterSelect
          id={`${filterId}-actor`}
          label="Who"
          value={params.actor ?? ""}
          options={actorOptions}
          onChange={(value) => update({ actor: value, page: null })}
        />
        <FilterSelect
          id={`${filterId}-action`}
          label="Action"
          value={params.action ?? ""}
          options={actionOptions}
          onChange={(value) => update({ action: value, page: null })}
        />
        <FilterSelect
          id={`${filterId}-type`}
          label="Item type"
          value={params.entity_type ?? ""}
          options={typeOptions}
          onChange={(value) => update({ type: value, page: null })}
        />
        <div className="field filter-select">
          <label className="field-label" htmlFor={`${filterId}-from`}>
            From
          </label>
          <input
            id={`${filterId}-from`}
            className="input"
            type="date"
            value={searchParams.get("from") ?? ""}
            max={params.to}
            onChange={(event) => update({ from: event.target.value, page: null })}
          />
        </div>
        <div className="field filter-select">
          <label className="field-label" htmlFor={`${filterId}-to`}>
            To
          </label>
          <input
            id={`${filterId}-to`}
            className="input"
            type="date"
            value={searchParams.get("to") ?? ""}
            min={params.from}
            aria-invalid={datesReversed || undefined}
            aria-describedby={datesReversed ? `${filterId}-error` : undefined}
            onChange={(event) => update({ to: event.target.value, page: null })}
          />
        </div>
        {filtersActive ? (
          <Button variant="text" onClick={clearFilters}>
            Clear filters
          </Button>
        ) : null}
      </div>
      {datesReversed ? (
        <p id={`${filterId}-error`} className="field-error" role="alert">
          {REVERSED_DATES}
        </p>
      ) : (
        <>
          <DataTable
            caption="Audit log"
            regionLabel="Audit log table"
            columns={columns}
            rows={query.data?.items ?? []}
            getRowKey={(entry) => entry.id}
            sort={params.sort ?? DEFAULT_SORT}
            onSortChange={(sort) => update({ sort: sort === DEFAULT_SORT ? null : sort, page: null })}
            things="the audit log"
            error={query.isError}
            onRetry={() => void query.refetch()}
            emptyState={
              filtersActive ? (
                <EmptyState
                  heading="No entries match your filters"
                  body="Try a different date range, or clear the filters."
                  actions={
                    <Button variant="secondary" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState heading="No entries yet" body="Changes made in this panel will be listed here." />
              )
            }
            loading={query.isPending}
            fetching={query.isFetching && !query.isPending}
          />
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            noun={{ one: "entry", many: "entries" }}
            onPageChange={(next) => update({ page: next === 1 ? null : String(next) })}
          />
        </>
      )}
      <AuditDetail
        entryId={entryId}
        preview={query.data?.items.find((entry) => entry.id === entryId)}
        onClose={() => update({ entry: null }, true)}
      />
    </div>
  );
}

function FilterSelect({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="field filter-select">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="input" value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
