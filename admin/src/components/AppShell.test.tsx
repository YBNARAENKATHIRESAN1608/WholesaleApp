import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePageTitle } from "../hooks/usePageTitle";
import { useConfirm } from "./ConfirmDialog";
import { COUNTERS_REFETCH_MS, countersKey, countersQueryOptions } from "../lib/counters";
import {
  adminSession,
  jsonResponse,
  mockApi,
  renderRoutes,
  resetSupabase,
  setViewport,
} from "../test/utils";

vi.mock("../lib/supabase", async () => (await import("../test/supabaseFake")).mockSupabase());

const emptyDashboard = {
  new_orders: 0,
  pending_orders: 0,
  orders_today: 0,
  payments_to_review: 0,
  recent_orders: [],
  business_details_complete: true,
  business_details_missing: [],
  payments_configured: true,
  generated_at: "2026-12-11T10:00:00Z",
};

function MembersStub() {
  usePageTitle("Members");
  return <h1>Members</h1>;
}

function ConfirmStub() {
  const confirm = useConfirm();
  return (
    <button
      type="button"
      onClick={() =>
        void confirm({
          title: "Hide this category?",
          body: "Retailers will not see it.",
          confirmLabel: "Hide category",
          cancelLabel: "Keep category visible",
          destructive: true,
        })
      }
    >
      Ask
    </button>
  );
}

const extraRoutes = [
  { path: "members", element: <MembersStub /> },
  { path: "ask", element: <ConfirmStub /> },
];

beforeEach(() => {
  resetSupabase(true);
  mockApi({ "GET /admin/session": adminSession });
  document.title = "";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderShell(path = "/members") {
  const view = renderRoutes(path, { extraRoutes });
  await screen.findByText("Signed in as owner");
  return view;
}

const sidebar = () => screen.getByRole("navigation", { name: "Main" }).closest("aside")!;
const menuButton = () => screen.getByRole("button", { name: "Open menu" });

describe("office shell (wide)", () => {
  it("puts the skip link first, lists the ten sections in order (Dashboard first) and marks the current one", async () => {
    await renderShell("/members");
    const user = userEvent.setup();

    await user.tab();
    const skip = screen.getByRole("link", { name: "Skip to main content" });
    expect(skip).toHaveFocus();
    expect(skip).toHaveAttribute("href", "#main");

    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual([
      "Dashboard",
      "Orders",
      "Products",
      "Categories",
      "Members",
      "Requests",
      "Promotions",
      "Import / Export",
      "Audit log",
      "Settings",
    ]);
    expect(links.filter((a) => a.getAttribute("aria-current") === "page")).toEqual([links[4]]);
    expect(screen.getByText("Wholesale Admin", { selector: ".sidebar-brand span" })).toBeVisible();
  });

  it("marks Dashboard (home icon) current only on '/', never on another page", async () => {
    mockApi({ "GET /admin/session": adminSession, "GET /admin/dashboard": { ...emptyDashboard } });
    const { router } = renderRoutes("/", { extraRoutes });
    await screen.findByText("Signed in as owner");
    const nav = screen.getByRole("navigation", { name: "Main" });
    const dashboard = within(nav).getByRole("link", { name: "Dashboard" });
    expect(dashboard).toHaveAttribute("aria-current", "page");
    expect(dashboard).toHaveAttribute("href", "/");
    expect(dashboard.querySelector("svg")).not.toBeNull();
    expect(await screen.findByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByText("Dashboard")).toHaveAttribute("aria-current", "page");

    await act(async () => {
      await router.navigate("/members");
    });
    expect(within(nav).getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByRole("link", { name: "Members" })).toHaveAttribute("aria-current", "page");
  });

  it("moves focus to the main region when the skip link is used", async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.click(screen.getByRole("link", { name: "Skip to main content" }));
    expect(screen.getByRole("main")).toHaveFocus();
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
  });

  it("shows who is signed in with the full text in the title, and a log out button", async () => {
    await renderShell();
    expect(screen.getByText("Signed in as owner")).toHaveAttribute("title", "Signed in as owner");
    expect(screen.getByRole("button", { name: "Log out of admin" })).toBeInTheDocument();
  });

  it("keeps the sidebar permanent and has no drawer scrim", async () => {
    await renderShell();
    expect(sidebar()).not.toHaveAttribute("inert");
    expect(screen.queryByTestId("scrim")).not.toBeInTheDocument();
  });

  it("sets the page title and the breadcrumb from usePageTitle", async () => {
    await renderShell("/members");
    expect(await screen.findByRole("heading", { name: "Members" })).toBeInTheDocument();
    expect(document.title).toBe("Members · Wholesale Admin");
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByText("Members")).toHaveAttribute("aria-current", "page");
  });

  it("offers the shared confirm dialog to every screen inside the shell", async () => {
    await renderShell("/ask");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByRole("dialog", { name: "Hide this category?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep category visible" })).toHaveFocus();
  });

  it("shows the not found message with a link to the list for an unknown path", async () => {
    await renderShell("/does-not-exist");
    const main = screen.getByRole("main");
    expect(await within(main).findByText(/That item no longer exists/)).toHaveTextContent(
      "That item no longer exists. It may have been removed. Go back to the list.",
    );
    expect(within(main).getByRole("link", { name: "Go back to the list" })).toHaveAttribute(
      "href",
      "/products",
    );
    expect(document.title).toBe("Page not found · Wholesale Admin");
  });
});

