import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adminSession, jsonResponse, mockApi, renderRoutes, resetSupabase, type MockRequest } from "../../test/utils";
import { order, row } from "../../test/orderFixtures";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Order detail: tracer", () => {
  it("opens an order from the list and confirms it after asking first", async () => {
    const posts: MockRequest[] = [];
    let current = order();
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/members": { items: [], page: 1, page_size: 100, total: 0 },
      "GET /admin/orders": { items: [row()], page: 1, page_size: 25, total: 1 },
      "GET /admin/orders/o1": () => current,
      "POST /admin/orders/o1/status": (request: MockRequest) => {
        posts.push(request);
        current = order({
          status: "confirmed",
          confirmed_at: "2026-12-09T12:00:00Z",
          allowed_next: ["packed", "cancelled"],
        });
        return current;
      },
    });
    renderRoutes("/orders");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("link", { name: "ORD/26-27/00001" }));
    expect(await screen.findByRole("heading", { level: 1, name: /ORD\/26-27\/00001/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Confirm order" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm order ORD/26-27/00001?" });
    expect(
      within(dialog).getByText("Ramesh Traders will get a notification that the shop has confirmed their order."),
    ).toBeInTheDocument();
    expect(posts).toHaveLength(0); // nothing is sent until the dialog is confirmed
    await user.click(within(dialog).getByRole("button", { name: "Confirm order" }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({ status: "confirmed" });
    expect(await screen.findByText("Order ORD/26-27/00001 is now Confirmed.")).toBeInTheDocument();
    // The next buttons come from the answer's allowed_next.
    expect(await screen.findByRole("button", { name: "Mark order packed" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm order" })).not.toBeInTheDocument();
  });
});

function serveOrder(
  initial = order(),
  extra: Record<string, unknown> = {},
): { posts: MockRequest[]; counterReads: () => number; set: (next: ReturnType<typeof order>) => void } {
  const posts: MockRequest[] = [];
  let current = initial;
  let counters = 0;
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/counters": () => {
      counters += 1;
      return { placed_orders: 1, pending_requests: 0 };
    },
    "GET /admin/orders/o1": () => current,
    ...extra,
  });
  return {
    posts,
    counterReads: () => counters,
    set: (next) => {
      current = next;
    },
  };
}

