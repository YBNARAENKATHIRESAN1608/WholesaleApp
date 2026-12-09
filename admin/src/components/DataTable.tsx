import { useId, type ReactNode } from "react";
import { ErrorState } from "./ErrorState";
import { Skeleton } from "./Skeleton";

export interface Column<T> {
  /** For sortable columns this is also the sort key the server understands. */
  key: string;
  header: string;
  /** Without it the cell shows `row[key]` as one truncated line. */
  render?: (row: T) => ReactNode;
  sortable?: boolean;
  /** Numbers are "right": right-aligned with tabular numerals. */
  align?: "left" | "right";
  /** Hide the column below this viewport width (px). */
  hideBelow?: 768 | 1024;
  /** Stay in view while the table scrolls sideways (use on the first column). */
  sticky?: boolean;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  /** The current sort: "username" is ascending and "-username" is descending. */
  sort: string;
  onSortChange: (sort: string) => void;
  /** First load, nothing to show yet: skeleton rows (five unless `skeletonRows` says otherwise). */
  loading?: boolean;
  /** How many skeleton rows the first load shows. A small card uses 3. */
  skeletonRows?: number;
  /** Reloading while rows are already on screen (paging): the rows stay at 60% opacity. */
  fetching?: boolean;
  /** The load failed: the table is replaced by an ErrorState with a retry button. */
  error?: boolean;
  onRetry?: () => void;
  /** What the list holds, in plural, for the error text: "members". */
  things?: string;
  /** Shown instead of the table when there are no rows (not while loading). */
  emptyState?: ReactNode;
  /** Visually hidden, read by screen readers, and the place focus goes when the page changes. */
  caption: string;
  /** The accessible name of the scrolling region. Defaults to the caption. */
  regionLabel?: string;
  /** Lets a Pagination find this caption when several tables share a page. */
  captionId?: string;
}

const DEFAULT_SKELETON_ROWS = 5;

/** The next sort when a header is pressed: ascending first, then flip. */
function nextSort(key: string, current: string): string {
  return current === key ? `-${key}` : key;
}

function ariaSort(key: string, current: string): "ascending" | "descending" | "none" {
  if (current === key) return "ascending";
  if (current === `-${key}`) return "descending";
  return "none";
}

/** One line of text that ends in an ellipsis, with the full text in `title`. */
export function CellText({ children }: { children: string | null | undefined }) {
  const text = children ?? "";
  if (text === "") return <span className="text-muted">—</span>;
  return (
    <span className="cell-text" title={text}>
      {text}
    </span>
  );
}

function cellClass<T>(column: Column<T>): string {
  return [
    column.align === "right" ? "cell-right" : "",
    column.sticky ? "col-sticky" : "",
    column.hideBelow ? `hide-below-${column.hideBelow}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function defaultCell<T>(row: T, key: string): ReactNode {
  const value = (row as Record<string, unknown>)[key];
  if (value === null || value === undefined) return <CellText>{""}</CellText>;
  return <CellText>{String(value)}</CellText>;
}

/** The shared server-paged table (ADM-02). Every list screen uses it. */
export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  sort,
  onSortChange,
  loading = false,
  skeletonRows = DEFAULT_SKELETON_ROWS,
  fetching = false,
  error = false,
  onRetry,
  things = "the list",
  emptyState,
  caption,
  regionLabel,
  captionId,
}: DataTableProps<T>) {
  const generatedId = useId();
  const busy = loading || fetching;

  if (error) return <ErrorState things={things} onRetry={() => onRetry?.()} />;
  if (!loading && rows.length === 0 && emptyState) return <>{emptyState}</>;

  return (
    <div className="table-region" role="region" aria-label={regionLabel ?? caption} tabIndex={0}>
      <table
        className={`data-table${fetching && !loading ? " is-fetching" : ""}`}
        aria-busy={busy || undefined}
      >
        <caption id={captionId ?? generatedId} tabIndex={-1} data-table-caption className="visually-hidden">
          {caption}
        </caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                aria-sort={column.sortable ? ariaSort(column.key, sort) : undefined}
                className={cellClass(column)}
              >
                {column.sortable ? (
                  <button
                    type="button"
                    className="th-button"
                    onClick={() => onSortChange(nextSort(column.key, sort))}
                  >
                    {column.header}
                    <span className="sort-mark" aria-hidden="true">
                      {sort === column.key ? "↑" : sort === `-${column.key}` ? "↓" : "↕"}
                    </span>
                  </button>
                ) : (
                  column.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading
            ? Array.from({ length: skeletonRows }, (_, index) => (
                <tr key={index} className="skeleton-row">
                  {columns.map((column) => (
                    <td key={column.key} className={cellClass(column)}>
                      <Skeleton />
                    </td>
                  ))}
                </tr>
              ))
            : rows.map((row) => (
                <tr key={getRowKey(row)}>
                  {columns.map((column) => (
                    <td key={column.key} className={cellClass(column)}>
                      {column.render ? column.render(row) : defaultCell(row, column.key)}
                    </td>
                  ))}
                </tr>
              ))}
        </tbody>
      </table>
    </div>
  );
}
