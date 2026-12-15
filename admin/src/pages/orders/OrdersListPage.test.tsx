import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { row } from "../../test/orderFixtures";
import {
  adminSession,
  jsonResponse,
  mockApi,
  renderRoutes,
  resetSupabase,
  type MockRequest,
} from "../../test/utils";
import type { AdminOrderRow } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

function page(items: AdminOrderRow[], total = items.length, pageNumber = 1) {
  return { items, page: pageNumber, page_size: 25, total };
}

const MEMBER_ID = "5b0c1d22-0000-4000-8000-000000000001";
const members = {
  items: [
    { id: MEMBER_ID, username: "ramesh", business_name: "Ramesh Traders" },
    { id: "5b0c1d22-0000-4000-8000-000000000002", username: "sita", business_name: null },
  ],
  page: 1,
  page_size: 100,
  total: 2,
};

let listRequests: MockRequest[];
let memberRequests: MockRequest[];

function serve(handler: (request: MockRequest) => unknown, extra: Record<string, unknown> = {}) {
  listRequests = [];
  memberRequests = [];
  return mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/members": (request: MockRequest) => {
      memberRequests.push(request);
      return members;
    },
    "GET /admin/orders": (request: MockRequest) => {
      listRequests.push(request);
      return handler(request);
    },
    ...extra,
  });
}

