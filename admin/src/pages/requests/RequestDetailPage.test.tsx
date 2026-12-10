import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestOut, requestRow } from "../../test/requestFixtures";
import { adminSession, mockApi, renderRoutes, resetSupabase, type MockRequest } from "../../test/utils";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Request detail: tracer", () => {
  async function runAccept(emailQueued: boolean) {
    const posts: MockRequest[] = [];
    let pendingRequests = 1;
    let current = requestOut();
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/counters": () => ({ placed_orders: 0, pending_requests: pendingRequests }),
      "GET /admin/account-requests": { items: [requestRow()], page: 1, page_size: 25, total: 1 },
      "GET /admin/account-requests/r1": () => current,
      "POST /admin/account-requests/r1/approve": (request: MockRequest) => {
        posts.push(request);
        pendingRequests = 0;
        current = requestOut({
          status: "approved",
          decided_at: "2026-12-10T05:00:00Z",
          decided_by_username: "owner",
        });
        return { request: current, email_queued: emailQueued };
      },
    });
    renderRoutes("/requests");
    const user = userEvent.setup();

    // The sidebar shows the waiting request.
    expect(await screen.findByRole("link", { name: "Requests, 1 new" })).toBeInTheDocument();

    await user.click(await screen.findByRole("link", { name: "Sita Stores" }));
    expect(await screen.findByRole("heading", { level: 1, name: /Sita Stores/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Accept request" }));
    const dialog = await screen.findByRole("dialog", { name: "Accept Sita Stores?" });
    expect(
      within(dialog).getByText(
        "sita will be able to log in straight away. We will e-mail sita@example.com to tell them.",
      ),
    ).toBeInTheDocument();
    expect(posts).toHaveLength(0); // nothing is sent until the dialog is confirmed
    await user.click(within(dialog).getByRole("button", { name: "Accept request" }));

    await waitFor(() => expect(posts).toHaveLength(1));
  }

  it("shows the waiting request in the sidebar, opens it and accepts it (e-mailed)", async () => {
    await runAccept(true);
    expect(
      await screen.findByText("Request accepted. Sita Stores can log in now and has been e-mailed."),
    ).toBeInTheDocument();
    expect(await screen.findByText("Accepted by owner on 10 Dec 2026, 10:30 am.")).toBeInTheDocument();
    expect(screen.getByText("sita can log in.")).toBeInTheDocument();
    // The counters are read again at once: the badge goes away.
    const nav = screen.getByRole("navigation", { name: "Main" });
    await waitFor(() => expect(within(nav).getByRole("link", { name: "Requests" })).toBeInTheDocument());
  });

  it("tells the owner to speak to the retailer when no e-mail sender is set up", async () => {
    await runAccept(false);
    expect(
      await screen.findByText(
        "Request accepted. E-mail is not set up yet, so tell Sita Stores yourself that they can log in.",
      ),
    ).toBeInTheDocument();
  });
});
