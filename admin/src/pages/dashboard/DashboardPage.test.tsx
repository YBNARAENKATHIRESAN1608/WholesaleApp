import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { row } from "../../test/orderFixtures";
import { adminSession, mockApi, renderRoutes, resetSupabase } from "../../test/utils";
import { indiaToday, type Dashboard } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

function dashboard(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    new_orders: 3,
    pending_orders: 5,
    orders_today: 2,
    payments_to_review: 1,
    recent_orders: [
      row({ id: "o1", order_no: "ORD/26-27/00002" }),
      row({
        id: "o2",
        order_no: "ORD/26-27/00001",
        status: "confirmed",
        payment_state: "paid",
        business_name: "Sita Stores",
        total: "1200.00",
      }),
    ],
    business_details_complete: true,
    business_details_missing: [],
    payments_configured: true,
    generated_at: "2026-12-11T10:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Dashboard (tracer)", () => {
  it("shows the four numbers, the attention badges, the card links and the recent orders", async () => {
    mockApi({ "GET /admin/session": adminSession, "GET /admin/dashboard": dashboard() });
    renderRoutes("/");

    expect(await screen.findByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByText("Here is what is happening in your shop today.")).toBeInTheDocument();
    expect(await screen.findByText(/^Updated /)).toBeInTheDocument();
    expect(document.title).toBe("Dashboard · Wholesale Admin");

    const glance = screen.getByRole("region", { name: "Today at a glance" });
    const cards = within(glance).getAllByRole("link");
    expect(cards).toHaveLength(4);

    const today = indiaToday();
    const expected = [
      { name: /^New orders/, number: "3", help: "Waiting for you to confirm", href: "/orders?status=placed", badge: true },
      { name: /^Pending orders/, number: "5", help: "Placed or confirmed, not yet packed", href: "/orders?status=pending", badge: false },
      { name: /^Orders today/, number: "2", help: "Placed since midnight", href: `/orders?from=${today}&to=${today}`, badge: false },
      { name: /^Payments to review/, number: "1", help: "Paid after the order ended", href: "/orders?payment=needs_review", badge: true },
    ];
    expected.forEach((card, index) => {
      const link = within(glance).getByRole("link", { name: card.name });
      expect(link).toBe(cards[index]);
      expect(link).toHaveAttribute("href", card.href);
      expect(link.querySelector(".stat-value")).toHaveTextContent(card.number);
      expect(within(link).getByText(card.help)).toBeInTheDocument();
      if (card.badge) expect(within(link).getByText("Needs your attention")).toBeInTheDocument();
      else expect(within(link).queryByText("Needs your attention")).not.toBeInTheDocument();
    });

    const recent = screen.getByRole("region", { name: "Recent orders" });
    expect(within(recent).getByRole("heading", { level: 2, name: "Recent orders" })).toBeInTheDocument();
    expect(within(recent).getByRole("link", { name: "See all orders" })).toHaveAttribute("href", "/orders");
    const first = within(recent).getByRole("link", { name: "ORD/26-27/00002" });
    expect(first).toHaveAttribute("href", "/orders/o1");
    const line = within(recent).getByRole("row", { name: /ORD\/26-27\/00001/ });
    expect(within(line).getByText("Sita Stores")).toBeInTheDocument();
    expect(within(line).getByText("₹1,200.00")).toBeInTheDocument();
    expect(within(line).getByText("Paid")).toBeInTheDocument();
    expect(within(line).getByText("Confirmed")).toBeInTheDocument();
  });

  it("is the page an admin lands on, with Dashboard first in the sidebar", async () => {
    mockApi({ "GET /admin/session": adminSession, "GET /admin/dashboard": dashboard() });
    renderRoutes("/");
    await screen.findByText("Signed in as owner");
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link")[0]).toHaveTextContent("Dashboard");
    expect(within(nav).getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
  });
});