describe("office shell (narrow drawer)", () => {
  beforeEach(() => setViewport("narrow"));

  it("starts closed: sidebar inert, menu button collapsed", async () => {
    await renderShell();
    expect(sidebar()).toHaveAttribute("inert");
    expect(menuButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("scrim")).not.toBeInTheDocument();
  });

  it("opens over a scrim and focuses the first link", async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.click(menuButton());

    expect(menuButton()).toHaveAttribute("aria-expanded", "true");
    expect(sidebar()).not.toHaveAttribute("inert");
    expect(screen.getByTestId("scrim")).toBeInTheDocument();
    expect(within(sidebar()).getByRole("link", { name: "Dashboard" })).toHaveFocus();
  });

  it("traps Tab and Shift+Tab inside the drawer", async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.click(menuButton());
    const links = within(sidebar()).getAllByRole("link");

    links[links.length - 1].focus();
    await user.tab();
    expect(links[0]).toHaveFocus();

    await user.tab({ shift: true });
    expect(links[links.length - 1]).toHaveFocus();
  });

  it("closes on Esc and returns focus to the menu button", async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.click(menuButton());
    await user.keyboard("{Escape}");

    expect(menuButton()).toHaveAttribute("aria-expanded", "false");
    expect(sidebar()).toHaveAttribute("inert");
    expect(menuButton()).toHaveFocus();
  });

  it("closes on a scrim click and returns focus to the menu button", async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.click(menuButton());
    await user.click(screen.getByTestId("scrim"));

    expect(screen.queryByTestId("scrim")).not.toBeInTheDocument();
    expect(menuButton()).toHaveFocus();
  });

  it("closes when a nav item is clicked, goes there, and returns focus to the menu button", async () => {
    const { router } = await renderShell("/members");
    const user = userEvent.setup();
    await user.click(menuButton());
    await user.click(within(sidebar()).getByRole("link", { name: "Settings" }));

    expect(router.state.location.pathname).toBe("/settings");
    expect(menuButton()).toHaveAttribute("aria-expanded", "false");
    expect(menuButton()).toHaveFocus();
  });

  it("closes on a route change that did not come from the drawer", async () => {
    const { router } = await renderShell("/members");
    const user = userEvent.setup();
    await user.click(menuButton());
    expect(menuButton()).toHaveAttribute("aria-expanded", "true");

    await act(async () => {
      await router.navigate("/categories");
    });

    expect(menuButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("scrim")).not.toBeInTheDocument();
    expect(menuButton()).toHaveFocus();
  });
});

