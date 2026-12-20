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
import type { MemberOut, Page } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

function member(overrides: Partial<MemberOut> = {}): MemberOut {
  return {
    id: "m1",
    username: "ramesh",
    role: "member",
    business_name: "Ramesh Traders",
    contact_name: "Ramesh Kumar",
    phone: "9876543210",
    email: null,
    gstin: null,
    address: null,
    state: null,
    state_code: null,
    is_active: true,
    must_change_password: false,
    credit_allowed: false,
    created_at: "2026-12-09T11:00:00Z",
    updated_at: "2026-12-09T11:00:00Z",
    ...overrides,
  };
}

function page(items: MemberOut[], total = items.length, pageNumber = 1): Page<MemberOut> {
  return { items, page: pageNumber, page_size: 25, total };
}

const owner = member({
  id: "m0",
  username: "owner",
  role: "admin",
  business_name: "Wholesale HQ",
  must_change_password: false,
});
const newcomer = member({
  id: "m2",
  username: "sita",
  business_name: "Sita Stores",
  must_change_password: true,
});
const closed = member({ id: "m3", username: "old", business_name: "Old Shop", is_active: false });

let requests: MockRequest[];

function serve(handler: (request: MockRequest) => unknown) {
  requests = [];
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/members": (request: MockRequest) => {
      requests.push(request);
      return handler(request);
    },
  });
}

