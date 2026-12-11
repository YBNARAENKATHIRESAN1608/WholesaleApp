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

describe("Audit log rows", () => {
  it("shows a system entry as System with a clock and sends actor=system for that filter", async () => {
    const user = userEvent.setup();
    const expired = entry({
      id: "e3",
      actor_id: null,
      actor_username: null,
      action: "order.expire",
      details: {},
    });
    serve(() => page([expired]));
    renderRoutes("/audit-log");

    const table = await screen.findByRole("table", { name: "Audit log" });
    const line = await within(table).findByRole("row", { name: /Cancelled unpaid order \(time ran out\)/ });
    const who = within(line).getByText("System");
    expect(who.closest(".audit-who")?.querySelector("svg")).not.toBeNull();

    await user.selectOptions(screen.getByLabelText("Who"), "System");
    await waitFor(() => expect(lastQuery().get("actor")).toBe("system"));
  });

  it("lists each admin in the Who filter", async () => {
    serve(() => page([entry()]));
    renderRoutes("/audit-log");
    const who = await screen.findByLabelText("Who");
    await waitFor(() => expect(within(who).getByRole("option", { name: "staff" })).toBeInTheDocument());
    expect(within(who).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Everyone",
      "owner",
      "staff",
      "System",
    ]);
    // The item types the owner can pick.
    const types = screen.getByLabelText("Item type");
    expect(within(types).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "All",
      "Order",
      "Payment",
      "Invoice",
      "Product",
      "Category",
      "Member",
      "Account request",
      "Banner",
      "Featured product",
      "Settings",
    ]);
  });

  it("shows an item that no longer exists as plain text, not a link", async () => {
    serve(() =>
      page([
        entry({
          id: "e4",
          action: "product.update",
          entity_type: "product",
          entity_id: "p9",
          entity_label: "Premium Tea 250 g",
          entity_exists: false,
        }),
      ]),
    );
    renderRoutes("/audit-log");

    const table = await screen.findByRole("table", { name: "Audit log" });
    const text = await within(table).findByText("Product Premium Tea 250 g");
    expect(text.closest("a")).toBeNull();
    expect(within(table).queryByRole("link", { name: /Premium Tea/ })).not.toBeInTheDocument();
  });

  it("shows an action code the panel does not know as the code itself", async () => {
    serve(() => page([entry({ id: "e5", action: "made.up" })]));
    renderRoutes("/audit-log");

    const table = await screen.findByRole("table", { name: "Audit log" });
    expect(await within(table).findByText("made.up")).toBeInTheDocument();
  });

  it("reads an order status change as what happened", async () => {
    serve(() => page([entry({ id: "e6", action: "order.status", details: { to: "confirmed" } })]));
    renderRoutes("/audit-log");

    const table = await screen.findByRole("table", { name: "Audit log" });
    expect(await within(table).findByText("Confirmed order")).toBeInTheDocument();
  });

  it("sorts by When, newest first by default", async () => {
    const user = userEvent.setup();
    serve(() => page([entry()]));
    const { router } = renderRoutes("/audit-log");

    const table = await screen.findByRole("table", { name: "Audit log" });
    expect(lastQuery().get("sort")).toBe("-created_at");
    const header = within(table).getByRole("columnheader", { name: /When/ });
    expect(header).toHaveAttribute("aria-sort", "descending");

    await user.click(within(header).getByRole("button"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("created_at"));
    expect(router.state.location.search).toContain("sort=created_at");
  });
});

