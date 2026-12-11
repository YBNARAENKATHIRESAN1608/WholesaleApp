import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adminSession, mockApi, renderRoutes, resetSupabase, type MockRequest } from "../../test/utils";
import type { AuditEntry } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

function entry(overrides: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: "e1",
    created_at: "2026-12-09T11:00:00Z",
    actor_id: "a1",
    actor_username: "owner",
    action: "payment.mark_paid",
    entity_type: "order",
    entity_id: "o1",
    entity_label: "ORD/26-27/00001",
    entity_exists: true,
    details: { note: "Cash received at the shop" },
    ...overrides,
  };
}

function page(items: AuditEntry[], total = items.length, pageNumber = 1) {
  return { items, page: pageNumber, page_size: 25, total };
}

const filters = {
  actors: [
    { id: "5b0c1d22-0000-4000-8000-0000000000a1", username: "owner" },
    { id: "5b0c1d22-0000-4000-8000-0000000000a2", username: "staff" },
  ],
  actions: ["payment.mark_paid", "order.status"],
  entity_types: ["order", "payment"],
};

let listRequests: MockRequest[];
const lastQuery = () => new URL(listRequests[listRequests.length - 1].url).searchParams;

function serve(
  handler: (request: MockRequest) => unknown,
  extra: Record<string, unknown> = {},
) {
  listRequests = [];
  return mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/audit-log": (request: MockRequest) => {
      listRequests.push(request);
      return handler(request);
    },
    "GET /admin/audit-log/filters": filters,
    ...extra,
  });
}

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Audit log, filter and read an entry (tracer)", () => {
  it("filters by Action, shows the plain phrase, who and the item link, and opens the details", async () => {
    const user = userEvent.setup();
    const paid = entry();
    serve(
      (request) =>
        new URL(request.url).searchParams.get("action") === "payment.mark_paid"
          ? page([paid])
          : page([paid, entry({ id: "e2", action: "banner.create", entity_type: "banner", entity_id: "b1", entity_label: "Diwali offer" })]),
      { "GET /admin/audit-log/e1": paid },
    );
    const { router } = renderRoutes("/audit-log");

    expect(await screen.findByRole("heading", { level: 1, name: "Audit log" })).toBeInTheDocument();
    expect(
      screen.getByText("A record of every change made in this panel. Entries cannot be edited or deleted."),
    ).toBeInTheDocument();
    // The sidebar has the item, and the page has no button besides the filters and row actions.
    expect(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Audit log" })).toHaveAttribute(
      "href",
      "/audit-log",
    );

    const table = await screen.findByRole("table", { name: "Audit log" });
    expect(await within(table).findByText("Added banner")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Action"), "Marked order paid");

    await waitFor(() => expect(lastQuery().get("action")).toBe("payment.mark_paid"));
    expect(router.state.location.search).toContain("action=payment.mark_paid");
    await waitFor(() => expect(within(table).queryByText("Added banner")).not.toBeInTheDocument());

    const line = within(table).getByRole("row", { name: /Marked order paid/ });
    expect(within(line).getByText("9 Dec 2026, 4:30 pm")).toBeInTheDocument();
    expect(within(line).getByText("owner")).toBeInTheDocument();
    expect(within(line).getByText("Marked order paid")).toBeInTheDocument();
    expect(within(line).getByRole("link", { name: "Order ORD/26-27/00001" })).toHaveAttribute("href", "/orders/o1");

    const button = within(line).getByRole("button", { name: /View details/ });
    await user.click(button);

    const dialog = await screen.findByRole("dialog", { name: "Marked order paid" });
    expect(router.state.location.search).toContain("entry=e1");
    expect(within(dialog).getByText("9 Dec 2026, 4:30 pm")).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: "What changed" })).toBeInTheDocument();
    expect(within(dialog).getByText("note")).toBeInTheDocument();
    expect(within(dialog).getByText("Cash received at the shop")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Close details" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(router.state.location.search).not.toContain("entry=");
    expect(button).toHaveFocus();
  });
});
