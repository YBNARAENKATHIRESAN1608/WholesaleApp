import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminSession,
  jsonResponse,
  mockApi,
  renderRoutes,
  resetSupabase,
  type MockRequest,
} from "../../test/utils";
import { exportStamp, type CsvCheckResult, type CsvProblem } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const GOOD_CSV = "sku,name,price\nA1,Atta,10\n";

const SEMICOLON_MESSAGE =
  "This file uses semicolons between columns. In Excel choose Save As, then CSV UTF-8 (Comma delimited), and choose that file.";
const TOO_BIG_MESSAGE = "This file is too big. Import up to 5,000 products at a time (2 MB).";

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function result(overrides: Partial<CsvCheckResult> = {}): CsvCheckResult {
  return {
    valid: true,
    errors: [],
    warnings: [],
    summary: { create: 2, update: 1, unchanged: 4 },
    truncated: false,
    ...overrides,
  };
}

function problem(row: number, overrides: Partial<CsvProblem> = {}): CsvProblem {
  return { row, column: "price", code: "invalid_number", message: `Row ${row} has a bad price.`, ...overrides };
}

interface Server {
  imports: MockRequest[];
}

function serve(handlers: Record<string, (request: MockRequest) => Response | unknown> = {}): Server {
  const server: Server = { imports: [] };
  mockApi({
    "GET /admin/session": adminSession,
    "POST /admin/products/import": (request: MockRequest) => {
      server.imports.push(request);
      const apply = new URL(request.url).searchParams.get("dry_run") === "false";
      const handler = handlers[apply ? "apply" : "check"];
      return handler ? handler(request) : apply ? result({ applied: true }) : result();
    },
  });
  return server;
}

function setup() {
  return userEvent.setup({ applyAccept: false });
}

async function open() {
  renderRoutes("/import-export");
  await screen.findByRole("heading", { level: 1, name: "Import / Export" });
}

function fileInput(): HTMLInputElement {
  return screen.getByLabelText("CSV file") as HTMLInputElement;
}

async function choose(user: ReturnType<typeof setup>, file: File) {
  await user.upload(fileInput(), file);
}


/** The toast area is also an alert region, so pick the Callout. */
async function findAlert(): Promise<HTMLElement> {
  return waitFor(() => {
    const found = screen.getAllByRole("alert").find((element) => element.classList.contains("callout"));
    if (!found) throw new Error("No alert Callout yet");
    return found;
  });
}

const csv = (content = GOOD_CSV, name = "products.csv") => new File([content], name, { type: "text/csv" });

describe("Import / Export: export", () => {
  it.each([
    ["2026-12-09T09:00:00Z", "20261209-1430"],
    ["2026-12-09T18:45:00Z", "20261210-0015"], // already the next day in India
    ["2027-03-31T18:29:00Z", "20270331-2359"],
  ])("names a download at %s UTC with the India date and time %s", (utc, stamp) => {
    expect(exportStamp(new Date(utc))).toBe(stamp);
  });

  it("gives two downloads a minute apart different names", () => {
    const first = new Date("2026-12-09T09:00:00Z");
    expect(exportStamp(first)).not.toBe(exportStamp(new Date(first.getTime() + 60_000)));
  });

  it("tells the admin to open the newest file", async () => {
    mockApi({ "GET /admin/session": adminSession });
    await open();
    expect(
      screen.getByText("Each download has the date and time in its name. Open the newest file."),
    ).toBeInTheDocument();
  });

  it("downloads the products as products-YYYYMMDD-HHMM.csv and releases the temporary address", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/products/export.csv": new Response("sku\n", { headers: { "Content-Type": "text/csv" } }),
    });
    const create = vi.fn(() => "blob:products");
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });

    await open();
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Download products CSV" }));

    await waitFor(() => expect(names).toHaveLength(1));
    expect(names[0]).toMatch(/^products-\d{8}-\d{4}\.csv$/);
    // Released a moment after the click, so Safari and Firefox do not cancel the download.
    expect(revoke).not.toHaveBeenCalled();
    await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:products"), { timeout: 2000 });
  });

  it("says so when the download fails", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/products/export.csv": jsonResponse(500, { detail: "boom" }),
    });
    await open();
    await setup().click(screen.getByRole("button", { name: "Download products CSV" }));
    expect(await findAlert()).toBeInTheDocument();
  });
});

