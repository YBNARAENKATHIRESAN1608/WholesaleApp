import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminSession,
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
