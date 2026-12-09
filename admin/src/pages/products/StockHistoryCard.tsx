import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DataTable, type Column } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { Pagination } from "../../components/Pagination";
import { formatDateTime, formatQty } from "../../lib/format";
import { listMovements, MOVEMENTS_PAGE_SIZE, productKeys, type StockMovementOut } from "./api";

const CAPTION_ID = "stock-history-caption";

/** Plain words for the reason codes. The first five are the admin's choices; the rest are written by the system. */
const REASON_LABELS: Record<string, string> = {
  new_delivery: "New delivery received",
  damaged: "Damaged or expired",
  returned: "Returned by a retailer",
  count_correction: "Stock count correction",
  other: "Other",
  seed: "Demo data",
  admin_set: "Set by admin",
  order_placed: "Order placed",
  order_cancelled: "Order cancelled",
  csv_import: "CSV import",
  adjustment: "Adjustment",
};

function reasonLabel(reason: string): string {
  return REASON_LABELS[reason] ?? REASON_LABELS.adjustment;
}

/** "+50" or "−5": the sign is always written, so colour is never the only cue. */
function Change({ change }: { change: number }) {
  const gained = change > 0;
  return (
    <span className={gained ? "change-up" : "change-down"}>
      {gained ? "+" : "−"}
      {formatQty(Math.abs(change))}
    </span>
  );
}

const COLUMNS: Column<StockMovementOut>[] = [
  { key: "created_at", header: "When", render: (row) => <span>{formatDateTime(row.created_at)}</span> },
  { key: "change", header: "Change", align: "right", render: (row) => <Change change={row.change} /> },
  { key: "stock_after", header: "Stock after", align: "right", render: (row) => formatQty(row.stock_after) },
  { key: "reason", header: "Reason", render: (row) => reasonLabel(row.reason) },
  {
    key: "note",
    header: "Note",
    hideBelow: 768,
    render: (row) =>
      row.note ? (
        <span className="cell-note" title={row.note}>
          {row.note}
        </span>
      ) : (
        <span className="text-muted">—</span>
      ),
  },
  {
    key: "actor_username",
    header: "By",
    hideBelow: 768,
    render: (row) => row.actor_username ?? <span className="text-muted">—</span>,
  },
];

/** Every stock change of one product, newest first, ten to a page (STK-01). Edit page only. */
export function StockHistoryCard({ productId }: { productId: string }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: productKeys.movements(productId, page),
    queryFn: () => listMovements(productId, page),
    placeholderData: keepPreviousData,
  });
  const total = query.data?.total ?? 0;

  return (
    <section className="card side-card history-card" aria-labelledby="stock-history-title">
      <h2 id="stock-history-title">Stock history</h2>
      <DataTable
        caption="Stock history"
        regionLabel="Stock history table"
        captionId={CAPTION_ID}
        columns={COLUMNS}
        rows={query.data?.items ?? []}
        getRowKey={(row) => row.id}
        sort=""
        onSortChange={() => undefined}
        things="stock history"
        error={query.isError}
        onRetry={() => void query.refetch()}
        emptyState={
          <EmptyState
            heading="No stock changes yet"
            body="Changes you make with Adjust stock will be listed here."
          />
        }
        loading={query.isPending}
        skeletonRows={3}
        fetching={query.isFetching && !query.isPending}
      />
      <Pagination
        page={page}
        pageSize={MOVEMENTS_PAGE_SIZE}
        total={total}
        noun={{ one: "change", many: "changes" }}
        onPageChange={setPage}
        captionId={CAPTION_ID}
      />
    </section>
  );
}
