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
    expect(within(payment).getByText("Online (Razorpay)")).toBeInTheDocument();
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

function paymentOf(overrides: Partial<NonNullable<ReturnType<typeof order>["payment"]>> = {}) {
  return {
    id: "p1",
    provider: "razorpay" as const,
    status: "pending",
    amount: "4914.00",
    currency: "INR",
    razorpay_payment_id: null,
    failure_reason: null,
    attempts: 1,
    note: null,
    paid_at: null,
    refunded_at: null,
    ...overrides,
  };
}

function paymentSection() {
  return screen.getByRole("heading", { level: 2, name: "Payment" }).closest("section") as HTMLElement;
}

describe("Order detail: payment card", () => {
  it("shows On credit, the Credit · unpaid badge and no Razorpay row for an unpaid credit order", async () => {
    serveOrder(order({ payment_method: "credit", payment_state: "credit_unpaid", payment: null }));
    renderRoutes("/orders/o1");

    await screen.findByRole("heading", { level: 2, name: "Payment" });
    const payment = paymentSection();
    expect(within(payment).getByText("On credit")).toBeInTheDocument();
    expect(within(payment).getByText("Credit · unpaid")).toBeInTheDocument();
    expect(within(payment).getByText("₹4,914.00")).toBeInTheDocument();
    expect(within(payment).queryByText("Razorpay payment ID")).not.toBeInTheDocument();
    expect(within(payment).queryByText("Paid on")).not.toBeInTheDocument();
  });

  it("shows the paid time and the selectable Razorpay payment ID for a paid online order", async () => {
    serveOrder(
      order({
        payment_state: "paid",
        payment_status: "paid",
        paid_at: "2026-12-09T12:00:00Z",
        payment: paymentOf({ status: "paid", razorpay_payment_id: "pay_Abc123", paid_at: "2026-12-09T12:00:00Z" }),
      }),
    );
    renderRoutes("/orders/o1");

    await screen.findByRole("heading", { level: 2, name: "Payment" });
    const payment = paymentSection();
    expect(within(payment).getByText("Online (Razorpay)")).toBeInTheDocument();
    expect(within(payment).getByText("Paid")).toBeInTheDocument();
    expect(within(payment).getByText("Paid on")).toBeInTheDocument();
    expect(within(payment).getByText("9 Dec 2026, 5:30 pm")).toBeInTheDocument();
    expect(within(payment).getByText("pay_Abc123")).toHaveClass("payment-id");
    expect(within(payment).queryByText("Last failure")).not.toBeInTheDocument();
  });

  it("shows a failure as plain text, Attempts from two, and the failed help line", async () => {
    serveOrder(
      order({
        payment_state: "failed",
        payment: paymentOf({ status: "failed", failure_reason: "<b>x</b>", attempts: 3 }),
      }),
    );
    renderRoutes("/orders/o1");

    await screen.findByRole("heading", { level: 2, name: "Payment" });
    const payment = paymentSection();
    expect(within(payment).getByText("Payment failed")).toBeInTheDocument();
    expect(within(payment).getByText("Last failure")).toBeInTheDocument();
    // Markup in the saved text appears literally and creates no element.
    expect(within(payment).getByText("<b>x</b>")).toBeInTheDocument();
    expect(payment.querySelector("b")).toBeNull();
    expect(within(payment).getByText("Attempts")).toBeInTheDocument();
    expect(within(payment).getByText("3")).toBeInTheDocument();
    expect(within(payment).getByText("The retailer's last payment failed.")).toBeInTheDocument();
  });

  it("hides Attempts for a single attempt and shows the note as plain text", async () => {
    serveOrder(
      order({
        payment_state: "failed",
        payment: paymentOf({ status: "failed", failure_reason: "The bank declined the payment.", attempts: 1, note: "<i>x</i>" }),
      }),
    );
    renderRoutes("/orders/o1");

    await screen.findByRole("heading", { level: 2, name: "Payment" });
    const payment = paymentSection();
    expect(within(payment).queryByText("Attempts")).not.toBeInTheDocument();
    expect(within(payment).getByText("The bank declined the payment.")).toBeInTheDocument();
    expect(within(payment).getByText("Note")).toBeInTheDocument();
    expect(within(payment).getByText("<i>x</i>")).toBeInTheDocument();
    expect(payment.querySelector("i")).toBeNull();
  });

  it("says it is waiting for the retailer when an online payment is pending", async () => {
    serveOrder(order({ payment_state: "pending", payment: paymentOf() }));
    renderRoutes("/orders/o1");

    await screen.findByRole("heading", { level: 2, name: "Payment" });
    expect(within(paymentSection()).getByText("Waiting for the retailer to pay.")).toBeInTheDocument();
  });

  it("shows Refunded on and the nothing-more-to-do line for a refunded order", async () => {
    serveOrder(
      order({
        status: "cancelled",
        payment_state: "refunded",
        refunded_at: "2026-12-10T10:00:00Z",
        payment: paymentOf({
          status: "refunded",
          razorpay_payment_id: "pay_Abc123",
          paid_at: "2026-12-09T12:00:00Z",
          refunded_at: "2026-12-10T10:00:00Z",
        }),
        allowed_next: [],
      }),
    );
    renderRoutes("/orders/o1");

    await screen.findByRole("heading", { level: 2, name: "Payment" });
    const payment = paymentSection();
    expect(within(payment).getByText("Refunded")).toBeInTheDocument();
    expect(within(payment).getByText("Refunded on")).toBeInTheDocument();
    expect(within(payment).getByText("10 Dec 2026, 3:30 pm")).toBeInTheDocument();
    expect(within(payment).getByText("Nothing more to do here.")).toBeInTheDocument();
  });

  it("says nothing more to do for a settled credit order", async () => {
    serveOrder(
      order({
        payment_method: "credit",
        payment_state: "paid",
        payment: paymentOf({ provider: "offline", status: "paid", paid_at: "2026-12-09T12:00:00Z" }),
      }),
    );
    renderRoutes("/orders/o1");

    await screen.findByRole("heading", { level: 2, name: "Payment" });
    const payment = paymentSection();
    expect(within(payment).getByText("On credit")).toBeInTheDocument();
    expect(within(payment).getByText("Nothing more to do here.")).toBeInTheDocument();
    expect(within(payment).queryByText("Razorpay payment ID")).not.toBeInTheDocument();
  });
});