describe("Import / Export: choosing a file", () => {
  it("shows the three steps with the current one marked, and the instructions", async () => {
    serve();
    await open();
    const current = document.querySelector("[aria-current='step']");
    expect(current).toHaveTextContent("Choose file");
    expect(screen.getByText("Check file", { selector: "li" })).toBeInTheDocument();
    expect(screen.getByText("If any row has a problem, nothing is imported.")).toBeInTheDocument();
    expect(screen.getByText(/Start from the exported file so the column names match/)).toBeInTheDocument();
    expect(screen.getByText(/Leave the version column as it is/)).toBeInTheDocument();
    expect(screen.getByText(/The columns are: sku, .*is_active, version\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check file" })).not.toBeInTheDocument();
  });

  it("blocks a semicolon file before upload and does not offer Check file", async () => {
    const server = serve();
    await open();
    await choose(setup(), csv("sku;name;price\nA1;Atta;10\n"));

    expect(await findAlert()).toHaveTextContent(SEMICOLON_MESSAGE);
    expect(screen.queryByRole("button", { name: "Check file" })).not.toBeInTheDocument();
    expect(server.imports).toHaveLength(0);
  });

  it("blocks a tab-separated file the same way", async () => {
    serve();
    await open();
    await choose(setup(), csv("sku\tname\nA1\tAtta\n"));
    expect(await findAlert()).toHaveTextContent(SEMICOLON_MESSAGE);
    expect(screen.queryByRole("button", { name: "Check file" })).not.toBeInTheDocument();
  });

  it("blocks a file that is not a .csv", async () => {
    serve();
    await open();
    await choose(setup(), csv(GOOD_CSV, "notes.txt"));
    expect(await findAlert()).toHaveTextContent("Choose a CSV file.");
    expect(screen.queryByRole("button", { name: "Check file" })).not.toBeInTheDocument();
  });

  it("blocks a file over 2 MB", async () => {
    serve();
    await open();
    await choose(setup(), new File([new Uint8Array(3 * 1024 * 1024)], "big.csv", { type: "text/csv" }));
    expect(await findAlert()).toHaveTextContent(TOO_BIG_MESSAGE);
    expect(screen.queryByRole("button", { name: "Check file" })).not.toBeInTheDocument();
  });

  it("shows the file name and size, offers Check file, and removes the file again", async () => {
    serve();
    await open();
    const user = setup();
    await choose(user, csv());

    expect(await screen.findByRole("button", { name: "Check file" })).toBeInTheDocument();
    expect(screen.getByText("products.csv")).toBeInTheDocument();
    expect(screen.getByText("Checking does not change any products.")).toBeInTheDocument();
    expect(document.querySelector("[aria-current='step']")).toHaveTextContent("Check file");

    await user.click(screen.getByRole("button", { name: "Remove file" }));
    expect(screen.queryByText("products.csv")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check file" })).not.toBeInTheDocument();
  });
});

describe("Import / Export: checking", () => {
  it("sends the file as text/csv with dry_run=true", async () => {
    const server = serve();
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));

    await screen.findByText(/File looks good/);
    expect(server.imports).toHaveLength(1);
    const [request] = server.imports;
    expect(request.method).toBe("POST");
    expect(request.url).toContain("dry_run=true");
    expect(request.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(request.body).toBeInstanceOf(File);
  });

  it("lists problems by row, column and reason, with the first-200 line when cut off", async () => {
    serve({
      check: () =>
        result({
          valid: false,
          errors: [problem(2), problem(5, { column: "gst_rate", message: "gst_rate: enter a percent." })],
          truncated: true,
        }),
    });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));

    const alert = await findAlert();
    expect(alert).toHaveTextContent(
      "Nothing was imported. 2 problems found in your file. Fix them and check the file again.",
    );
    const table = screen.getByRole("table", { name: "Problems found in the file" });
    expect(within(table).getByRole("columnheader", { name: "Row" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Column" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Problem" })).toBeInTheDocument();
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[2]).getByText("5")).toBeInTheDocument();
    expect(within(rows[2]).getByText("gst_rate")).toBeInTheDocument();
    expect(within(rows[2]).getByText("gst_rate: enter a percent.")).toBeInTheDocument();
    expect(screen.getByText("Showing the first 200 problems.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Import \d/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose a different file" })).toBeInTheDocument();
  });

  it("shows at most 200 rows even if the server sent more", async () => {
    serve({
      check: () =>
        result({
          valid: false,
          errors: Array.from({ length: 230 }, (_, index) => problem(index + 2)),
          truncated: false,
        }),
    });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));

    const table = await screen.findByRole("table", { name: "Problems found in the file" });
    expect(within(table).getAllByRole("row")).toHaveLength(201);
    expect(screen.getByText("Showing the first 200 problems.")).toBeInTheDocument();
  });

  it("does not show the first-200 line for a short list", async () => {
    serve({ check: () => result({ valid: false, errors: [problem(2)] }) });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    expect(await findAlert()).toHaveTextContent("1 problem found in your file. Fix it");
    expect(screen.queryByText("Showing the first 200 problems.")).not.toBeInTheDocument();
  });

  it("explains a header mismatch with the Missing and Not recognised lists", async () => {
    serve({
      check: () =>
        result({
          valid: false,
          errors: [
            {
              row: 1,
              column: null,
              code: "header_mismatch",
              message: "server wording",
              missing: ["hsn_code", "mrp"],
              unknown: ["colour"],
            },
          ],
        }),
    });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));

    expect(await findAlert()).toHaveTextContent(
      "The column names do not match. Missing: hsn_code, mrp. Not recognised: colour. Start from the exported file.",
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("explains a file that is not UTF-8", async () => {
    serve({
      check: () =>
        result({ valid: false, errors: [{ row: 1, column: null, code: "not_utf8", message: "x" }] }),
    });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    expect(await findAlert()).toHaveTextContent(
      "This file is not saved as UTF-8. In Excel choose Save As, then CSV UTF-8 (Comma delimited).",
    );
  });

  it("explains a file with too many rows, and a 413 from the server", async () => {
    serve({
      check: () =>
        result({ valid: false, errors: [{ row: 1, column: null, code: "too_many_rows", message: "x" }] }),
    });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    expect(await findAlert()).toHaveTextContent(TOO_BIG_MESSAGE);
  });

  it("explains a 413 from the server", async () => {
    serve({ check: () => jsonResponse(413, { detail: "too large", code: "csv_too_large" }) });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    expect(await findAlert()).toHaveTextContent(TOO_BIG_MESSAGE);
    expect(screen.getByRole("button", { name: "Check file" })).toBeEnabled();
  });

  it("shows a valid result with warnings and keeps Import available", async () => {
    serve({
      check: () =>
        result({
          summary: { create: 1, update: 2, unchanged: 0 },
          warnings: [
            { row: 14, column: "hsn_code", message: "902 was changed to 0902." },
            { row: 20, column: null, message: "Something small." },
          ],
        }),
    });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));

    expect(await screen.findByText(/File looks good/)).toHaveTextContent(
      "File looks good. Importing will add 1 new product, update 2 and leave 0 unchanged.",
    );
    expect(screen.getByText("Warnings (these do not stop the import)")).toBeInTheDocument();
    expect(screen.getByText("Row 14, hsn_code: 902 was changed to 0902.")).toBeInTheDocument();
    expect(screen.getByText("Row 20: Something small.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import 3 products" })).toBeEnabled();
    expect(document.querySelector("[aria-current='step']")).toHaveTextContent("Import");
  });

  it("lists every price and stock change, old to new, before the import", async () => {
    serve({
      check: () =>
        result({
          summary: { create: 1, update: 1, unchanged: 3 },
          changes: [
            {
              row: 2,
              sku: "RIC-BAS",
              action: "update",
              fields: [
                { field: "price", old: "95.00", new: "99.00" },
                { field: "stock_qty", old: "40", new: "50" },
              ],
            },
            {
              row: 9,
              sku: "NEW-001",
              action: "create",
              fields: [
                { field: "price", old: null, new: "50.00" },
                { field: "stock_qty", old: null, new: "24" },
              ],
            },
          ],
          changes_truncated: true,
        }),
    });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));

    expect(await screen.findByText("Check these changes before you import")).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(within(table).getByText("RIC-BAS")).toBeInTheDocument();
    expect(within(table).getByText("price 95.00 → 99.00; stock_qty 40 → 50")).toBeInTheDocument();
    expect(within(table).getByText("New product: price 50.00, stock_qty 24")).toBeInTheDocument();
    expect(screen.getByText("Showing the first 200 changes.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import 2 products" })).toBeEnabled();
  });

  it("shows the changed-since-download problem in the problem list", async () => {
    const message =
      "This product was changed in the app after you downloaded the file. Download a fresh file and re-apply your edits.";
    serve({
      check: () =>
        result({
          valid: false,
          errors: [problem(4, { column: "version", code: "changed_since_export", message })],
        }),
    });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText("Check these changes before you import")).not.toBeInTheDocument();
  });

  it("disables Import when nothing would change", async () => {
    serve({ check: () => result({ summary: { create: 0, update: 0, unchanged: 5 } }) });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    expect(await screen.findByRole("button", { name: "Import 0 products" })).toBeDisabled();
  });

  it("says the file could not be checked when the request fails, and lets the admin try again", async () => {
    serve({ check: () => jsonResponse(400, { detail: "nope" }) });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    expect(await findAlert()).toHaveTextContent("We could not check the file.");
    expect(screen.getByRole("button", { name: "Check file" })).toBeEnabled();
  });

  it("goes back to step 1 for a different file", async () => {
    serve();
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    await user.click(await screen.findByRole("button", { name: "Choose a different file" }));
    expect(screen.queryByText(/File looks good/)).not.toBeInTheDocument();
    expect(screen.queryByText("products.csv")).not.toBeInTheDocument();
    expect(document.querySelector("[aria-current='step']")).toHaveTextContent("Choose file");
  });
});

