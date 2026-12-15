import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef } from "react";
import { Link } from "react-router";
import { Button } from "../../components/Button";
import { ErrorState } from "../../components/ErrorState";
import { Icon } from "../../components/Icon";
import { Skeleton } from "../../components/Skeleton";
import { ApiError } from "../../lib/api";
import { auditPhrase, entityTypeLabel, itemHref } from "../../lib/auditLabels";
import { formatDateTime } from "../../lib/format";
import { auditKeys, getAuditEntry, type AuditEntry } from "./api";
import "./audit-log.css";

/** Who did it: the username, or "System" with a clock for an automatic action. */
export function AuditWho({ entry }: { entry: Pick<AuditEntry, "actor_username"> }) {
  if (entry.actor_username === null) {
    return (
      <span className="audit-who">
        <Icon name="clock" />
        <span>System</span>
      </span>
    );
  }
  return <span className="audit-who-name">{entry.actor_username}</span>;
}

/** What it was done to: "Order ORD/26-27/00001", a link only while the item still exists. */
export function AuditItem({ entry }: { entry: AuditEntry }) {
  const type = entityTypeLabel(entry.entity_type);
  const name = entry.entity_label ?? entry.entity_id ?? "";
  // A one-of-a-kind item already names itself ("Business settings"): do not repeat its type.
  const label = name.toLowerCase().includes(type.toLowerCase())
    ? name
    : [type, name].filter((part) => part !== "").join(" ");
  const href = itemHref(entry);
  if (href === null) return <span className="audit-item">{label}</span>;
  return (
    <Link to={href} className="cell-link audit-item">
      {label}
    </Link>
  );
}

interface DetailRow {
  path: string;
  depth: number;
  value: string;
}

const EMPTY = "(empty)";

/** One saved value as text. Nothing is cut short and nothing is read as HTML. */
function scalarText(value: unknown): string {
  if (value === null || value === undefined) return EMPTY;
  if (typeof value === "string") return value === "" ? EMPTY : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/**
 * The saved details as one row per value. A nested object becomes rows named by their path
 * ("changed.title") and indented by how deep they are. A list of plain values stays on one row.
 */
export function flattenDetails(value: unknown, path = "", depth = 0): DetailRow[] {
  if (Array.isArray(value)) {
    if (value.length === 0) return path ? [{ path, depth, value: EMPTY }] : [];
    const plain = value.every((item) => item === null || typeof item !== "object");
    if (plain && path) return [{ path, depth, value: value.map(scalarText).join(", ") }];
    return value.flatMap((item, index) => flattenDetails(item, path ? `${path}.${index}` : String(index), path ? depth + 1 : 0));
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return path ? [{ path, depth, value: EMPTY }] : [];
    return entries.flatMap(([key, child]) => flattenDetails(child, path ? `${path}.${key}` : key, path ? depth + 1 : 0));
  }
  return [{ path, depth, value: scalarText(value) }];
}

interface AuditDetailProps {
  /** The entry to show, or null while the dialog is closed. */
  entryId: string | null;
  /** The row the owner clicked: shown at once while the full entry loads. */
  preview?: AuditEntry;
  onClose: () => void;
}

/**
 * The detail dialog (UI-SPEC B4): 640 wide, opened by "View details" or `?entry={id}`. Esc and a click
 * on the dimmed area close it. The body scrolls and the footer stays in view.
 */
export function AuditDetail({ entryId, preview, onClose }: AuditDetailProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const open = entryId !== null;

  const query = useQuery({
    queryKey: auditKeys.one(entryId ?? ""),
    queryFn: () => getAuditEntry(entryId ?? ""),
    enabled: open,
    placeholderData: preview && preview.id === entryId ? preview : undefined,
    retry: false,
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      closeRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close(); // the browser returns focus to the button that opened it
    }
  }, [open]);

  const entry = query.data;
  const notFound = query.error instanceof ApiError && query.error.status === 404;
  const rows = entry ? flattenDetails(entry.details) : [];

  return (
    <dialog
      ref={dialogRef}
      className="dialog audit-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        // Esc: the page closes the dialog by clearing ?entry=, never the browser.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // A click on the dimmed area outside the dialog is the same as Esc.
        if (event.target === event.currentTarget) onClose();
      }}
      onClose={() => {
        // Closed by the browser itself (a second Esc can skip the cancel event): stay in step.
        if (open) onClose();
      }}
    >
      <div className="dialog-content">
        <h2 id={titleId} className="dialog-title">
          {entry ? auditPhrase(entry.action, entry.details) : "Entry details"}
        </h2>
        <div className="dialog-body audit-dialog-body">
          {open && entry ? (
            <>
              <dl className="audit-summary">
                <div>
                  <dt>When</dt>
                  <dd>{formatDateTime(entry.created_at)}</dd>
                </div>
                <div>
                  <dt>Who</dt>
                  <dd>
                    <AuditWho entry={entry} />
                  </dd>
                </div>
                <div>
                  <dt>Item</dt>
                  <dd>
                    <AuditItem entry={entry} />
                  </dd>
                </div>
                <div>
                  <dt>Entry number</dt>
                  <dd className="audit-entry-number">{entry.id}</dd>
                </div>
              </dl>
              <h3 className="audit-changed-heading">What changed</h3>
              {rows.length === 0 ? (
                <p className="text-muted">Nothing more was saved for this entry.</p>
              ) : (
                <table className="audit-changes">
                  <thead>
                    <tr>
                      <th scope="col">Field</th>
                      <th scope="col">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => (
                      <tr key={`${row.path}-${index}`}>
                        <th scope="row" className="audit-field" style={{ paddingLeft: `${8 + row.depth * 16}px` }}>
                          {row.path}
                        </th>
                        <td className="audit-value">{row.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <details className="audit-raw">
                <summary>Show raw details</summary>
                <pre tabIndex={0} aria-label="Raw details">
                  {JSON.stringify(entry.details, null, 2)}
                </pre>
              </details>
              <p className="text-small text-muted">Passwords and secret keys are never stored in the log.</p>
            </>
          ) : null}
          {open && !entry && query.isPending ? (
            <div className="audit-loading" aria-busy="true">
              <Skeleton />
              <Skeleton />
              <Skeleton />
            </div>
          ) : null}
          {open && !entry && notFound ? (
            <div className="state-box" role="alert">
              <h2>We could not find that entry.</h2>
              <p className="text-muted">It may have been removed, or the address may be wrong.</p>
            </div>
          ) : null}
          {open && !entry && query.isError && !notFound ? (
            <ErrorState things="this entry" onRetry={() => void query.refetch()} />
          ) : null}
        </div>
        <div className="dialog-footer">
          <Button ref={closeRef} variant="secondary" onClick={onClose}>
            Close details
          </Button>
        </div>
      </div>
    </dialog>
  );
}