describe("Order detail: cards", () => {
  it("shows items, totals, delivery, retailer and payment from the saved order", async () => {
    serveOrder(order({ notes: "x".repeat(500) }));
    renderRoutes("/orders/o1");

    expect(await screen.findByRole("heading", { level: 2, name: "Items" })).toBeInTheDocument();
    const items = screen.getByRole("table", { name: "Items in order ORD/26-27/00001" });
    expect(within(items).getByText("Basmati rice 5 kg")).toBeInTheDocument();
    expect(within(items).getByText("RICE-5 · bag")).toBeInTheDocument();
    expect(within(items).getByText("5%")).toBeInTheDocument();
    expect(within(items).getAllByText("₹4,914.00")).toHaveLength(2); // line total and Total
    expect(within(items).getByText("₹4,680.00")).toBeInTheDocument(); // subtotal
    expect(within(items).getByText("₹234.00")).toBeInTheDocument(); // GST

    const delivery = screen.getByRole("heading", { level: 2, name: "Delivery" }).closest("section") as HTMLElement;
    expect(within(delivery).getByText(/12 Market Road/)).toHaveTextContent("12 Market Road Chennai 600001");
    // A long note wraps inside the card rather than widening it.
    expect(within(delivery).getByText("x".repeat(500))).toHaveClass("order-wrap");
    expect(within(delivery).getByText(/^Placed 9 Dec 2026, 4:30 pm$/)).toBeInTheDocument();

    const retailer = screen.getByRole("heading", { level: 2, name: "Retailer" }).closest("section") as HTMLElement;
    expect(within(retailer).getByText("Ramesh Traders")).toBeInTheDocument();
    expect(within(retailer).getByRole("link", { name: "9876543210" })).toHaveAttribute("href", "tel:9876543210");
    expect(within(retailer).getByRole("link", { name: "View retailer" })).toHaveAttribute("href", "/members/m1");

    const payment = screen.getByRole("heading", { level: 2, name: "Payment" }).closest("section") as HTMLElement;
    expect(within(payment).getByText("Online")).toBeInTheDocument();
    expect(within(payment).getByText("Payment pending")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to orders" })).toHaveAttribute("href", "/orders");
  });

  it("says No notes. when the order has none", async () => {
    serveOrder(order({ notes: null }));
    renderRoutes("/orders/o1");
    expect(await screen.findByText("No notes.")).toBeInTheDocument();
  });

  it("shows only the buttons the server allows, with the primary move first", async () => {
    serveOrder(order({ status: "packed", allowed_next: ["dispatched"] }));
    renderRoutes("/orders/o1");

    expect(await screen.findByRole("button", { name: "Mark order dispatched" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel order" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm order" })).not.toBeInTheDocument();
  });

  it("shows Not yet for steps without a time and a check for the done ones", async () => {
    serveOrder(order({ status: "confirmed", confirmed_at: "2026-12-09T12:00:00Z", allowed_next: ["packed"] }));
    renderRoutes("/orders/o1");

    const timeline = await screen.findByRole("list", { name: "Order progress" });
    const steps = within(timeline).getAllByRole("listitem");
    expect(steps.map((step) => step.querySelector(".timeline-label")?.textContent)).toEqual([
      "Placed",
      "Confirmed",
      "Packed",
      "Dispatched",
      "Delivered",
    ]);
    expect(within(steps[1]).getByText("9 Dec 2026, 5:30 pm")).toBeInTheDocument();
    expect(within(steps[2]).getByText("Not yet")).toBeInTheDocument();
  });

  it("uses the agreed dialog copy for each forward move", async () => {
    const cases: Array<[string, string, string, string, string]> = [
      ["confirmed", "packed", "Mark order packed", "Mark order ORD/26-27/00001 as packed?", "Ramesh Traders will get a notification."],
      [
        "packed",
        "dispatched",
        "Mark order dispatched",
        "Mark order ORD/26-27/00001 as dispatched?",
        "Ramesh Traders will get a notification that the order is on its way.",
      ],
      [
        "dispatched",
        "delivered",
        "Mark order delivered",
        "Mark order ORD/26-27/00001 as delivered?",
        "This is the last step. The status cannot be changed afterwards.",
      ],
    ];
    for (const [status, next, button, title, body] of cases) {
      serveOrder(order({ status: status as "packed", allowed_next: [next] }));
      const view = renderRoutes("/orders/o1");
      await userEvent.setup().click(await screen.findByRole("button", { name: button }));
      const dialog = await screen.findByRole("dialog", { name: title });
      expect(within(dialog).getByText(body)).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: button })).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: /^Keep status as / })).toBeInTheDocument();
      view.unmount();
    }
  });
});