describe("Order detail: review banner and card order", () => {
  const lateOrder = () =>
    order({
      status: "cancelled",
      cancelled_at: "2026-12-09T11:30:00Z",
      allowed_next: [],
      cancel_reason: "expired",
      payment_state: "paid",
      needs_review: true,
      needs_review_reason: "late_payment",
      payment: paymentOf({ status: "paid", paid_at: "2026-12-09T12:00:00Z" }),
    });

  it("puts the late-payment warning above all cards with the business, amount and time", async () => {
    serveOrder(lateOrder());
    renderRoutes("/orders/o1");

    const banner = (
      await screen.findByText(/^Payment received after expiry\./)
    ).closest(".callout") as HTMLElement;
    expect(banner).toHaveClass("callout-warning");
    expect(banner).toHaveTextContent(
      "Payment received after expiry. Ramesh Traders paid ₹4,914.00 on 9 Dec 2026, 5:30 pm, after this order was cancelled. The stock was not reserved again. Refund the money in the Razorpay dashboard, then mark the order as refunded here, or contact Ramesh Traders.",
    );
    const firstCard = document.querySelector(".order-layout") as HTMLElement;
    expect(banner.compareDocumentPosition(firstCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("uses the second wording when the order was cancelled after the payment", async () => {
    serveOrder({ ...lateOrder(), needs_review_reason: "cancelled_after_payment" });
    renderRoutes("/orders/o1");

    const banner = (await screen.findByText(/^This order was cancelled after/)).closest(".callout") as HTMLElement;
    expect(banner).toHaveClass("callout-warning");
    expect(banner).toHaveTextContent(
      "This order was cancelled after Ramesh Traders paid ₹4,914.00. Refund the money in the Razorpay dashboard, then mark the order as refunded here.",
    );
  });

  it("says a second payment was received, not 'received after expiry', for duplicate_payment", async () => {
    serveOrder({
      ...lateOrder(),
      status: "placed",
      cancel_reason: null,
      cancelled_at: null,
      needs_review_reason: "duplicate_payment",
    });
    renderRoutes("/orders/o1");

    const banner = (await screen.findByText(/^This order was paid twice\./)).closest(".callout") as HTMLElement;
    expect(banner).toHaveClass("callout-warning");
    expect(banner).toHaveTextContent(
      "This order was paid twice. Ramesh Traders paid ₹4,914.00 more than once. Refund the extra payment in the Razorpay dashboard. This notice goes away when that refund is recorded. If you refund both payments, mark the order as refunded here.",
    );
    expect(screen.queryByText(/Payment received after expiry/)).not.toBeInTheDocument();
  });

  it("says only part was refunded, not 'received after expiry', for partial_refund", async () => {
    serveOrder({
      ...lateOrder(),
      status: "placed",
      cancel_reason: null,
      cancelled_at: null,
      needs_review_reason: "partial_refund",
    });
    renderRoutes("/orders/o1");

    const banner = (await screen.findByText(/^Only part of this payment was refunded\./)).closest(
      ".callout",
    ) as HTMLElement;
    expect(banner).toHaveClass("callout-warning");
    expect(banner).toHaveTextContent(
      "Only part of this payment was refunded. Ramesh Traders paid ₹4,914.00. Check Razorpay before closing this order. When the full amount has been returned, mark the order as refunded here.",
    );
    expect(screen.queryByText(/Payment received after expiry/)).not.toBeInTheDocument();
  });

  it("turns into the info line once the payment is refunded", async () => {
    serveOrder({
      ...lateOrder(),
      needs_review: false,
      payment_state: "refunded",
      refunded_at: "2026-12-10T10:00:00Z",
      payment: paymentOf({ status: "refunded", paid_at: "2026-12-09T12:00:00Z", refunded_at: "2026-12-10T10:00:00Z" }),
    });
    renderRoutes("/orders/o1");

    const banner = (await screen.findByText("This payment was refunded on 10 Dec 2026, 3:30 pm.")).closest(
      ".callout",
    ) as HTMLElement;
    expect(banner).toHaveClass("callout-info");
    expect(screen.queryByText(/^Payment received after expiry\./)).not.toBeInTheDocument();
  });

  it("shows no banner for an ordinary order", async () => {
    serveOrder(order());
    renderRoutes("/orders/o1");

    await screen.findByRole("heading", { level: 2, name: "Payment" });
    expect(document.querySelector(".callout-warning")).toBeNull();
    expect(document.querySelector(".callout-info")).toBeNull();
  });

  it("keeps the right column order Status, Payment, Invoice, Retailer and one primary button", async () => {
    serveOrder(order());
    renderRoutes("/orders/o1");

    await screen.findByRole("heading", { level: 2, name: "Payment" });
    const side = document.querySelector(".order-side") as HTMLElement;
    expect(Array.from(side.querySelectorAll(":scope > section > h2")).map((h) => h.textContent)).toEqual([
      "Status",
      "Payment",
      "Invoice",
      "Retailer",
    ]);
    // The page's only primary button lives in the Status card.
    const primary = document.querySelectorAll(".button-primary");
    expect(primary).toHaveLength(1);
    expect(primary[0].closest("section")).toHaveClass("order-status");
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

const INVOICE = { number: "INV/26-27/0001", date: "2026-12-12T07:00:00Z", total: "4914.00", printable: true };

describe("Order detail: mark paid and invoice download (tracer)", () => {
  it("lets the owner mark an online order paid when it was confirmed before payment (browser test 2026-12-11)", async () => {
    const stranded = order({ payment_method: "online", payment_state: "pending", status: "confirmed", allowed_next: ["packed"] });
    const paid = order({ payment_method: "online", payment_state: "paid", status: "confirmed", allowed_next: ["packed"], paid_at: "2026-12-12T07:00:00Z" });
    let state: ReturnType<typeof serveOrder>;
    state = serveOrder(stranded, {
      "POST /admin/orders/o1/mark-paid": (request: MockRequest) => {
        state.posts.push(request);
        state.set(paid);
        return paid;
      },
    });
    renderRoutes("/orders/o1");
    const user = userEvent.setup();

    await screen.findByRole("heading", { level: 2, name: "Payment" });
    expect(within(paymentSection()).getByText(/confirmed before it was paid/)).toBeInTheDocument();
    await user.click(within(paymentSection()).getByRole("button", { name: "Mark paid (offline)" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark order ORD/26-27/00001 as paid?" });
    await user.click(within(dialog).getByRole("button", { name: "Mark order paid" }));

    await waitFor(() => expect(state.posts).toHaveLength(1));
    expect(state.posts[0].body).toMatchObject({ expected_payment_state: "pending" });
  });

  it("marks a credit order paid with a note, shows the new invoice number and downloads INV-26-27-0001.pdf", async () => {
    const credit = order({ payment_method: "credit", payment_state: "credit_unpaid", status: "confirmed", allowed_next: ["packed"] });
    const paid = order({
      payment_method: "credit",
      payment_state: "paid",
      status: "confirmed",
      allowed_next: ["packed"],
      paid_at: "2026-12-12T07:00:00Z",
      invoice: INVOICE,
      payment: {
        id: "p1",
        provider: "offline",
        status: "paid",
        amount: "4914.00",
        currency: "INR",
        razorpay_payment_id: null,
        failure_reason: null,
        attempts: 0,
        note: "Cash received on 12 Dec",
        paid_at: "2026-12-12T07:00:00Z",
        refunded_at: null,
      },
    });
    const invoiceReads: MockRequest[] = [];
    let state: ReturnType<typeof serveOrder>;
    state = serveOrder(credit, {
      "POST /admin/orders/o1/mark-paid": (request: MockRequest) => {
        state.posts.push(request);
        state.set(paid);
        return paid;
      },
      "GET /admin/orders/o1/invoice": (request: MockRequest) => {
        invoiceReads.push(request);
        return new Response(new Blob(["%PDF"], { type: "application/pdf" }), { headers: { "Content-Type": "application/pdf" } });
      },
    });
    const create = vi.fn(() => "blob:invoice");
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    renderRoutes("/orders/o1");
    const user = userEvent.setup();

    const invoiceCard = (await screen.findByRole("heading", { level: 2, name: "Invoice" })).closest("section") as HTMLElement;
    expect(within(invoiceCard).getByText(/^No invoice yet\./)).toBeInTheDocument();
    expect(within(invoiceCard).queryByRole("button")).not.toBeInTheDocument();
    expect(within(paymentSection()).getByText("Use this when the retailer has paid you outside the app.")).toBeInTheDocument();

    await user.click(within(paymentSection()).getByRole("button", { name: "Mark paid (offline)" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark order ORD/26-27/00001 as paid?" });
    expect(state.posts).toHaveLength(0); // nothing is sent until the dialog is confirmed
    await user.type(within(dialog).getByLabelText("Payment note (optional)"), "Cash received on 12 Dec");
    await user.click(within(dialog).getByRole("button", { name: "Mark order paid" }));

    await waitFor(() => expect(state.posts).toHaveLength(1));
    expect(state.posts[0].body).toEqual({ note: "Cash received on 12 Dec", expected_payment_state: "credit_unpaid" });
    expect(await screen.findByText("Order ORD/26-27/00001 is marked as paid. Invoice INV/26-27/0001 created.")).toBeInTheDocument();
    expect(await within(paymentSection()).findByText("Cash received on 12 Dec")).toBeInTheDocument();
    expect(within(paymentSection()).queryByRole("button", { name: "Mark paid (offline)" })).not.toBeInTheDocument();
    await waitFor(() => expect(state.counterReads()).toBeGreaterThan(1)); // the sidebar counters were read again

    const card = (await screen.findByRole("heading", { level: 2, name: "Invoice" })).closest("section") as HTMLElement;
    expect(within(card).getByText("INV/26-27/0001")).toBeInTheDocument();
    expect(within(card).getByText("12 Dec 2026")).toBeInTheDocument();
    expect(within(card).getByText("₹4,914.00")).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: "Download invoice" }));
    expect(await screen.findByText("Invoice downloaded.")).toBeInTheDocument();
    expect(invoiceReads).toHaveLength(1);
    expect(new URL(invoiceReads[0].url).pathname).toBe("/admin/orders/o1/invoice");
    expect(names).toEqual(["INV-26-27-0001.pdf"]);
    await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:invoice"), { timeout: 2000 });
  });
});

const PAID_PAYMENT = {
  id: "p1",
  provider: "razorpay" as const,
  status: "paid",
  amount: "4914.00",
  currency: "INR",
  razorpay_payment_id: "pay_late1",
  failure_reason: null,
  attempts: 1,
  note: null,
  paid_at: "2026-12-12T07:00:00Z",
  refunded_at: null,
};

describe("Order detail: refund record and stale payment", () => {
  const latePaid = () =>
    order({
      status: "cancelled",
      cancel_reason: "expired",
      cancelled_at: "2026-12-11T11:00:00Z",
      allowed_next: [],
      payment_state: "paid",
      payment_status: "paid",
      paid_at: "2026-12-12T07:00:00Z",
      needs_review: true,
      needs_review_reason: "late_payment",
      payment: PAID_PAYMENT,
    });

  it("records a refund on a late-paid order and turns the warning into the refunded info line", async () => {
    const refunded = order({
      ...latePaid(),
      payment_state: "refunded",
      payment_status: "refunded",
      refunded_at: "2026-12-12T09:00:00Z",
      needs_review: false,
      payment: { ...PAID_PAYMENT, status: "refunded", refunded_at: "2026-12-12T09:00:00Z", note: "rfnd_77" },
    });
    let state: ReturnType<typeof serveOrder>;
    state = serveOrder(latePaid(), {
      "POST /admin/orders/o1/mark-refunded": (request: MockRequest) => {
        state.posts.push(request);
        state.set(refunded);
        return refunded;
      },
    });
    renderRoutes("/orders/o1");
    const user = userEvent.setup();

    expect(await screen.findByText(/^Payment received after expiry\./)).toBeInTheDocument();
    expect(
      within(paymentSection()).getByText("Refund the money in the Razorpay dashboard first. This only records it here."),
    ).toBeInTheDocument();
    expect(within(paymentSection()).queryByRole("button", { name: "Mark paid (offline)" })).not.toBeInTheDocument();

    await user.click(within(paymentSection()).getByRole("button", { name: "Mark refunded" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark order ORD/26-27/00001 as refunded?" });
    await user.type(within(dialog).getByLabelText("Refund note (optional)"), "rfnd_77");
    await user.click(within(dialog).getByRole("button", { name: "Mark order refunded" }));

    await waitFor(() => expect(state.posts).toHaveLength(1));
    expect(state.posts[0].body).toEqual({ note: "rfnd_77", expected_payment_state: "paid" });
    expect(await screen.findByText("Order ORD/26-27/00001 is marked as refunded.")).toBeInTheDocument();
    expect(await screen.findByText(/^This payment was refunded on /)).toBeInTheDocument();
    expect(screen.queryByText(/^Payment received after expiry\./)).not.toBeInTheDocument();
    expect(within(paymentSection()).queryByRole("button", { name: "Mark refunded" })).not.toBeInTheDocument();
  });

  it("shows no payment buttons on a pending online order, only the waiting line", async () => {
    serveOrder(order());
    renderRoutes("/orders/o1");
    await screen.findByRole("heading", { level: 2, name: "Payment" });
    expect(within(paymentSection()).queryByRole("button")).not.toBeInTheDocument();
    expect(within(paymentSection()).getByText("Waiting for the retailer to pay.")).toBeInTheDocument();
  });

  it("locks the payment buttons after payment_changed until the reload succeeds", async () => {
    const credit = order({ payment_method: "credit", payment_state: "credit_unpaid", allowed_next: [] });
    const settled = order({
      payment_method: "credit",
      payment_state: "paid",
      allowed_next: [],
      paid_at: "2026-12-12T07:00:00Z",
    });
    let reads = 0;
    serveOrder(credit, {
      "GET /admin/orders/o1": () => {
        reads += 1;
        return reads === 1 ? credit : settled;
      },
      "POST /admin/orders/o1/mark-paid": jsonResponse(409, { detail: "stale", code: "payment_changed" }),
    });
    renderRoutes("/orders/o1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Mark paid (offline)" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark order ORD/26-27/00001 as paid?" });
    await user.click(within(dialog).getByRole("button", { name: "Mark order paid" }));

    const warning = await screen.findByText("This payment was changed by someone else. Reload to see the latest.");
    expect(warning.closest("[role='alert']")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Mark paid (offline)" })).toBeDisabled();
    expect(screen.queryByRole("dialog", { name: /as paid\?/ })).not.toBeInTheDocument();

    // A reload that works shows the latest payment and lifts the lock.
    await user.click(screen.getByRole("button", { name: "Reload order" }));
    await waitFor(() =>
      expect(screen.queryByText("This payment was changed by someone else. Reload to see the latest.")).not.toBeInTheDocument(),
    );
    expect(within(paymentSection()).getByText("Nothing more to do here.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark paid (offline)" })).not.toBeInTheDocument();
  });

  it("keeps the dialog open with a plain message when the save fails for another reason", async () => {
    const credit = order({ payment_method: "credit", payment_state: "credit_unpaid", allowed_next: [] });
    serveOrder(credit, { "POST /admin/orders/o1/mark-paid": jsonResponse(500, { detail: "boom" }) });
    renderRoutes("/orders/o1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Mark paid (offline)" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark order ORD/26-27/00001 as paid?" });
    await user.click(within(dialog).getByRole("button", { name: "Mark order paid" }));

    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Mark order paid" })).toBeEnabled();
    expect(screen.queryByText(/This payment was changed by someone else/)).not.toBeInTheDocument();
  });
});