const lastQuery = () => new URL(listRequests[listRequests.length - 1].url).searchParams;

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Orders list", () => {
  it("lists orders with the order link, placed time, business, items, total, payment and status", async () => {
    serve(() => page([row()]));
    renderRoutes("/orders");

    const link = await screen.findByRole("link", { name: "ORD/26-27/00001" });
    expect(link).toHaveAttribute("href", "/orders/o1");
    const table = screen.getByRole("table", { name: "Orders" });
    const line = within(table).getByRole("row", { name: /ORD\/26-27\/00001/ });
    expect(within(line).getByText("9 Dec 2026, 4:30 pm")).toBeInTheDocument();
    expect(within(line).getByText("Ramesh Traders")).toHaveAttribute("title", "Ramesh Traders");
    expect(within(line).getByText("2")).toBeInTheDocument();
    expect(within(line).getByText("₹4,914.00")).toBeInTheDocument();
    expect(within(line).getByText("Payment pending")).toBeInTheDocument();
    expect(within(line).getAllByText("Placed").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { level: 1, name: "Orders" })).toBeInTheDocument();
    // The Order column is sticky and the low-priority columns hide on narrow screens.
    expect(within(table).getByRole("columnheader", { name: "Order" })).toHaveClass("col-sticky");
    expect(within(table).getByRole("columnheader", { name: "Items" })).toHaveClass("hide-below-1024");
    expect(within(table).getByRole("columnheader", { name: "Payment" })).toHaveClass("hide-below-1024");
  });

  it("filters by Paid after the order ended and shows both badges and the invoice number", async () => {
    serve(() =>
      page([row({ payment_state: "paid", needs_review: true, status: "cancelled", invoice_number: "INV/26-27/0001" })]),
    );
    renderRoutes("/orders?payment=needs_review");

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    expect(lastQuery().get("payment")).toBe("needs_review");
    const table = screen.getByRole("table", { name: "Orders" });
    const line = within(table).getByRole("row", { name: /ORD\/26-27\/00001/ });
    expect(within(line).getByText("Paid")).toBeInTheDocument();
    expect(within(line).getByText("Paid after the order ended")).toBeInTheDocument();
    expect(within(line).getByText("INV/26-27/0001")).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Invoice" })).toHaveClass("hide-below-1024");
    expect(screen.getByRole("combobox", { name: "Payment" })).toHaveValue("needs_review");
  });

  it("shows None for an order without an invoice and no review badge when nothing needs review", async () => {
    serve(() => page([row()]));
    renderRoutes("/orders");

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    const line = within(screen.getByRole("table", { name: "Orders" })).getByRole("row", { name: /ORD\/26-27\/00001/ });
    expect(within(line).getByText("None")).toHaveClass("text-muted");
    expect(within(line).queryByText("Paid after the order ended")).not.toBeInTheDocument();
  });

  it("lists the payment choices, keeps one in the address and clears it with the other filters", async () => {
    serve(() => page([row()]));
    const { router } = renderRoutes("/orders");
    const user = userEvent.setup();

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    const payment = screen.getByRole("combobox", { name: "Payment" });
    expect(within(payment).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "All payments",
      "Payment pending",
      "Paid",
      "Payment failed",
      "Refunded",
      "Credit · unpaid",
      "Paid after the order ended",
    ]);
    const status = screen.getByRole("combobox", { name: "Status" });
    expect(within(status).getByRole("option", { name: "Pending (Placed or Confirmed)" })).toHaveValue("pending");

    await user.selectOptions(payment, "credit_unpaid");
    await waitFor(() => expect(router.state.location.search).toBe("?payment=credit_unpaid"));
    await waitFor(() => expect(lastQuery().get("payment")).toBe("credit_unpaid"));
    await user.selectOptions(status, "pending");
    await waitFor(() => expect(lastQuery().get("status")).toBe("pending"));
    expect(lastQuery().get("payment")).toBe("credit_unpaid");

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    await waitFor(() => expect(lastQuery().has("payment")).toBe(false));
    expect(lastQuery().has("status")).toBe(false);
  });

  it("ignores a payment value it does not know", async () => {
    serve(() => page([row()]));
    renderRoutes("/orders?payment=bogus");

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    expect(lastQuery().has("payment")).toBe(false);
  });

  it("asks for 25 per page, newest first, and says one order in the singular", async () => {
    serve(() => page([row()]));
    renderRoutes("/orders");

    expect(await screen.findByText("Showing 1–1 of 1 order")).toBeInTheDocument();
    expect(lastQuery().get("page_size")).toBe("25");
    expect(lastQuery().get("sort")).toBe("-placed_at");
    expect(lastQuery().get("page")).toBe("1");
  });

  it("sends exactly the values in the address bar", async () => {
    serve(() => page([row()]));
    renderRoutes(
      `/orders?status=placed&member=${MEMBER_ID}&q=ORD&from=2026-12-01&to=2026-12-10&sort=-total&page=2`,
    );

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    const query = lastQuery();
    expect(query.get("status")).toBe("placed");
    expect(query.get("member_id")).toBe(MEMBER_ID);
    expect(query.get("q")).toBe("ORD");
    expect(query.get("placed_from")).toBe("2026-12-01");
    expect(query.get("placed_to")).toBe("2026-12-10");
    expect(query.get("sort")).toBe("-total");
    expect(query.get("page")).toBe("2");
    expect(query.get("page_size")).toBe("25");
  });

  it("falls back to the defaults for values it does not know", async () => {
    serve(() => page([row()]));
    renderRoutes("/orders?status=bogus&member=not-an-id&from=yesterday&to=2026-13-45&sort=hack&page=-3");

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    const query = lastQuery();
    expect(query.get("status")).toBeNull();
    expect(query.get("member_id")).toBeNull();
    expect(query.get("placed_from")).toBeNull();
    expect(query.get("placed_to")).toBeNull();
    expect(query.get("sort")).toBe("-placed_at");
    expect(query.get("page")).toBe("1");
  });

  it("fills the member select from the members list, All members first", async () => {
    serve(() => page([row()]));
    renderRoutes("/orders");

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    const select = await screen.findByRole("combobox", { name: "Member" });
    await waitFor(() =>
      expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual([
        "All members",
        "Ramesh Traders",
        "sita",
      ]),
    );
    const asked = new URL(memberRequests[0].url).searchParams;
    expect(asked.get("role")).toBe("member");
    expect(asked.get("page_size")).toBe("100");
  });

  it("puts a chosen status and member in the address and asks again", async () => {
    serve(() => page([row()]));
    const { router } = renderRoutes("/orders?page=2");
    const user = userEvent.setup();

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "dispatched");
    await waitFor(() => expect(router.state.location.search).toBe("?status=dispatched"));
    await waitFor(() => expect(lastQuery().get("status")).toBe("dispatched"));

    const memberSelect = await screen.findByRole("combobox", { name: "Member" });
    await waitFor(() => expect(within(memberSelect).getAllByRole("option")).toHaveLength(3));
    await user.selectOptions(memberSelect, MEMBER_ID);
    await waitFor(() => expect(lastQuery().get("member_id")).toBe(MEMBER_ID));
    expect(router.state.location.search).toContain(`member=${MEMBER_ID}`);
  });

  it("puts a chosen date in the address", async () => {
    serve(() => page([row()]));
    const { router } = renderRoutes("/orders");

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    const from = screen.getByLabelText("Placed from");
    expect(from).toHaveAttribute("type", "date");
    expect(screen.getByLabelText("Placed to")).toHaveAttribute("type", "date");
    await userEvent.setup().type(from, "2026-12-01");
    await waitFor(() => expect(router.state.location.search).toBe("?from=2026-12-01"));
    await waitFor(() => expect(lastQuery().get("placed_from")).toBe("2026-12-01"));
  });

  it("shows the reversed range message and sends no request with those dates", async () => {
    serve(() => page([row()]));
    renderRoutes("/orders?from=2026-12-10&to=2026-12-01");

    expect(await screen.findByText("The end date is before the start date.")).toBeInTheDocument();
    // Give a stray request time to happen, then check none carried the dates.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(listRequests.filter((request) => new URL(request.url).searchParams.has("placed_from"))).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Export orders CSV" })).toBeDisabled();
  });

  it("shows the no orders yet copy with no filters", async () => {
    serve(() => page([]));
    renderRoutes("/orders");

    expect(await screen.findByText("No orders yet")).toBeInTheDocument();
    expect(
      screen.getByText("Orders from retailers will appear here as soon as they are placed."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("shows the no match copy with filters and Clear filters resets the address", async () => {
    serve(() => page([]));
    const { router } = renderRoutes("/orders?status=delivered&from=2026-12-01&sort=total");
    const user = userEvent.setup();

    expect(await screen.findByText("No orders match your filters")).toBeInTheDocument();
    expect(screen.getByText("Try different dates, or clear the filters.")).toBeInTheDocument();
    const empty = screen.getByText("No orders match your filters").closest(".state-box") as HTMLElement;
    await user.click(within(empty).getByRole("button", { name: "Clear filters" }));

    await waitFor(() => expect(router.state.location.search).toBe("?sort=total"));
    expect(await screen.findByText("No orders yet")).toBeInTheDocument();
  });

  it("shows five skeleton rows while the first load runs", async () => {
    serve(() => new Promise(() => {}));
    renderRoutes("/orders");

    const table = await screen.findByRole("table", { name: "Orders" });
    expect(table).toHaveAttribute("aria-busy", "true");
    expect(table.querySelectorAll(".skeleton-row")).toHaveLength(5);
  });

  it("shows the error state with a retry that loads again", async () => {
    let fail = true;
    serve(() => (fail ? jsonResponse(500, { detail: "boom" }) : page([row()])));
    renderRoutes("/orders");
    const user = userEvent.setup();

    expect(await screen.findByText("We could not load orders.")).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try loading again" }));
    expect(await screen.findByRole("link", { name: "ORD/26-27/00001" })).toBeInTheDocument();
  });

  it("sorts by total from the column header and keeps it in the address", async () => {
    serve(() => page([row()]));
    const { router } = renderRoutes("/orders");
    const user = userEvent.setup();

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    await user.click(screen.getByRole("button", { name: /Total/ }));
    await waitFor(() => expect(router.state.location.search).toBe("?sort=total"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("total"));
  });
});

describe("Orders CSV export", () => {
  function stubDownload() {
    const create = vi.fn(() => "blob:orders");
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    return { names, revoke };
  }

  it("downloads the matching orders as orders-YYYYMMDD-HHMM.csv and says so", async () => {
    const exports: MockRequest[] = [];
    let release: (() => void) | undefined;
    serve(() => page([row()]), {
      "GET /admin/orders/export.csv": (request: MockRequest) => {
        exports.push(request);
        return new Promise((resolve) => {
          release = () => resolve(new Response("order_no\n", { headers: { "Content-Type": "text/csv" } }));
        });
      },
    });
    const { names, revoke } = stubDownload();
    renderRoutes("/orders?status=placed&payment=paid&q=ORD&from=2026-12-01");
    const user = userEvent.setup();

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    await user.click(screen.getByRole("button", { name: "Export orders CSV" }));
    expect(await screen.findByRole("button", { name: "Preparing…" })).toBeDisabled();
    await waitFor(() => expect(exports).toHaveLength(1));
    const asked = new URL(exports[0].url).searchParams;
    expect(asked.get("status")).toBe("placed");
    expect(asked.get("payment")).toBe("paid");
    expect(asked.get("q")).toBe("ORD");
    expect(asked.get("placed_from")).toBe("2026-12-01");
    expect(asked.has("page")).toBe(false);

    release?.();
    expect(await screen.findByText("Orders CSV downloaded.")).toBeInTheDocument();
    expect(names[0]).toMatch(/^orders-\d{8}-\d{4}\.csv$/);
    expect(revoke).not.toHaveBeenCalled(); // released a moment later (Safari/Firefox downloads)
    await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:orders"), { timeout: 2000 });
    expect(screen.getByRole("button", { name: "Export orders CSV" })).toBeEnabled();
  });

  it("shows the helper line only while a filter is active", async () => {
    serve(() => page([row()]));
    const first = renderRoutes("/orders");
    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    expect(screen.queryByText("Exports only the orders that match your filters.")).not.toBeInTheDocument();
    first.unmount();

    renderRoutes("/orders?status=placed");
    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    expect(screen.getByText("Exports only the orders that match your filters.")).toBeInTheDocument();
  });

  it("says so when the download fails", async () => {
    serve(() => page([row()]), { "GET /admin/orders/export.csv": jsonResponse(404, { detail: "gone" }) });
    stubDownload();
    renderRoutes("/orders");
    const user = userEvent.setup();

    await screen.findByRole("link", { name: "ORD/26-27/00001" });
    await user.click(screen.getByRole("button", { name: "Export orders CSV" }));
    expect(
      await screen.findByText("We could not download the file. Check your internet connection and try again."),
    ).toBeInTheDocument();
  });
});
