import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adminSession, mockApi, renderRoutes, resetSupabase, type MockRequest } from "../../test/utils";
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