describe("Order detail: cancel, conflict, failure, final and missing", () => {
  it("asks before cancelling with the destructive copy and focuses Keep order first", async () => {
    const state = serveOrder();
    renderRoutes("/orders/o1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Cancel order" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel order ORD/26-27/00001?" });
    expect(
      within(dialog).getByText(
        "The stock goes back on the shelf and Ramesh Traders is told the order was cancelled. This cannot be undone.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Keep order" })).toHaveFocus();
    expect(state.posts).toHaveLength(0);
  });

  it("refetches the counters at once after a status change", async () => {
    const state = serveOrder(order(), {
      "POST /admin/orders/o1/status": () => order({ status: "confirmed", allowed_next: ["packed"] }),
    });
    renderRoutes("/orders/o1");
    const user = userEvent.setup();

    await screen.findByRole("button", { name: "Confirm order" });
    await waitFor(() => expect(state.counterReads()).toBe(1));
    await user.click(screen.getByRole("button", { name: "Confirm order" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Confirm order" }));
    await waitFor(() => expect(state.counterReads()).toBe(2));
  });

  it("shows the changed-elsewhere Callout on 409 and keeps the buttons off until Reload order", async () => {
    const state = serveOrder(order(), {
      "POST /admin/orders/o1/status": jsonResponse(409, {
        detail: "This order cannot be changed that way now",
        code: "invalid_transition",
      }),
    });
    renderRoutes("/orders/o1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Confirm order" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Confirm order" }));

    const callout = await screen.findByText(
      "This order was changed by someone else. Reload to see the latest status.",
    );
    expect(callout.closest(".callout-danger")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Confirm order" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel order" })).toBeDisabled();

    // Someone else already confirmed it; reloading shows the latest status and unlocks the buttons.
    state.set(order({ status: "confirmed", confirmed_at: "2026-12-09T12:00:00Z", allowed_next: ["packed", "cancelled"] }));
    await user.click(screen.getByRole("button", { name: "Reload order" }));
    expect(await screen.findByRole("button", { name: "Mark order packed" })).toBeEnabled();
    expect(
      screen.queryByText("This order was changed by someone else. Reload to see the latest status."),
    ).not.toBeInTheDocument();
  });

  it("keeps the dialog open with the mapped message on a 502 and changes nothing", async () => {
    serveOrder(order(), { "POST /admin/orders/o1/status": jsonResponse(502, { detail: "bad gateway" }) });
    renderRoutes("/orders/o1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Confirm order" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm order ORD/26-27/00001?" });
    await user.click(within(dialog).getByRole("button", { name: "Confirm order" }));

    expect(
      await within(dialog).findByText("The sign-in service is not responding. Nothing was changed. Try again in a minute."),
    ).toBeInTheDocument();
    expect(dialog).toHaveAttribute("open");
    expect(screen.queryByText(/is now Confirmed/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Confirm order" })).toBeEnabled();
  });

  it("keeps the dialog open with the network message when the server cannot be reached", async () => {
    serveOrder(order(), {
      "POST /admin/orders/o1/status": () => {
        throw new TypeError("Failed to fetch");
      },
    });
    renderRoutes("/orders/o1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Confirm order" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Confirm order" }));

    expect(
      await within(dialog).findByText("Cannot reach the server. Check your internet connection and try again."),
    ).toBeInTheDocument();
    expect(dialog).toHaveAttribute("open");
  });

  it("shows no buttons and the finished line for a delivered or cancelled order", async () => {
    serveOrder(order({ status: "delivered", delivered_at: "2026-12-10T10:00:00Z", allowed_next: [] }));
    const first = renderRoutes("/orders/o1");
    expect(await screen.findByText("This order is finished. Its status cannot change.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /order$|packed|dispatched|delivered/ })).not.toBeInTheDocument();
    first.unmount();

    serveOrder(order({ status: "cancelled", cancelled_at: "2026-12-10T10:00:00Z", allowed_next: [] }));
    renderRoutes("/orders/o1");
    expect(await screen.findByText("This order is finished. Its status cannot change.")).toBeInTheDocument();
    const timeline = screen.getByRole("list", { name: "Order progress" });
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(1);
    expect(within(timeline).getByText("Cancelled · 10 Dec 2026, 3:30 pm")).toBeInTheDocument();
  });

  it("shows the not found message and a way back on a 404", async () => {
    serveOrder(order(), { "GET /admin/orders/o1": jsonResponse(404, { detail: "Not found", code: "not_found" }) });
    renderRoutes("/orders/o1");

    expect(await screen.findByText("That order no longer exists. Go back to the list.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to orders" })).toHaveAttribute("href", "/orders");
  });

  it("shows the load error with a retry on any other failure", async () => {
    serveOrder(order(), { "GET /admin/orders/o1": jsonResponse(500, { detail: "boom" }) });
    renderRoutes("/orders/o1");
    expect(await screen.findByText("We could not load this order.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try loading again" })).toBeInTheDocument();
  });

  it("shows skeleton blocks in the cards while the order loads", async () => {
    serveOrder(order(), { "GET /admin/orders/o1": () => new Promise(() => {}) });
    renderRoutes("/orders/o1");
    await screen.findByRole("heading", { level: 1, name: "Order" });
    expect(document.querySelectorAll(".order-card .skeleton").length).toBeGreaterThan(4);
  });

  it("hides the buttons and says to reload when the server sends no allowed_next", async () => {
    const answer = { ...order() } as Partial<ReturnType<typeof order>>;
    delete answer.allowed_next;
    serveOrder(answer as ReturnType<typeof order>);
    renderRoutes("/orders/o1");

    expect(await screen.findByText("Reload the page to update this order.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm order" })).not.toBeInTheDocument();
  });
});
