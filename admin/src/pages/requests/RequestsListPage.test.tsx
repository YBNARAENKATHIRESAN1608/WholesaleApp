import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestRow } from "../../test/requestFixtures";
import {
  adminSession,
  jsonResponse,
  mockApi,
  renderRoutes,
  resetSupabase,
  type MockRequest,
} from "../../test/utils";
import type { AccountRequestRow } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

function page(items: AccountRequestRow[], total = items.length, pageNumber = 1) {
  return { items, page: pageNumber, page_size: 25, total };
}

let listCalls: MockRequest[];

function serve(handler: (request: MockRequest) => unknown) {
  listCalls = [];
  return mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/counters": { placed_orders: 0, pending_requests: 1 },
    "GET /admin/account-requests": (request: MockRequest) => {
      listCalls.push(request);
      return handler(request);
    },
  });
}

const lastQuery = () => new URL(listCalls[listCalls.length - 1].url).searchParams;

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Requests list", () => {
  it("lists pending requests by default, 25 per page, with the agreed columns", async () => {
    serve(() =>
      page([
        requestRow(),
        requestRow({ id: "r2", business_name: "Lakshmi Mart", status: "approved", decided_at: "2026-12-09T12:00:00Z" }),
        requestRow({ id: "r3", business_name: "Kumar Foods", status: "rejected" }),
      ]),
    );
    renderRoutes("/requests");

    expect(await screen.findByRole("heading", { level: 1, name: "Requests" })).toBeInTheDocument();
    expect(screen.getByText("Shops that asked for an account in the app.")).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Requests" });
    await screen.findByRole("link", { name: "Sita Stores" });
    const headers = within(table).getAllByRole("columnheader").map((th) => th.textContent?.replace(/[↑↓↕]/g, ""));
    expect(headers).toEqual(["Business", "Contact person", "Phone", "E-mail", "Requested", "Status"]);

    expect(lastQuery().get("status")).toBe("pending");
    expect(lastQuery().get("page_size")).toBe("25");
    expect(lastQuery().get("sort")).toBeNull(); // the server's default is the queue order

    const link = within(table).getByRole("link", { name: "Sita Stores" });
    expect(link).toHaveAttribute("href", "/requests/r1");
    expect(link.closest("td")).toHaveClass("col-sticky");
    expect(within(table).getAllByText("9 Dec 2026, 4:30 pm")).toHaveLength(3);
    expect(within(table).getByText("Pending")).toBeInTheDocument();
    expect(within(table).getByText("Accepted")).toBeInTheDocument();
    expect(within(table).getByText("Rejected")).toBeInTheDocument();
  });

  it("hides Phone below 768px and E-mail below 1024px", async () => {
    serve(() => page([requestRow()]));
    renderRoutes("/requests");
    const table = await screen.findByRole("table", { name: "Requests" });
    await screen.findByRole("link", { name: "Sita Stores" });
    const phone = within(table).getByRole("columnheader", { name: "Phone" });
    const email = within(table).getByRole("columnheader", { name: "E-mail" });
    expect(phone).toHaveClass("hide-below-768");
    expect(email).toHaveClass("hide-below-1024");
  });

  it("puts the status and the search in the address bar and in the request", async () => {
    serve(() => page([requestRow()]));
    const { router } = renderRoutes("/requests");
    const user = userEvent.setup();
    await screen.findByRole("link", { name: "Sita Stores" });

    await user.selectOptions(screen.getByLabelText("Status"), "All");
    await waitFor(() => expect(router.state.location.search).toContain("status=all"));
    await waitFor(() => expect(lastQuery().get("status")).toBe("all"));

    await user.type(screen.getByLabelText("Search"), "sita");
    await waitFor(() => expect(router.state.location.search).toContain("q=sita"));
    await waitFor(() => expect(lastQuery().get("q")).toBe("sita"));
    expect(lastQuery().get("status")).toBe("all");

    await user.selectOptions(screen.getByLabelText("Status"), "Accepted");
    await waitFor(() => expect(lastQuery().get("status")).toBe("approved"));
    expect(router.state.location.search).toContain("status=approved");
  });

  it("offers Pending, Accepted, Rejected and All, with Pending first", async () => {
    serve(() => page([requestRow()]));
    renderRoutes("/requests");
    await screen.findByRole("link", { name: "Sita Stores" });
    const options = within(screen.getByLabelText("Status")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Pending", "Accepted", "Rejected", "All"]);
    expect(screen.getByLabelText("Search")).toHaveAttribute("placeholder", "Search by business, contact or username");
  });

  it("reads the filters from the address on first load and falls back for unknown values", async () => {
    serve(() => page([requestRow({ status: "rejected" })]));
    renderRoutes("/requests?status=rejected&q=sita&sort=-business_name&page=2");
    await screen.findByRole("table", { name: "Requests" });
    expect(lastQuery().get("status")).toBe("rejected");
    expect(lastQuery().get("q")).toBe("sita");
    expect(lastQuery().get("sort")).toBe("-business_name");
    expect(lastQuery().get("page")).toBe("2");
  });

  it("ignores an unknown status and sort in the address", async () => {
    serve(() => page([requestRow()]));
    renderRoutes("/requests?status=hacked&sort=password");
    await screen.findByRole("table", { name: "Requests" });
    expect(lastQuery().get("status")).toBe("pending");
    expect(lastQuery().get("sort")).toBeNull();
  });

  it("sorts by Requested and Business from the column headers", async () => {
    serve(() => page([requestRow()]));
    const { router } = renderRoutes("/requests?status=all");
    const user = userEvent.setup();
    const table = await screen.findByRole("table", { name: "Requests" });

    // All: newest first by default, so one click goes oldest first.
    await user.click(within(table).getByRole("button", { name: /Requested/ }));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("requested_at"));
    expect(router.state.location.search).toContain("sort=requested_at");

    await user.click(within(table).getByRole("button", { name: /Business/ }));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("business_name"));
  });

  it("says No requests waiting when nothing is pending", async () => {
    serve(() => page([]));
    renderRoutes("/requests");
    expect(await screen.findByText("No requests waiting")).toBeInTheDocument();
    expect(screen.getByText("When a shop asks for an account in the app, it will appear here.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("says No requests found with Clear filters when a filter matches nothing, and clears it", async () => {
    serve(() => page([]));
    const { router } = renderRoutes("/requests?status=rejected&q=zzz");
    const user = userEvent.setup();
    expect(await screen.findByText("No requests found")).toBeInTheDocument();
    expect(screen.getByText("Try a different word, or clear the filters.")).toBeInTheDocument();

    const clear = within(screen.getByText("No requests found").closest(".state-box") as HTMLElement).getByRole("button", {
      name: "Clear filters",
    });
    await user.click(clear);
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(await screen.findByText("No requests waiting")).toBeInTheDocument();
  });

  it("shows a loading skeleton, then the rows", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    serve(async () => {
      await gate;
      return page([requestRow()]);
    });
    renderRoutes("/requests");
    const table = await screen.findByRole("table", { name: "Requests" });
    expect(table).toHaveAttribute("aria-busy", "true");
    release?.();
    expect(await screen.findByRole("link", { name: "Sita Stores" })).toBeInTheDocument();
  });

  it("shows We could not load requests with a retry", async () => {
    let fail = true;
    serve(() => (fail ? jsonResponse(500, { detail: "boom" }) : page([requestRow()])));
    renderRoutes("/requests");
    const user = userEvent.setup();
    expect(await screen.findByText("We could not load requests.")).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try loading again" }));
    expect(await screen.findByRole("link", { name: "Sita Stores" })).toBeInTheDocument();
  });

  it("pages 25 at a time", async () => {
    serve((request) => {
      const current = Number(new URL(request.url).searchParams.get("page") ?? "1");
      return page([requestRow({ id: `r${current}` })], 30, current);
    });
    const { router } = renderRoutes("/requests");
    const user = userEvent.setup();
    expect(await screen.findByText("Showing 1–25 of 30 requests")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(router.state.location.search).toContain("page=2"));
    await waitFor(() => expect(lastQuery().get("page")).toBe("2"));
  });
});
