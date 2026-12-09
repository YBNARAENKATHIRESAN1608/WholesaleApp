import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type DragEvent } from "react";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { DataTable, type Column } from "../../components/DataTable";
import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { usePageTitle } from "../../hooks/usePageTitle";
import { ApiError } from "../../lib/api";
import { genericMessage, SAVE_FAILED } from "../../lib/formErrors";
import { productKeys } from "../products/api";
import {
  checkCsv,
  CSV_COLUMNS,
  describeChange,
  downloadProductsCsv,
  importCsv,
  type CsvChange,
  type CsvCheckResult,
  type CsvProblem,
} from "./api";
import { readFirstLine, sniffDelimiter } from "./csvSniff";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SHOWN = 200;

const COPY = {
  tooBig: "This file is too big. Import up to 5,000 products at a time (2 MB).",
  delimiter:
    "This file uses semicolons between columns. In Excel choose Save As, then CSV UTF-8 (Comma delimited), and choose that file.",
  notUtf8: "This file is not saved as UTF-8. In Excel choose Save As, then CSV UTF-8 (Comma delimited).",
  notCsv: "Choose a CSV file. In Excel choose Save As, then CSV UTF-8 (Comma delimited).",
  downloadFailed: "We could not download the file. Check your internet connection and try again.",
  downloadHint: "Each download has the date and time in its name. Open the newest file.",
  checkFailed: "We could not check the file. Nothing was changed. Try again in a moment.",
  importFailed: "We could not import the file. Nothing was changed. Try again in a moment.",
} as const;

const STEPS = ["Choose file", "Check file", "Import"] as const;

const INSTRUCTIONS = [
  "Start from the exported file so the column names match.",
  "In Excel choose Save As, then CSV UTF-8 (Comma delimited).",
  "A SKU that already exists updates that product. A new SKU adds a new product.",
  "If you fill in stock_qty, stock changes and is recorded as a CSV import. Leave it blank to keep the stock as it is.",
  "Leave the version column as it is. If a product was changed in the app after you downloaded the file, download a fresh file and re-apply your edits.",
  "If any row has a problem, nothing is imported.",
  `The columns are: ${CSV_COLUMNS.join(", ")}.`,
];

type Stage = "empty" | "reading" | "ready" | "checking" | "checked" | "importing" | "done";

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** One message for a problem with the whole file, or null when the problems belong to rows. */
function wholeFileMessage(result: CsvCheckResult): string | null {
  const first = result.errors[0];
  if (!first) return null;
  switch (first.code) {
    case "not_utf8":
      return COPY.notUtf8;
    case "semicolon_separated":
      return COPY.delimiter;
    case "too_many_rows":
      return COPY.tooBig;
    case "header_mismatch": {
      const list = (names: string[] | undefined) => (names && names.length > 0 ? names.join(", ") : "none");
      return `The column names do not match. Missing: ${list(first.missing)}. Not recognised: ${list(first.unknown)}. Start from the exported file.`;
    }
    case "empty_file":
    case "unreadable":
      return first.message;
    default:
      return null;
  }
}

/** What the admin reads when the request itself failed (no list of problems to show). */
function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status === 413) return COPY.tooBig;
  const message = genericMessage(error);
  return message === SAVE_FAILED ? fallback : message;
}

interface ProblemRow extends CsvProblem {
  id: string;
}

const PROBLEM_COLUMNS: Column<ProblemRow>[] = [
  { key: "row", header: "Row", render: (problem) => String(problem.row) },
  { key: "column", header: "Column" },
  { key: "message", header: "Problem", render: (problem) => <span className="import-problem">{problem.message}</span> },
];

interface ChangeRow extends CsvChange {
  id: string;
}

const CHANGE_COLUMNS: Column<ChangeRow>[] = [
  { key: "row", header: "Row", render: (change) => String(change.row) },
  { key: "sku", header: "SKU" },
  { key: "fields", header: "Change", render: (change) => <span className="import-problem">{describeChange(change)}</span> },
];

