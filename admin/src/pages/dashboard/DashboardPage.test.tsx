import { act, screen, waitFor, within } from "@testing-library/react";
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
import { DASHBOARD_KEY, dashboardQueryOptions, indiaToday, type Dashboard } from "./api";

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "visibilityState");
});

/** Serve the dashboard from `body` (or a function) and count the requests it receives. */
function serve(body: unknown | ((request: MockRequest) => unknown)) {
  const requests: MockRequest[] = [];
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/dashboard": (request: MockRequest) => {
      requests.push(request);
      return typeof body === "function" ? (body as (request: MockRequest) => unknown)(request) : body;
    },
  });
  return requests;
}

const noticeNamed = async (text: RegExp | string) =>
  (await screen.findByText(text)).closest(".callout") as HTMLElement;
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

const REVIEW_TAIL =
  "Money was received for orders that had already ended. Refund it in the Razorpay dashboard, then mark the order as refunded here.";
const DETAILS =
  "Your business details are incomplete. Add your legal name, GSTIN, address and state in Settings so invoices can be printed. Orders can still be paid.";
const NO_PAYMENTS =
  "Online payment is not set up yet. Retailers cannot pay online until the Razorpay keys are added on the server.";

describe("Dashboard notices", () => {
  it("warns about payments to review with the plural wording and a Review payments link", async () => {
    serve(dashboard({ payments_to_review: 2 }));
    renderRoutes("/");

    const notice = await noticeNamed(`2 payments need your attention. ${REVIEW_TAIL}`);
    expect(notice).toHaveClass("callout-warning");
    expect(within(notice).getByRole("link", { name: "Review payments" })).toHaveAttribute(
      "href",
      "/orders?payment=needs_review",
    );
  });

  it("uses the singular wording for one payment", async () => {
    serve(dashboard({ payments_to_review: 1 }));
    renderRoutes("/");

    expect(await screen.findByText(`1 payment needs your attention. ${REVIEW_TAIL}`)).toBeInTheDocument();
  });

  it("warns about incomplete business details with an Open Settings link", async () => {
    serve(dashboard({ payments_to_review: 0, business_details_complete: false, business_details_missing: ["gstin"] }));
    renderRoutes("/");

    const notice = (await screen.findByText(DETAILS)).closest(".callout") as HTMLElement;
    expect(notice).toHaveClass("callout-warning");
    expect(within(notice).getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");
  });

  it("tells the owner online payment is not set up, as an info notice with no link", async () => {
    serve(dashboard({ payments_to_review: 0, payments_configured: false }));
    renderRoutes("/");

    const notice = (await screen.findByText(NO_PAYMENTS)).closest(".callout") as HTMLElement;
    expect(notice).toHaveClass("callout-info");
    expect(within(notice).queryByRole("link")).not.toBeInTheDocument();
  });

  it("stacks the three notices in a fixed order, above the cards", async () => {
    serve(
      dashboard({ payments_to_review: 3, business_details_complete: false, payments_configured: false }),
    );
    renderRoutes("/");

    await screen.findByText(NO_PAYMENTS);
    const callouts = Array.from(document.querySelectorAll<HTMLElement>(".dashboard .callout"));
    expect(callouts.map((node) => node.textContent)).toEqual([
      expect.stringContaining("3 payments need your attention."),
      expect.stringContaining("Your business details are incomplete."),
      expect.stringContaining("Online payment is not set up yet."),
    ]);
    const glance = screen.getByRole("region", { name: "Today at a glance" });
    expect(callouts[2].compareDocumentPosition(glance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows no notice when everything is fine", async () => {
    serve(dashboard({ payments_to_review: 0 }));
    renderRoutes("/");

    await screen.findByRole("region", { name: "Today at a glance" });
    await screen.findByRole("link", { name: "ORD/26-27/00002" });
    expect(document.querySelector(".dashboard .callout")).toBeNull();
  });
});

describe("Dashboard states", () => {
  it("shows zeros as cards without the attention badge", async () => {
    serve(
      dashboard({ new_orders: 0, pending_orders: 0, orders_today: 0, payments_to_review: 0, recent_orders: [] }),
    );
    renderRoutes("/");

    const glance = await screen.findByRole("region", { name: "Today at a glance" });
    await waitFor(() => expect(within(glance).getAllByRole("link")).toHaveLength(4));
    const values = Array.from(glance.querySelectorAll(".stat-value")).map((node) => node.textContent);
    expect(values).toEqual(["0", "0", "0", "0"]);
    expect(screen.queryByText("Needs your attention")).not.toBeInTheDocument();
  });

  it("keeps the numbers out of screen reader announcements", async () => {
    serve(dashboard());
    renderRoutes("/");

    const glance = await screen.findByRole("region", { name: "Today at a glance" });
    await waitFor(() => expect(glance.querySelectorAll(".stat-value")).toHaveLength(4));
    for (const value of Array.from(glance.querySelectorAll(".stat-value"))) {
      expect(value).toHaveAttribute("aria-live", "off");
    }
  });

  it("shows 4 skeleton cards and a 5-row skeleton table while loading", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/dashboard": () => new Promise(() => {}),
    });
    renderRoutes("/");

    await screen.findByRole("heading", { level: 1, name: "Dashboard" });
    const glance = screen.getByRole("region", { name: "Today at a glance" });
    expect(glance.querySelectorAll(".stat-card-skeleton")).toHaveLength(4);
    expect(within(glance).queryByRole("link")).not.toBeInTheDocument();
    expect(document.querySelectorAll(".dashboard-recent tr.skeleton-row")).toHaveLength(5);
  });

  it("explains a failed load and loads again from Try loading again", async () => {
    let fail = true;
    const requests = serve(() => (fail ? jsonResponse(500, { detail: "boom" }) : dashboard()));
    renderRoutes("/");

    const alert = (await screen.findByText("We could not load the dashboard.")).closest(".state-box") as HTMLElement;
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent("Check your internet connection and try again.");
    expect(screen.queryByRole("region", { name: "Today at a glance" })).not.toBeInTheDocument();

    fail = false;
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Try loading again" }));

    expect(await screen.findByRole("link", { name: "ORD/26-27/00002" })).toBeInTheDocument();
    expect(requests.length).toBe(2);
    expect(screen.queryByText("We could not load the dashboard.")).not.toBeInTheDocument();
  });

  it("says No orders yet when there are no recent orders", async () => {
    serve(dashboard({ recent_orders: [] }));
    renderRoutes("/");

    expect(await screen.findByRole("heading", { name: "No orders yet" })).toBeInTheDocument();
    expect(
      screen.getByText("Orders from retailers will appear here as soon as they are placed."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See all orders" })).toBeInTheDocument();
  });
});

describe("Dashboard refresh", () => {
  it("Refresh dashboard reads again, says Refreshing… meanwhile and updates the Updated time", async () => {
    let now = Date.parse("2026-12-11T10:00:00Z"); // 3:30 pm in India
    vi.spyOn(Date, "now").mockImplementation(() => now);
    let release: (value: Dashboard) => void = () => {};
    let calls = 0;
    const requests = serve(() => {
      calls += 1;
      return calls === 1 ? dashboard() : new Promise<Dashboard>((resolve) => (release = resolve));
    });
    renderRoutes("/");

    expect(await screen.findByText("Updated 3:30 pm")).toBeInTheDocument();
    const user = userEvent.setup();
    now = Date.parse("2026-12-11T10:05:00Z");
    await user.click(screen.getByRole("button", { name: "Refresh dashboard" }));

    const pending = await screen.findByRole("button", { name: "Refreshing…" });
    expect(pending).toBeDisabled();
    expect(requests.length).toBe(2);

    await act(async () => release(dashboard({ new_orders: 9 })));
    expect(await screen.findByText("Updated 3:35 pm")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh dashboard" })).toBeEnabled();
    expect(
      document.querySelector(".stat-card .stat-value")?.textContent,
    ).toBe("9");
  });

  it("reads again every 30 seconds while the tab is visible and never while it is hidden", async () => {
    expect(dashboardQueryOptions.queryKey).toEqual(DASHBOARD_KEY);
    expect(dashboardQueryOptions.refetchInterval).toBe(30_000);
    expect(dashboardQueryOptions.refetchIntervalInBackground).toBe(false);

    vi.useFakeTimers({ shouldAdvanceTime: true });
    const requests = serve(dashboard());
    renderRoutes("/");
    await screen.findByRole("link", { name: "ORD/26-27/00002" });
    expect(requests.length).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(() => expect(requests.length).toBe(2));

    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });
    expect(requests.length).toBe(2);

    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(() => expect(requests.length).toBe(3));
  });
});