describe("Audit log filters and states", () => {
  it("shows the reversed range message and sends no request", async () => {
    serve(() => page([entry()]));
    renderRoutes("/audit-log?from=2026-12-10&to=2026-12-09");

    expect(await screen.findByText("The end date is before the start date.")).toBeInTheDocument();
    expect(screen.getByLabelText("To")).toHaveAttribute("aria-invalid", "true");
    expect(listRequests).toHaveLength(0);
  });

  it("sends the dates and Clear filters resets the address bar", async () => {
    const user = userEvent.setup();
    serve(() => page([entry()]));
    const { router } = renderRoutes("/audit-log?from=2026-12-01&to=2026-12-09&type=order");

    await screen.findByRole("table", { name: "Audit log" });
    expect(lastQuery().get("from")).toBe("2026-12-01");
    expect(lastQuery().get("to")).toBe("2026-12-09");
    expect(lastQuery().get("entity_type")).toBe("order");

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    await waitFor(() => expect(lastQuery().get("from")).toBeNull());
    expect(lastQuery().get("entity_type")).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("ignores values in the address bar that are not real choices", async () => {
    serve(() => page([entry()]));
    renderRoutes("/audit-log?actor=nobody&type=gadget&from=2026-02-31&action=DROP%20TABLE&page=-3");

    await screen.findByRole("table", { name: "Audit log" });
    const query = lastQuery();
    expect(query.get("actor")).toBeNull();
    expect(query.get("entity_type")).toBeNull();
    expect(query.get("from")).toBeNull();
    expect(query.get("action")).toBeNull();
    expect(query.get("page")).toBe("1");
    expect(query.get("page_size")).toBe("25");
  });

  it("explains an empty log", async () => {
    serve(() => page([]));
    renderRoutes("/audit-log");

    expect(await screen.findByRole("heading", { name: "No entries yet" })).toBeInTheDocument();
    expect(screen.getByText("Changes made in this panel will be listed here.")).toBeInTheDocument();
  });

  it("explains an empty result for the filters and clears them", async () => {
    const user = userEvent.setup();
    serve(() => page([]));
    const { router } = renderRoutes("/audit-log?action=payment.mark_paid");

    expect(await screen.findByRole("heading", { name: "No entries match your filters" })).toBeInTheDocument();
    expect(screen.getByText("Try a different date range, or clear the filters.")).toBeInTheDocument();

    const clear = screen.getAllByRole("button", { name: "Clear filters" });
    await user.click(clear[clear.length - 1]);
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(await screen.findByRole("heading", { name: "No entries yet" })).toBeInTheDocument();
  });

  it("shows skeleton rows while loading", async () => {
    serve(() => new Promise(() => {}));
    const { container } = renderRoutes("/audit-log");

    await screen.findByRole("heading", { level: 1, name: "Audit log" });
    await waitFor(() => expect(container.querySelectorAll("tr.skeleton-row").length).toBeGreaterThan(0));
  });

  it("shows an error with a retry that loads the list", async () => {
    const user = userEvent.setup();
    let failing = true;
    serve(() => (failing ? jsonResponse(500, { detail: "boom", code: "server_error" }) : page([entry()])));
    renderRoutes("/audit-log");

    expect(await screen.findByText(/We could not load the audit log/)).toBeInTheDocument();
    failing = false;
    await user.click(screen.getByRole("button", { name: "Try loading again" }));
    expect(await screen.findByRole("table", { name: "Audit log" })).toBeInTheDocument();
  });

  it("goes to the last page when the address points past it", async () => {
    serve((request) => {
      const requested = Number(new URL(request.url).searchParams.get("page"));
      return page([entry()], 30, requested);
    });
    const { router } = renderRoutes("/audit-log?page=9");

    await waitFor(() => expect(router.state.location.search).toContain("page=2"));
  });
});

describe("Audit detail dialog", () => {
  const long = "x".repeat(5000);
  const rich = entry({
    id: "e7",
    action: "product.update",
    entity_type: "product",
    entity_id: "p1",
    entity_label: "Premium Tea 250 g",
    details: {
      changed: { title: ["Old", "New"] },
      nested: { a: { b: 1 } },
      note: long,
      empty: {},
    },
  });

  it("opens from the address bar and shows the summary, the field table and the note about secrets", async () => {
    serve(() => page([rich]), { "GET /admin/audit-log/e7": rich });
    renderRoutes("/audit-log?entry=e7");

    const dialog = await screen.findByRole("dialog", { name: "Changed product" });
    expect(within(dialog).getByText("When")).toBeInTheDocument();
    expect(within(dialog).getByText("Who")).toBeInTheDocument();
    expect(within(dialog).getByText("Item")).toBeInTheDocument();
    expect(within(dialog).getByText("Entry number")).toBeInTheDocument();
    expect(within(dialog).getByText("e7")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Product Premium Tea 250 g" })).toHaveAttribute(
      "href",
      "/products/p1",
    );
    expect(within(dialog).getByText("Passwords and secret keys are never stored in the log.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Close details" })).toBeInTheDocument();
  });

  it("lists nested values as indented rows and shows a 5,000-character value in full", async () => {
    serve(() => page([rich]), { "GET /admin/audit-log/e7": rich });
    renderRoutes("/audit-log?entry=e7");

    const dialog = await screen.findByRole("dialog", { name: "Changed product" });
    const table = within(dialog).getByRole("table");
    const title = within(table).getByRole("rowheader", { name: "changed.title" });
    expect(title).toHaveStyle({ paddingLeft: "24px" });
    expect(within(table).getByRole("cell", { name: "Old, New" })).toBeInTheDocument();
    const deep = within(table).getByRole("rowheader", { name: "nested.a.b" });
    expect(deep).toHaveStyle({ paddingLeft: "40px" });
    expect(deep.nextElementSibling).toHaveTextContent("1");
    expect(within(table).getByRole("rowheader", { name: "empty" })).toBeInTheDocument();

    const cell = within(table).getByRole("rowheader", { name: "note" }).nextElementSibling as HTMLElement;
    expect(cell.textContent).toBe(long);
    expect(cell.textContent).not.toContain("…");
  });

  it("holds the raw JSON in a focusable region named Raw details, as text", async () => {
    const hostile = entry({ id: "e8", details: { note: "<img src=x onerror=alert(1)>" } });
    serve(() => page([hostile]), { "GET /admin/audit-log/e8": hostile });
    renderRoutes("/audit-log?entry=e8");

    // The heading is the phrase only once the entry has loaded.
    const dialog = await screen.findByRole("dialog", { name: "Marked order paid" });
    expect(within(dialog).getByText("Show raw details")).toBeInTheDocument();
    const raw = within(dialog).getByLabelText("Raw details");
    expect(raw.tagName).toBe("PRE");
    expect(raw).toHaveAttribute("tabindex", "0");
    expect(raw.textContent).toContain('"note": "<img src=x onerror=alert(1)>"');
    expect(dialog.querySelector("img")).toBeNull();
  });

  it("says so when the entry has no saved details", async () => {
    const bare = entry({ id: "e9", details: {} });
    serve(() => page([bare]), { "GET /admin/audit-log/e9": bare });
    renderRoutes("/audit-log?entry=e9");

    const dialog = await screen.findByRole("dialog", { name: "Marked order paid" });
    expect(within(dialog).getByText("Nothing more was saved for this entry.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("table")).not.toBeInTheDocument();
  });

  it("closes on Esc and returns focus to the View details button", async () => {
    const user = userEvent.setup();
    serve(() => page([rich]), { "GET /admin/audit-log/e7": rich });
    const { router } = renderRoutes("/audit-log");

    const table = await screen.findByRole("table", { name: "Audit log" });
    const button = await within(table).findByRole("button", { name: /View details/ });
    await user.click(button);
    await screen.findByRole("dialog", { name: "Changed product" });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(router.state.location.search).not.toContain("entry=");
    expect(button).toHaveFocus();
  });

  it("closes on a click on the dimmed area", async () => {
    const user = userEvent.setup();
    serve(() => page([rich]), { "GET /admin/audit-log/e7": rich });
    renderRoutes("/audit-log?entry=e7");

    const dialog = await screen.findByRole("dialog", { name: "Changed product" });
    await user.click(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("says when the entry cannot be found", async () => {
    serve(() => page([entry()]), {
      "GET /admin/audit-log/gone": jsonResponse(404, { detail: "Not found", code: "not_found" }),
    });
    renderRoutes("/audit-log?entry=gone");

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("We could not find that entry.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Close details" })).toBeInTheDocument();
  });

  it("offers a retry when the entry cannot be read", async () => {
    serve(() => page([entry()]), {
      "GET /admin/audit-log/bad": jsonResponse(500, { detail: "boom", code: "server_error" }),
    });
    renderRoutes("/audit-log?entry=bad");

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("button", { name: "Try loading again" })).toBeInTheDocument();
  });
});
