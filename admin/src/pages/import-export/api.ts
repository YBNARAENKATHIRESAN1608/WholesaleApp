import { ApiError, apiFetch } from "../../lib/api";

/** One problem the server found in the file. `row` is the spreadsheet row (the header is row 1). */
export interface CsvProblem {
  row: number;
  column: string | null;
  code: string;
  message: string;
  missing?: string[];
  unknown?: string[];
}

export interface CsvWarning {
  row: number;
  column: string | null;
  message: string;
}

/**
 * The CSV columns, in the order the export writes them. `version` is the product's version when
 * the file was downloaded: an existing product is only updated when it has not changed since.
 */
export const CSV_COLUMNS = [
  "sku",
  "name",
  "category_slug",
  "description",
  "unit",
  "pack_size",
  "hsn_code",
  "moq",
  "qty_step",
  "price",
  "mrp",
  "gst_rate",
  "stock_qty",
  "is_active",
  "version",
] as const;

/** One value the import would change. `old` is null for a new product. */
export interface CsvFieldChange {
  field: string;
  old: string | null;
  new: string | null;
}

/** What the import would do to one product, so the owner sees it before importing. */
export interface CsvChange {
  row: number;
  sku: string;
  action: "create" | "update";
  fields: CsvFieldChange[];
}

/** "price 95.00 → 99.00; stock_qty 40 → 50", or "New product: price 50.00, stock_qty 24". */
export function describeChange(change: CsvChange): string {
  const show = (value: string | null) => (value === null || value === "" ? "(blank)" : value);
  if (change.action === "create") {
    return `New product: ${change.fields.map((item) => `${item.field} ${show(item.new)}`).join(", ")}`;
  }
  return change.fields.map((item) => `${item.field} ${show(item.old)} → ${show(item.new)}`).join("; ");
}

/** The answer to a check (dry run) and to an import (Plan 02-05). */
export interface CsvCheckResult {
  valid: boolean;
  errors: CsvProblem[];
  warnings: CsvWarning[];
  summary: { create: number; update: number; unchanged: number };
  truncated: boolean;
  /** Every product the import would add or change, capped at 200 like the problems. */
  changes?: CsvChange[];
  changes_truncated?: boolean;
  applied?: boolean;
}

/**
 * "20261209-1430": the date and time in India, which is what the owner expects on the file. The
 * time keeps two downloads on the same day apart (the server's export_file_name matches it).
 */
export function exportStamp(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}${part("month")}${part("day")}-${part("hour")}${part("minute")}`;
}

/**
 * Download every product as `products-YYYYMMDD-HHMM.csv`. The browser cannot read the server's
 * Content-Disposition, so the panel names the file itself. The temporary address for the file is
 * released right after the click (T-02-47).
 */
export async function downloadProductsCsv(): Promise<void> {
  const res = await apiFetch("/admin/products/export.csv");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = `products-${exportStamp()}.csv`;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    // Safari and Firefox start the download after click() returns; revoking at once can cancel it.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function isResult(body: unknown): body is CsvCheckResult {
  if (typeof body !== "object" || body === null) return false;
  const candidate = body as Partial<CsvCheckResult>;
  return Array.isArray(candidate.errors) && typeof candidate.summary === "object";
}

/**
 * The file goes up as the raw body. The type is always `text/csv`, because Windows can report a
 * `.csv` as `application/vnd.ms-excel` and the server refuses anything else (T-02-46).
 * A refused import (422 `csv_invalid`) is returned as an invalid result, like a check would be.
 */
async function postCsv(file: File, dryRun: boolean): Promise<CsvCheckResult> {
  try {
    const res = await apiFetch(`/admin/products/import?dry_run=${dryRun ? "true" : "false"}`, {
      method: "POST",
      headers: { "Content-Type": "text/csv; charset=utf-8" },
      body: file,
    });
    return (await res.json()) as CsvCheckResult;
  } catch (error) {
    if (error instanceof ApiError && error.status === 422 && error.code === "csv_invalid" && isResult(error.body)) {
      return { ...error.body, valid: false };
    }
    throw error;
  }
}

/** The dry run: reports what an import would do and changes nothing. */
export function checkCsv(file: File): Promise<CsvCheckResult> {
  return postCsv(file, true);
}

/** Checks the file again on the server and applies it all at once, or not at all. */
export function importCsv(file: File): Promise<CsvCheckResult> {
  return postCsv(file, false);
}
