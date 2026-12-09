import { Button } from "./Button";
import { formatQty } from "../lib/format";

interface PaginationProps {
  /** 1-based. */
  page: number;
  pageSize: number;
  total: number;
  /** The word for one row and for many, for example { one: "member", many: "members" }. */
  noun: { one: string; many: string };
  onPageChange: (page: number) => void;
  /** The id of the table caption that receives focus when the page changes. Defaults to the first table caption on the page. */
  captionId?: string;
}

/** "Showing 26–50 of 134 members", "Page 2 of 6", Previous page and Next page (disabled at the ends). */
export function Pagination({ page, pageSize, total, noun, onPageChange, captionId }: PaginationProps) {
  if (total <= 0) return null;

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = Math.min(total, (page - 1) * pageSize + 1);
  const last = Math.min(total, page * pageSize);

  function go(next: number) {
    onPageChange(next);
    // Keyboard and screen reader users land on the table, and the table is brought into view.
    const target = captionId
      ? document.getElementById(captionId)
      : document.querySelector<HTMLElement>("caption[data-table-caption]");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest" });
  }

  return (
    <nav aria-label="Pagination" className="pagination">
      <p className="pagination-summary text-small text-muted" aria-live="polite">
        Showing {formatQty(first)}–{formatQty(last)} of {formatQty(total)} {total === 1 ? noun.one : noun.many}
      </p>
      <div className="pagination-controls">
        <Button variant="secondary" icon="chevron-left" disabled={page <= 1} onClick={() => go(page - 1)}>
          Previous page
        </Button>
        <span className="text-small text-muted">
          Page {formatQty(page)} of {formatQty(pages)}
        </span>
        <Button variant="secondary" icon="chevron-right" disabled={page >= pages} onClick={() => go(page + 1)}>
          Next page
        </Button>
      </div>
    </nav>
  );
}
