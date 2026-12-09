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
import type { ProductDetailAdminOut, StockMovementOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const PRODUCT: ProductDetailAdminOut = {
  id: "p9",
  sku: "ATTA-5",
  name: "Whole wheat atta 5 kg",
  category_id: "c1",
  category_name: "Flour",
  parent_category_name: "Grains",
  unit: "pack",
  pack_size: null,
  icon: null,
  price: "1234.50",
  mrp: null,
  gst_rate: "5.00",
  moq: 10,
  qty_step: 5,
  stock_qty: 45,
  stock_status: "in_stock",
  is_active: true,
  thumb_url: null,
  updated_at: "2026-12-09T11:00:00Z",
  description: null,
  hsn_code: null,
  images: [],
};

function movement(overrides: Partial<StockMovementOut> = {}): StockMovementOut {
  return {
    id: "m1",
    created_at: "2026-12-09T11:00:00Z", // 4:30 pm in India
    change: 50,
    stock_after: 50,
    reason: "new_delivery",
    note: null,
    actor_username: "owner",
    ...overrides,
  };
}

const settings = { low_stock_threshold: 10 };

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function serve(movements: (request: MockRequest) => Response | unknown) {
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/categories": [],
    "GET /admin/settings": settings,
    "GET /admin/products/p9": PRODUCT,
    "GET /admin/products/p9/stock-movements": movements,
  });
  renderRoutes("/products/p9");
}

const card = async () => within(await screen.findByRole("region", { name: "Stock history" }));

describe("Stock history", () => {
  it("lists each change with when, a signed change, stock after, the reason, the note and who", async () => {
    serve(() => ({
      items: [
        movement({ id: "m1", change: 50, stock_after: 50, reason: "new_delivery", note: "Invoice 88" }),
        movement({
          id: "m2",
          created_at: "2026-12-08T09:00:00Z",
          change: -5,
          stock_after: 45,
          reason: "count_correction",
          actor_username: "staff1",
        }),
        movement({ id: "m3", change: 1, stock_after: 46, reason: "csv_import" }),
        movement({ id: "m4", change: -1, stock_after: 45, reason: "order_cancelled" }),
        movement({ id: "m5", change: 2, stock_after: 47, reason: "seed" }),
        movement({ id: "m6", change: 3, stock_after: 50, reason: "admin_set" }),
        movement({ id: "m7", change: -3, stock_after: 47, reason: "order_placed" }),
        movement({ id: "m8", change: -2, stock_after: 45, reason: "damaged" }),
        movement({ id: "m9", change: 4, stock_after: 49, reason: "returned" }),
        movement({ id: "m10", change: 6, stock_after: 55, reason: "other" }),
        movement({ id: "m11", change: -6, stock_after: 49, reason: "adjustment" }),
      ],
      page: 1,
      page_size: 10,
      total: 11,
    }));
    const history = await card();
    await waitFor(() => expect(history.getByText("+50")).toBeInTheDocument());

    expect(history.getByText("+50")).toHaveClass("change-up");
    const minus = history.getByText("−5");
    expect(minus).toHaveClass("change-down");
    expect(history.getAllByText("9 Dec 2026, 4:30 pm").length).toBeGreaterThan(0);
    expect(history.getByText("8 Dec 2026, 2:30 pm")).toBeInTheDocument();
    for (const label of [
      "New delivery received",
      "Stock count correction",
      "CSV import",
      "Order cancelled",
      "Demo data",
      "Set by admin",
      "Order placed",
      "Damaged or expired",
      "Returned by a retailer",
      "Other",
      "Adjustment",
    ]) {
      expect(history.getByText(label)).toBeInTheDocument();
    }
    const note = history.getByText("Invoice 88");
    expect(note).toHaveAttribute("title", "Invoice 88");
    expect(history.getByText("staff1")).toBeInTheDocument();
    for (const header of ["When", "Change", "Stock after", "Reason", "Note", "By"]) {
      expect(history.getByRole("columnheader", { name: header })).toBeInTheDocument();
    }
  });

  it("shows ten to a page and asks the server for the next page", async () => {
    const asked: string[] = [];
    serve((request) => {
      asked.push(new URL(request.url).search);
      const page = Number(new URL(request.url).searchParams.get("page"));
      return { items: [movement({ id: `m${page}`, stock_after: 100 + page })], page, page_size: 10, total: 25 };
    });
    const user = userEvent.setup();
    const history = await card();
    await waitFor(() => expect(history.getByText("Showing 1–10 of 25 changes")).toBeInTheDocument());
    expect(asked[0]).toContain("page=1");
    expect(asked[0]).toContain("page_size=10");

    await user.click(history.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(history.getByText("102")).toBeInTheDocument());
    expect(asked.some((search) => search.includes("page=2"))).toBe(true);
    expect(history.getByText("Page 2 of 3")).toBeInTheDocument();
  });

  it("keeps a 500-character note in a three-line cell with the full text in its title", async () => {
    const long = "Supplier note. ".repeat(34).slice(0, 500);
    serve(() => ({ items: [movement({ note: long })], page: 1, page_size: 10, total: 1 }));
    const history = await card();
    const cell = await waitFor(() => {
      const found = history.getByTitle(long);
      expect(found).toBeInTheDocument();
      return found;
    });
    expect(cell).toHaveClass("cell-note");
    expect(cell.title).toHaveLength(500);
  });

  it("says so when nothing has changed yet", async () => {
    serve(() => ({ items: [], page: 1, page_size: 10, total: 0 }));
    const history = await card();
    expect(await history.findByText("No stock changes yet")).toBeInTheDocument();
    expect(history.getByText("Changes you make with Adjust stock will be listed here.")).toBeInTheDocument();
  });

  it("shows three skeleton rows while it loads", async () => {
    serve(() => new Promise(() => undefined));
    const history = await card();
    await waitFor(() => expect(history.getByRole("table")).toHaveAttribute("aria-busy", "true"));
    expect(document.querySelectorAll(".history-card .skeleton-row")).toHaveLength(3);
  });

  it("shows a small error with Try loading again inside the card, and loads on retry", async () => {
    let fail = true;
    serve(() =>
      fail
        ? jsonResponse(500, { detail: "boom" })
        : { items: [movement({ change: 7, stock_after: 52 })], page: 1, page_size: 10, total: 1 },
    );
    const user = userEvent.setup();
    const history = await card();
    expect(await history.findByText("We could not load stock history.")).toBeInTheDocument();

    fail = false;
    await user.click(history.getByRole("button", { name: "Try loading again" }));
    expect(await history.findByText("+7")).toBeInTheDocument();
    expect(history.queryByText("We could not load stock history.")).not.toBeInTheDocument();
  });
});