describe("new-orders counter", () => {
  const ordersLink = () => within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: /^Orders/ });

  async function shellWithCounters(count: () => number | "fail") {
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/counters": () => {
        const value = count();
        return value === "fail"
          ? jsonResponse(500, { detail: "boom" })
          : { placed_orders: value, pending_requests: 0 };
      },
    });
    const view = renderRoutes("/members", { extraRoutes });
    await screen.findByText("Signed in as owner");
    return view;
  }

  it("polls every 30 seconds, never in a background tab, and again when the tab is shown", () => {
    expect(COUNTERS_REFETCH_MS).toBe(30_000);
    expect(countersKey).toEqual(["counters"]);
    expect(countersQueryOptions.refetchInterval).toBe(30_000);
    expect(countersQueryOptions.refetchIntervalInBackground).toBe(false);
    expect(countersQueryOptions.refetchOnWindowFocus).toBe(true);
  });

  it("names the link with the count and shows the badge hidden from screen readers", async () => {
    await shellWithCounters(() => 3);

    await waitFor(() => expect(screen.getByRole("link", { name: "Orders, 3 new" })).toBeInTheDocument());
    const badge = ordersLink().querySelector(".nav-badge");
    expect(badge).toHaveTextContent("3");
    expect(badge).toHaveAttribute("aria-hidden", "true");
  });

  it("shows no badge at 0 and 99+ above 99", async () => {
    const first = await shellWithCounters(() => 0);
    await waitFor(() => expect(ordersLink()).toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ordersLink().querySelector(".nav-badge")).toBeNull();
    expect(screen.getByRole("link", { name: "Orders" })).toBeInTheDocument();
    first.unmount();

    await shellWithCounters(() => 150);
    await waitFor(() => expect(ordersLink().querySelector(".nav-badge")).toHaveTextContent("99+"));
    expect(screen.getByRole("link", { name: "Orders, 99+ new" })).toBeInTheDocument();
  });

  it("hides the badge without an error when the counters cannot be read", async () => {
    await shellWithCounters(() => "fail");

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ordersLink().querySelector(".nav-badge")).toBeNull();
    expect(screen.queryByText(/could not|went wrong|Cannot reach|Request failed/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Orders" })).toBeInTheDocument();
  });

  it("announces new orders only when the count rises", async () => {
    let count = 3;
    const { queryClient } = await shellWithCounters(() => count);
    await screen.findByRole("link", { name: "Orders, 3 new" });
    // The first reading is not news.
    expect(screen.queryByText(/new orders? arrived/)).not.toBeInTheDocument();

    count = 4;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: countersKey });
    });
    expect(await screen.findByText("1 new order arrived.")).toBeInTheDocument();
    expect(screen.getByText("1 new order arrived.").closest("[role='status']")).toHaveAttribute(
      "aria-live",
      "polite",
    );

    count = 2;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: countersKey });
    });
    await screen.findByRole("link", { name: "Orders, 2 new" });
    expect(screen.queryByText(/new orders? arrived/)).not.toBeInTheDocument();

    count = 5;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: countersKey });
    });
    expect(await screen.findByText("3 new orders arrived.")).toBeInTheDocument();
  });
});

describe("new-requests counter", () => {
  async function shellWithRequests(pending: number) {
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/counters": { placed_orders: 0, pending_requests: pending },
    });
    renderRoutes("/members", { extraRoutes });
    await screen.findByText("Signed in as owner");
  }

  const navLinks = () => within(screen.getByRole("navigation", { name: "Main" })).getAllByRole("link");

  it("puts Requests after Members and Promotions (tag icon) after Requests, before Import / Export", async () => {
    await shellWithRequests(0);
    const names = navLinks().map((a) => a.textContent);
    expect(names.indexOf("Requests")).toBe(names.indexOf("Members") + 1);
    expect(names.indexOf("Promotions")).toBe(names.indexOf("Requests") + 1);
    expect(names.indexOf("Import / Export")).toBe(names.indexOf("Promotions") + 1);
    const promotions = within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", {
      name: "Promotions",
    });
    expect(promotions).toHaveAttribute("href", "/promotions");
    expect(promotions.querySelector("svg")).not.toBeNull();
    const link = within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Requests" });
    expect(link).toHaveAttribute("href", "/requests");
    expect(link.querySelector("svg")).not.toBeNull();
  });

  it("names the link with the count of waiting requests and hides the number from screen readers", async () => {
    await shellWithRequests(2);
    const link = await screen.findByRole("link", { name: "Requests, 2 new" });
    const badge = link.querySelector(".nav-badge");
    expect(badge).toHaveTextContent("2");
    expect(badge).toHaveAttribute("aria-hidden", "true");
    // The Orders link has nothing waiting here, so it carries no count.
    expect(screen.getByRole("link", { name: "Orders" })).toBeInTheDocument();
  });

  it("shows 99+ above 99", async () => {
    await shellWithRequests(120);
    expect(await screen.findByRole("link", { name: "Requests, 99+ new" })).toBeInTheDocument();
  });
});