const lastQuery = () => new URL(requests[requests.length - 1].url).searchParams;

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Members list", () => {
  it("lists accounts with type and status badges, You, and Has not signed in yet", async () => {
    serve(() => page([owner, newcomer, closed]));
    renderRoutes("/members");

    await screen.findByRole("link", { name: "owner" }); // the table is on screen from the start, with skeletons
    const table = screen.getByRole("table", { name: "Members" });
    const ownerRow = within(table).getByRole("row", { name: /owner/ });
    expect(within(ownerRow).getByText("You")).toBeInTheDocument();
    expect(within(ownerRow).getByText("Admin")).toBeInTheDocument();
    expect(within(ownerRow).getByText("Active")).toBeInTheDocument();
    expect(within(ownerRow).getByRole("link", { name: "owner" })).toHaveAttribute("href", "/members/m0");

    const sitaRow = within(table).getByRole("row", { name: /sita/ });
    expect(within(sitaRow).getByText("Member")).toBeInTheDocument();
    expect(within(sitaRow).getByText("Has not signed in yet")).toBeInTheDocument();
    expect(within(sitaRow).queryByText("You")).not.toBeInTheDocument();

    const oldRow = within(table).getByRole("row", { name: /old/ });
    expect(within(oldRow).getByText("Deactivated")).toBeInTheDocument();
    expect(within(oldRow).queryByText("Has not signed in yet")).not.toBeInTheDocument();

    expect(screen.getByRole("heading", { level: 1, name: "Members" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add member" })).toHaveAttribute("href", "/members/new");
  });

  it("has a Credit column: Credit on badge, muted Off, and Not used for admins", async () => {
    const withCredit = member({ id: "m4", username: "kavi", business_name: "Kavi Mart", credit_allowed: true });
    serve(() => page([owner, newcomer, withCredit]));
    renderRoutes("/members");

    await screen.findByRole("link", { name: "kavi" });
    const table = screen.getByRole("table", { name: "Members" });
    expect(within(table).getByRole("columnheader", { name: "Credit" })).toBeInTheDocument();
    expect(within(within(table).getByRole("row", { name: /kavi/ })).getByText("Credit on")).toBeInTheDocument();
    expect(within(within(table).getByRole("row", { name: /sita/ })).getByText("Off")).toBeInTheDocument();
    expect(within(within(table).getByRole("row", { name: /owner/ })).getByText("Not used")).toBeInTheDocument();
  });

  it("asks for 25 per page, newest first, and truncates a long business name with a title", async () => {
    const longName = "B".repeat(120);
    serve(() => page([member({ business_name: longName })]));
    renderRoutes("/members");

    expect(await screen.findByText(longName)).toHaveAttribute("title", longName);
    expect(lastQuery().get("page_size")).toBe("25");
    expect(lastQuery().get("sort")).toBe("-created_at");
    expect(lastQuery().get("page")).toBe("1");
  });

  it("shows five skeleton rows while the first load runs", async () => {
    serve(() => new Promise(() => {}));
    renderRoutes("/members");

    const table = await screen.findByRole("table", { name: "Members" });
    expect(table).toHaveAttribute("aria-busy", "true");
    expect(table.querySelectorAll(".skeleton-row")).toHaveLength(5);
  });

  it("uses the singular for one member", async () => {
    serve(() => page([owner]));
    renderRoutes("/members");

    expect(await screen.findByText("Showing 1–1 of 1 member")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("Next page requests page 2, keeps the first page's rows meanwhile, and keeps it in the address", async () => {
    let release: (() => void) | undefined;
    serve((request) => {
      const pageNumber = Number(new URL(request.url).searchParams.get("page"));
      if (pageNumber === 2) {
        return new Promise((resolve) => {
          release = () => resolve(page([closed], 26, 2));
        });
      }
      return page([owner], 26, 1);
    });
    const { router } = renderRoutes("/members");
    const user = userEvent.setup();

    expect(await screen.findByText("Showing 1–25 of 26 members")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));

    expect(router.state.location.search).toBe("?page=2");
    // While page 2 loads the table says so and still shows the old rows.
    expect(await screen.findByRole("table", { name: "Members" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("link", { name: "owner" })).toBeInTheDocument();
    release?.();
    expect(await screen.findByRole("link", { name: "old" })).toBeInTheDocument();
    expect(lastQuery().get("page")).toBe("2");
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("starts from the page in the address", async () => {
    serve(() => page([closed], 30, 2));
    renderRoutes("/members?page=2");

    expect(await screen.findByRole("link", { name: "old" })).toBeInTheDocument();
    expect(lastQuery().get("page")).toBe("2");
    expect(screen.getByText("Showing 26–30 of 30 members")).toBeInTheDocument();
  });

  it("ignores a sort or page it does not know", async () => {
    serve(() => page([owner]));
    renderRoutes("/members?sort=password&page=-4");

    await screen.findByRole("link", { name: "owner" });
    expect(lastQuery().get("sort")).toBe("-created_at");
    expect(lastQuery().get("page")).toBe("1");
  });
});

describe("Members list filters", () => {
  it("waits 300 ms after typing, then puts q in the address and asks the server once", async () => {
    serve(() => page([owner]));
    const { router } = renderRoutes("/members");
    const user = userEvent.setup();
    await screen.findByRole("link", { name: "owner" });
    const before = requests.length;

    await user.type(screen.getByRole("searchbox", { name: "Search" }), "ram");
    // Nothing is sent while the admin is still typing.
    expect(requests).toHaveLength(before);

    await waitFor(() => expect(router.state.location.search).toBe("?q=ram"));
    await waitFor(() => expect(lastQuery().get("q")).toBe("ram"));
    expect(requests).toHaveLength(before + 1);
    expect(lastQuery().get("page")).toBe("1");
  });

  it("has the search hint from the design and the Account type and Status choices", async () => {
    serve(() => page([owner]));
    renderRoutes("/members");
    await screen.findByRole("link", { name: "owner" });

    expect(screen.getByPlaceholderText("Search by username, business or phone")).toBeInTheDocument();
    const type = screen.getByRole("combobox", { name: "Account type" });
    expect(within(type).getAllByRole("option").map((o) => o.textContent)).toEqual(["All", "Members", "Admins"]);
    const status = screen.getByRole("combobox", { name: "Status" });
    expect(within(status).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "All",
      "Active",
      "Deactivated",
    ]);
  });

  it("changes the request when Account type and Status are chosen", async () => {
    serve(() => page([owner]));
    const { router } = renderRoutes("/members?page=2");
    const user = userEvent.setup();
    await screen.findByRole("link", { name: "owner" });

    await user.selectOptions(screen.getByRole("combobox", { name: "Account type" }), "Admins");
    await waitFor(() => expect(lastQuery().get("role")).toBe("admin"));
    expect(lastQuery().get("page")).toBe("1"); // a new filter starts again from page 1
    expect(router.state.location.search).toBe("?type=admin");

    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "Deactivated");
    await waitFor(() => expect(lastQuery().get("is_active")).toBe("false"));
    expect(lastQuery().get("role")).toBe("admin");

    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "Active");
    await waitFor(() => expect(lastQuery().get("is_active")).toBe("true"));
  });

  it("shows Clear filters only while a filter is active, and clears them all", async () => {
    serve(() => page([owner]));
    const { router } = renderRoutes("/members");
    const user = userEvent.setup();
    await screen.findByRole("link", { name: "owner" });
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "Active");
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "sita");
    await waitFor(() => expect(router.state.location.search).toContain("q=sita"));

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    await waitFor(() => expect(lastQuery().get("q")).toBeNull());
    expect(lastQuery().get("is_active")).toBeNull();
  });

  it("reads the filters from the address", async () => {
    serve(() => page([owner]));
    renderRoutes("/members?q=ram&type=member&status=deactivated");
    await screen.findByRole("link", { name: "owner" });

    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("ram");
    expect(screen.getByRole("combobox", { name: "Account type" })).toHaveValue("member");
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveValue("deactivated");
    expect(lastQuery().get("q")).toBe("ram");
    expect(lastQuery().get("role")).toBe("member");
    expect(lastQuery().get("is_active")).toBe("false");
  });

  it("sorts by username, business name and created, and keeps the sort in the address", async () => {
    serve(() => page([owner]));
    const { router } = renderRoutes("/members");
    const user = userEvent.setup();
    await screen.findByRole("link", { name: "owner" });
    const header = (name: string) => screen.getByRole("columnheader", { name });

    expect(header("Created")).toHaveAttribute("aria-sort", "descending");

    await user.click(within(header("Username")).getByRole("button"));
    await waitFor(() => expect(router.state.location.search).toBe("?sort=username"));
    expect(lastQuery().get("sort")).toBe("username");
    expect(header("Username")).toHaveAttribute("aria-sort", "ascending");

    await user.click(within(header("Username")).getByRole("button"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("-username"));
    expect(header("Username")).toHaveAttribute("aria-sort", "descending");

    await user.click(within(header("Business name")).getByRole("button"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("business_name"));

    await user.click(within(header("Created")).getByRole("button"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("created_at"));
    await user.click(within(header("Created")).getByRole("button"));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(lastQuery().get("sort")).toBe("-created_at");
  });

  it("does not make Contact person, Phone or the badges sortable", async () => {
    serve(() => page([owner]));
    renderRoutes("/members");
    await screen.findByRole("link", { name: "owner" });
    for (const name of ["Contact person", "Phone", "Account type", "Status"]) {
      expect(screen.getByRole("columnheader", { name })).not.toHaveAttribute("aria-sort");
    }
  });
});

describe("Members list empty and error states", () => {
  it("says No retailers yet with Add member when nothing exists", async () => {
    serve(() => page([]));
    renderRoutes("/members");

    expect(await screen.findByText("No retailers yet")).toBeInTheDocument();
    expect(screen.getByText("Add a member so a shop can sign in and order.")).toBeInTheDocument();
    const add = screen.getAllByRole("link", { name: "Add member" });
    expect(add).toHaveLength(2); // the header action and the empty state
    expect(add[1]).toHaveAttribute("href", "/members/new");
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Pagination" })).not.toBeInTheDocument();
  });

  it("says No members found with Clear filters when the filters match nothing", async () => {
    serve(() => page([]));
    const { router } = renderRoutes("/members?q=zzz");
    const user = userEvent.setup();

    expect(await screen.findByText("No members found")).toBeInTheDocument();
    expect(screen.getByText("Try a different name, or clear the filters.")).toBeInTheDocument();
    expect(screen.queryByText("No retailers yet")).not.toBeInTheDocument();

    const clearButtons = screen.getAllByRole("button", { name: "Clear filters" });
    await user.click(clearButtons[clearButtons.length - 1]);
    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("shows the load error with Try loading again, which asks the server again", async () => {
    let fail = true;
    serve(() => (fail ? jsonResponse(500, { detail: "boom", code: "server_error" }) : page([owner])));
    renderRoutes("/members");
    const user = userEvent.setup();

    expect(
      await screen.findByText("We could not load members.", { exact: false }),
    ).toBeInTheDocument();
    expect(screen.getByText("Check your internet connection and try again.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    const before = requests.length;
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try loading again" }));
    expect(await screen.findByRole("link", { name: "owner" })).toBeInTheDocument();
    expect(requests.length).toBeGreaterThan(before);
    expect(screen.queryByText("We could not load members.", { exact: false })).not.toBeInTheDocument();
  });
});