/** Export every product, and import a CSV in three steps: choose, check (changes nothing), import. */
export function ImportExportPage() {
  usePageTitle("Import / Export");
  const queryClient = useQueryClient();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  /** Only the latest chosen file may finish reading: a slow read must not undo a newer choice. */
  const pickToken = useRef(0);

  const [file, setFile] = useState<File | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("empty");
  const [result, setResult] = useState<CsvCheckResult | null>(null);
  const [finished, setFinished] = useState<{ added: number; updated: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadFailure, setDownloadFailure] = useState<string | null>(null);

  const busy = stage === "checking" || stage === "importing";

  function clear() {
    pickToken.current += 1;
    setFile(null);
    setFileProblem(null);
    setResult(null);
    setFinished(null);
    setFailure(null);
    setStage("empty");
    if (inputRef.current) inputRef.current.value = "";
  }

  async function selectFile(candidate: File | undefined) {
    if (busy || !candidate) return;
    const token = ++pickToken.current;
    setResult(null);
    setFinished(null);
    setFailure(null);
    setFile(candidate);
    if (!/\.csv$/i.test(candidate.name)) {
      setFileProblem(COPY.notCsv);
      setStage("empty");
      return;
    }
    if (candidate.size > MAX_BYTES) {
      setFileProblem(COPY.tooBig);
      setStage("empty");
      return;
    }
    setFileProblem(null);
    setStage("reading");
    let firstLine = "";
    try {
      firstLine = await readFirstLine(candidate);
    } catch {
      // The browser could not read it; the server's own check will say what is wrong.
    }
    if (token !== pickToken.current) return;
    if (sniffDelimiter(firstLine) !== "comma") {
      setFileProblem(COPY.delimiter);
      setStage("empty");
      return;
    }
    setStage("ready");
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    void selectFile(event.dataTransfer.files[0]);
  }

  function chooseDifferent() {
    clear();
    inputRef.current?.click();
  }

  async function download() {
    setDownloadFailure(null);
    setDownloading(true);
    try {
      await downloadProductsCsv();
    } catch (error) {
      const message = genericMessage(error);
      setDownloadFailure(message === SAVE_FAILED ? COPY.downloadFailed : message);
    } finally {
      setDownloading(false);
    }
  }

  async function check() {
    if (!file || busy) return;
    setFailure(null);
    setStage("checking");
    try {
      setResult(await checkCsv(file));
      setStage("checked");
    } catch (error) {
      setFailure(failureMessage(error, COPY.checkFailed));
      setStage("ready");
    }
  }

  async function runImport() {
    if (!file || busy) return;
    setFailure(null);
    setStage("importing");
    try {
      const outcome = await importCsv(file);
      if (!outcome.valid) {
        // The server found a new problem when it checked the file again: show it like a check would.
        setResult(outcome);
        setStage("checked");
        return;
      }
      void queryClient.invalidateQueries({ queryKey: productKeys.all });
      const summary = { added: outcome.summary.create, updated: outcome.summary.update };
      setFinished(summary);
      setStage("done");
      toast.success(`Import finished. ${summary.added} added, ${summary.updated} updated.`);
    } catch (error) {
      setFailure(failureMessage(error, COPY.importFailed));
      setStage("checked");
    }
  }

  const currentStep =
    stage === "done" || stage === "importing" || (stage === "checked" && result?.valid)
      ? 3
      : stage === "ready" || stage === "checking"
        ? 2
        : 1;

  const problems: ProblemRow[] = (result?.errors ?? [])
    .slice(0, MAX_SHOWN)
    .map((problem, index) => ({ ...problem, id: `${problem.row}-${problem.column ?? ""}-${index}` }));
  const wholeFile = result && !result.valid ? wholeFileMessage(result) : null;
  const toImport = result ? result.summary.create + result.summary.update : 0;
  const changes: ChangeRow[] = (result?.changes ?? [])
    .slice(0, MAX_SHOWN)
    .map((change) => ({ ...change, id: `${change.row}-${change.sku}` }));

  return (
    <div className="page-content import-page">
      <PageHeader title="Import / Export" />

      <section className="card import-card" aria-labelledby="export-title">
        <h2 id="export-title">Export products</h2>
        <p>
          Download every product as a CSV file you can open in Excel. You can edit it and import it back.
        </p>
        {downloadFailure ? (
          <Callout tone="danger" role="alert">
            {downloadFailure}
          </Callout>
        ) : null}
        <div className="import-actions">
          <Button
            variant="secondary"
            icon="download"
            pending={downloading}
            pendingLabel="Preparing…"
            disabled={busy}
            onClick={() => void download()}
          >
            Download products CSV
          </Button>
        </div>
        <p className="text-small text-muted">{COPY.downloadHint}</p>
      </section>

      <section className="card import-card" aria-labelledby="import-title">
        <h2 id="import-title">Import products</h2>

        <ol className="import-steps" aria-label="Import steps">
          {STEPS.map((label, index) => {
            const number = index + 1;
            const current = number === currentStep;
            return (
              <li
                key={label}
                className={current ? "import-step import-step-current" : "import-step"}
                aria-current={current ? "step" : undefined}
              >
                <span className="import-step-number" aria-hidden="true">
                  {number}
                </span>{" "}
                {label}
              </li>
            );
          })}
        </ol>

        <ul className="import-instructions">
          {INSTRUCTIONS.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>

        {stage === "done" && finished ? (
          <>
            <Callout tone="success" role="status">
              Import finished. {finished.added} added, {finished.updated} updated.
            </Callout>
            <div className="import-actions">
              <Button variant="secondary" onClick={clear}>
                Import another file
              </Button>
            </div>
          </>
        ) : (
          <>
            <div
              className={dragging ? "import-drop import-drop-active" : "import-drop"}
              onDragOver={(event) => {
                if (busy) return;
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".csv,text/csv"
                className="visually-hidden"
                tabIndex={-1}
                aria-label="CSV file"
                disabled={busy}
                onChange={(event) => void selectFile(event.target.files?.[0])}
              />
              <Button variant="secondary" icon="upload" disabled={busy} onClick={() => inputRef.current?.click()}>
                Choose CSV file
              </Button>
              <p className="text-muted">or drop a CSV file here</p>
              {file ? (
                <p className="import-file">
                  <span className="import-file-name" title={file.name}>
                    {file.name}
                  </span>{" "}
                  <span className="text-muted">({formatBytes(file.size)})</span>{" "}
                  <Button variant="text" disabled={busy} onClick={clear}>
                    Remove file
                  </Button>
                </p>
              ) : null}
            </div>

            {fileProblem ? (
              <Callout tone="danger" role="alert">
                {fileProblem}
              </Callout>
            ) : null}
            {failure ? (
              <Callout tone="danger" role="alert">
                {failure}
              </Callout>
            ) : null}

            {!fileProblem && (stage === "ready" || stage === "checking") ? (
              <div className="import-actions">
                <Button pending={stage === "checking"} pendingLabel="Checking…" onClick={() => void check()}>
                  Check file
                </Button>
                <span className="text-muted">Checking does not change any products.</span>
              </div>
            ) : null}

            {stage === "checked" && result && !result.valid ? (
              <div className="import-result">
                <Callout tone="danger" role="alert">
                  {wholeFile ??
                    `Nothing was imported. ${result.errors.length} ${plural(result.errors.length, "problem", "problems")} found in your file. Fix ${plural(result.errors.length, "it", "them")} and check the file again.`}
                </Callout>
                {wholeFile ? null : (
                  <div className="import-errors">
                    <DataTable
                      columns={PROBLEM_COLUMNS}
                      rows={problems}
                      getRowKey={(problem) => problem.id}
                      sort=""
                      onSortChange={() => {}}
                      caption="Problems found in the file"
                    />
                    {result.truncated || result.errors.length > MAX_SHOWN ? (
                      <p className="text-muted">Showing the first 200 problems.</p>
                    ) : null}
                  </div>
                )}
                <div className="import-actions">
                  <Button onClick={chooseDifferent}>Choose a different file</Button>
                </div>
              </div>
            ) : null}

            {(stage === "checked" || stage === "importing") && result?.valid ? (
              <div className="import-result">
                <Callout tone="success" role="status">
                  File looks good. Importing will add {result.summary.create} new{" "}
                  {plural(result.summary.create, "product", "products")}, update {result.summary.update} and leave{" "}
                  {result.summary.unchanged} unchanged.
                </Callout>
                {changes.length > 0 ? (
                  <div className="import-errors import-changes">
                    <p className="import-warnings-title">Check these changes before you import</p>
                    <DataTable
                      columns={CHANGE_COLUMNS}
                      rows={changes}
                      getRowKey={(change) => change.id}
                      sort=""
                      onSortChange={() => {}}
                      caption="Changes the import will make"
                    />
                    {result.changes_truncated || (result.changes?.length ?? 0) > MAX_SHOWN ? (
                      <p className="text-muted">Showing the first 200 changes.</p>
                    ) : null}
                  </div>
                ) : null}
                {result.warnings.length > 0 ? (
                  <Callout tone="warning" role="note">
                    <p className="import-warnings-title">Warnings (these do not stop the import)</p>
                    <ul className="import-warnings">
                      {result.warnings.map((warning, index) => (
                        <li key={`${warning.row}-${warning.column ?? ""}-${index}`}>
                          Row {warning.row}
                          {warning.column ? `, ${warning.column}` : ""}: {warning.message}
                        </li>
                      ))}
                    </ul>
                  </Callout>
                ) : null}
                <div className="import-actions">
                  <Button
                    pending={stage === "importing"}
                    pendingLabel="Importing…"
                    disabled={toImport === 0}
                    onClick={() => void runImport()}
                  >
                    {`Import ${toImport} ${plural(toImport, "product", "products")}`}
                  </Button>
                  <Button variant="secondary" disabled={busy} onClick={chooseDifferent}>
                    Choose a different file
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