describe("Import / Export: importing", () => {
  it("imports with dry_run=false, shows the finished Callout and a toast, and refreshes products", async () => {
    const server = serve({ apply: () => result({ applied: true, summary: { create: 2, update: 1, unchanged: 0 } }) });
    const { queryClient } = renderRoutes("/import-export");
    await screen.findByRole("heading", { level: 1, name: "Import / Export" });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    await user.click(await screen.findByRole("button", { name: "Import 3 products" }));

    const message = "Import finished. 2 added, 1 updated.";
    await waitFor(() => expect(screen.getAllByText(message)).toHaveLength(2)); // Callout and toast
    expect(server.imports).toHaveLength(2);
    expect(server.imports[1].url).toContain("dry_run=false");
    expect(server.imports[1].headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["products"] });
    expect(screen.getByRole("button", { name: "Import another file" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Import \d/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Import another file" }));
    expect(screen.queryByText(message, { selector: "div" })).not.toBeInTheDocument();
    expect(document.querySelector("[aria-current='step']")).toHaveTextContent("Choose file");
  });

  it("shows the problems when the server refuses the import with a 422", async () => {
    serve({
      apply: () =>
        jsonResponse(422, {
          detail: "The file has problems.",
          code: "csv_invalid",
          valid: false,
          errors: [problem(7, { column: "sku", message: "sku: this SKU is used twice." })],
          warnings: [],
          summary: { create: 0, update: 0, unchanged: 0 },
          truncated: false,
        }),
    });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    await user.click(await screen.findByRole("button", { name: "Import 3 products" }));

    expect(await findAlert()).toHaveTextContent("Nothing was imported. 1 problem found");
    expect(screen.getByText("sku: this SKU is used twice.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Import \d/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Import finished/)).not.toBeInTheDocument();
  });

  it("keeps the checked result and says so when the import request fails", async () => {
    serve({ apply: () => jsonResponse(500, { detail: "boom" }) });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));
    await user.click(await screen.findByRole("button", { name: "Import 3 products" }));
    expect(await findAlert()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import 3 products" })).toBeEnabled();
  });

  it("disables every control while checking and while importing", async () => {
    let releaseCheck: () => void = () => {};
    let releaseApply: () => void = () => {};
    const checkGate = new Promise<void>((resolve) => (releaseCheck = resolve));
    const applyGate = new Promise<void>((resolve) => (releaseApply = resolve));
    mockApi({
      "GET /admin/session": adminSession,
      "POST /admin/products/import": async (request: MockRequest) => {
        if (new URL(request.url).searchParams.get("dry_run") === "false") {
          await applyGate;
          return result({ applied: true });
        }
        await checkGate;
        return result();
      },
    });
    await open();
    const user = setup();
    await choose(user, csv());
    await user.click(await screen.findByRole("button", { name: "Check file" }));

    const checking = await screen.findByRole("button", { name: "Checking…" });
    expect(checking).toBeDisabled();
    expect(screen.getByRole("button", { name: "Choose CSV file" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove file" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Download products CSV" })).toBeDisabled();
    expect(fileInput()).toBeDisabled();
    releaseCheck();

    await user.click(await screen.findByRole("button", { name: "Import 3 products" }));
    const importing = await screen.findByRole("button", { name: "Importing…" });
    expect(importing).toBeDisabled();
    expect(screen.getByRole("button", { name: "Choose a different file" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove file" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Choose CSV file" })).toBeDisabled();
    releaseApply();
    await screen.findByText(/Import finished/, { selector: "div" });
  });
});
