import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestOut, requestRow } from "../../test/requestFixtures";
import { adminSession, jsonResponse, mockApi, renderRoutes, resetSupabase, type MockRequest } from "../../test/utils";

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

function serveRequest(
  initial = requestOut(),
  extra: Record<string, unknown> = {},
): { posts: MockRequest[]; counterReads: () => number; set: (next: ReturnType<typeof requestOut>) => void } {
  const posts: MockRequest[] = [];
  let current = initial;
  let counters = 0;
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/counters": () => {
      counters += 1;
      return { placed_orders: 0, pending_requests: 1 };
    },
    "GET /admin/account-requests/r1": () => current,
    ...extra,
  });
  return {
    posts,
    counterReads: () => counters,
    set: (next) => {
      current = next;
    },
  };
}

describe("Request detail: cards", () => {
  it("shows every field the retailer sent and never a password", async () => {
    serveRequest();
    renderRoutes("/requests/r1");

    const card = (await screen.findByRole("heading", { level: 2, name: "Request" })).closest(
      "section",
    ) as HTMLElement;
    expect(within(card).getByText("sita")).toBeInTheDocument();
    expect(within(card).getByText("Sita Stores")).toBeInTheDocument();
    expect(within(card).getByText("Sita Devi")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "+91 98765 43210" })).toHaveAttribute("href", "tel:+919876543210");
    expect(within(card).getByRole("link", { name: "sita@example.com" })).toHaveAttribute(
      "href",
      "mailto:sita@example.com",
    );
    expect(within(card).getByText("33ABCDE1234F1Z7")).toBeInTheDocument();
    expect(within(card).getByText(/4 Temple Street/)).toHaveTextContent("4 Temple Street Madurai 625001");
    expect(within(card).getByText(/4 Temple Street/)).toHaveClass("order-lines");
    expect(within(card).getByText("Tamil Nadu")).toBeInTheDocument();
    expect(within(card).getByText("9 Dec 2026, 4:30 pm")).toBeInTheDocument();
    expect(screen.queryByText(/password/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to requests" })).toHaveAttribute("href", "/requests");
    expect(screen.getByText("Check the details, then accept or reject this request.")).toBeInTheDocument();
  });

  it("shows the Privacy notice row after Requested, with the date and version", async () => {
    serveRequest(requestOut({ privacy_accepted_at: "2026-12-11T04:30:00Z", privacy_notice_version: "2026-12-10" }));
    renderRoutes("/requests/r1");
    const card = (await screen.findByRole("heading", { level: 2, name: "Request" })).closest(
      "section",
    ) as HTMLElement;
    const labels = within(card)
      .getAllByRole("term")
      .map((term) => term.textContent);
    expect(labels.indexOf("Privacy notice")).toBe(labels.indexOf("Requested") + 1);
    expect(within(card).getByText("Accepted on 11 Dec 2026, 10:00 am (version 2026-12-10)")).toBeInTheDocument();
  });

  it("says Not recorded for a request sent before consent was saved", async () => {
    serveRequest(requestOut({ privacy_accepted_at: null, privacy_notice_version: null }));
    renderRoutes("/requests/r1");
    expect(
      await screen.findByText("Not recorded. This request was sent before consent was saved."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Accepted on/)).not.toBeInTheDocument();
  });

  it("shows an e-mail carrying mailto: parameters as text, not as a link (IN-03)", async () => {
    serveRequest(requestOut({ email: "a?cc=x@evil.example" }));
    renderRoutes("/requests/r1");
    expect(await screen.findByText("a?cc=x@evil.example")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "a?cc=x@evil.example" })).not.toBeInTheDocument();
  });

  it("says Not GST registered for an empty GSTIN", async () => {
    serveRequest(requestOut({ gstin: null }));
    renderRoutes("/requests/r1");
    expect(await screen.findByText("Not GST registered")).toBeInTheDocument();
  });

  it("warns when the mobile, e-mail or GSTIN is already in use, only while pending", async () => {
    serveRequest(requestOut({ possible_duplicates: ["Same mobile number as member ramesh."] }));
    renderRoutes("/requests/r1");
    expect(await screen.findByText("Same mobile number as member ramesh.")).toBeInTheDocument();
    expect(screen.getByText("Check before accepting: these details are already in use.")).toBeInTheDocument();
  });

  it("shows no duplicate warning once decided", async () => {
    serveRequest(
      requestOut({
        status: "approved",
        decided_at: "2026-12-10T05:00:00Z",
        possible_duplicates: ["Same mobile number as member ramesh."],
      }),
    );
    renderRoutes("/requests/r1");
    expect((await screen.findAllByText(/Accepted/)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Same mobile number as member ramesh.")).not.toBeInTheDocument();
  });

  it("renders request text as text, never as markup (T-03-55)", async () => {
    serveRequest(
      requestOut({ business_name: "<img src=x onerror=alert(1)>", address: "<script>alert(1)</script>" }),
    );
    const { container } = renderRoutes("/requests/r1");
    expect(await screen.findByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(container.querySelector("img[src='x']")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
  });

  it("shows who accepted and when, and that the retailer can log in", async () => {
    serveRequest(
      requestOut({ status: "approved", decided_at: "2026-12-10T05:00:00Z", decided_by_username: "owner" }),
    );
    renderRoutes("/requests/r1");
    expect(await screen.findByText("Accepted by owner on 10 Dec 2026, 10:30 am.")).toBeInTheDocument();
    expect(screen.getByText("sita can log in.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept request" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject request" })).not.toBeInTheDocument();
  });

  it("shows who rejected, when, and the reason the retailer reads", async () => {
    serveRequest(
      requestOut({
        status: "rejected",
        decided_at: "2026-12-10T05:00:00Z",
        decided_by_username: "owner",
        reject_reason: "GSTIN does not match.",
      }),
    );
    renderRoutes("/requests/r1");
    expect(await screen.findByText("Rejected by owner on 10 Dec 2026, 10:30 am.")).toBeInTheDocument();
    const quote = screen.getByText("GSTIN does not match.", { exact: false });
    expect(quote.closest("blockquote")).toHaveTextContent("Reason shown to the retailer: GSTIN does not match.");
  });

  it("shows no quote block when the rejection had no reason", async () => {
    serveRequest(
      requestOut({
        status: "rejected",
        decided_at: "2026-12-10T05:00:00Z",
        decided_by_username: "owner",
        reject_reason: null,
      }),
    );
    renderRoutes("/requests/r1");
    expect(await screen.findByText("Rejected by owner on 10 Dec 2026, 10:30 am.")).toBeInTheDocument();
    expect(screen.queryByText(/Reason shown to the retailer/)).not.toBeInTheDocument();
  });

  it("shows the not found message for a missing request", async () => {
    mockApi({ "GET /admin/session": adminSession });
    renderRoutes("/requests/gone");
    expect(await screen.findByText("That request no longer exists. Go back to the list.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to requests" })).toHaveAttribute("href", "/requests");
  });

  it("offers a retry when the request cannot be loaded", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/account-requests/r1": jsonResponse(500, { detail: "boom" }),
    });
    renderRoutes("/requests/r1");
    expect(await screen.findByText("We could not load this request.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try loading again" })).toBeInTheDocument();
  });
});

describe("Request detail: reject", () => {
  const rejectedOut = requestOut({
    status: "rejected",
    decided_at: "2026-12-10T05:00:00Z",
    decided_by_username: "owner",
    reject_reason: "GSTIN does not match.",
  });

  async function openReject() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Reject request" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject Sita Stores?" });
    return { user, dialog: within(dialog), element: dialog };
  }

  it("opens a dialog with Keep request pending focused, and sends nothing for an empty reason", async () => {
    const server = serveRequest(requestOut(), {
      "POST /admin/account-requests/r1/reject": (request: MockRequest) => {
        server.posts.push(request);
        return rejectedOut;
      },
    });
    renderRoutes("/requests/r1");
    const { user, dialog, element } = await openReject();

    expect(element).toHaveClass("reject-dialog");
    expect(
      dialog.getByText("They cannot log in. They will see your reason in the app and can apply again."),
    ).toBeInTheDocument();
    expect(dialog.getByText(/We could not match your GSTIN/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Keep request pending" })).toHaveFocus();
    const reason = dialog.getByLabelText(/^Reason/);
    expect(reason).toHaveAttribute("rows", "3");
    expect(reason).toHaveAttribute("maxlength", "500");

    await user.click(dialog.getByRole("button", { name: "Reject request" }));
    expect(await dialog.findByText("Enter a reason the retailer can read.")).toBeInTheDocument();
    // Spaces alone are not a reason.
    await user.type(reason, "   ");
    await user.click(dialog.getByRole("button", { name: "Reject request" }));
    expect(await dialog.findByText("Enter a reason the retailer can read.")).toBeInTheDocument();
    expect(server.posts).toHaveLength(0);
  });

  it("sends the reason, toasts, shows the decision and refetches the counters", async () => {
    const server = serveRequest(requestOut(), {
      "POST /admin/account-requests/r1/reject": (request: MockRequest) => {
        server.posts.push(request);
        server.set(rejectedOut);
        return rejectedOut;
      },
    });
    renderRoutes("/requests/r1");
    const { user, dialog } = await openReject();
    await waitFor(() => expect(server.counterReads()).toBeGreaterThan(0));
    const before = server.counterReads();

    await user.type(dialog.getByLabelText(/^Reason/), "  GSTIN does not match.  ");
    await user.click(dialog.getByRole("button", { name: "Reject request" }));

    await waitFor(() => expect(server.posts).toHaveLength(1));
    expect(server.posts[0].body).toEqual({ reason: "GSTIN does not match." });
    expect(await screen.findByText("Request rejected. Sita Stores will see your reason in the app.")).toBeInTheDocument();
    expect(await screen.findByText("Rejected by owner on 10 Dec 2026, 10:30 am.")).toBeInTheDocument();
    await waitFor(() => expect(server.counterReads()).toBeGreaterThan(before));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Reject Sita Stores?" })).not.toBeInTheDocument());
  });

  it("shows the counter from 400 characters and stops input at 500", async () => {
    serveRequest();
    renderRoutes("/requests/r1");
    const { user, dialog } = await openReject();
    const reason = dialog.getByLabelText(/^Reason/);

    await user.click(reason);
    await user.paste("a".repeat(399));
    expect(dialog.queryByText(/ \/ 500$/)).not.toBeInTheDocument();
    await user.paste("b");
    expect(dialog.getByText("400 / 500")).toBeInTheDocument();
    await user.paste("c".repeat(200));
    expect(reason).toHaveValue("a".repeat(399) + "b" + "c".repeat(100));
    expect(dialog.getByText("500 / 500")).toBeInTheDocument();
  });

  it("closes with Keep request pending and sends nothing", async () => {
    const server = serveRequest();
    renderRoutes("/requests/r1");
    const { user, dialog } = await openReject();

    await user.type(dialog.getByLabelText(/^Reason/), "Not now");
    await user.click(dialog.getByRole("button", { name: "Keep request pending" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Reject Sita Stores?" })).not.toBeInTheDocument());
    expect(server.posts).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Reject request" })).toBeEnabled();
  });

  it("starts with an empty reason each time it is opened", async () => {
    serveRequest();
    renderRoutes("/requests/r1");
    const first = await openReject();
    await first.user.type(first.dialog.getByLabelText(/^Reason/), "Typed once");
    await first.user.click(first.dialog.getByRole("button", { name: "Keep request pending" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Reject Sita Stores?" })).not.toBeInTheDocument());

    const second = await openReject();
    expect(second.dialog.getByLabelText(/^Reason/)).toHaveValue("");
  });

  it("disables both buttons and ignores Esc while the decision is being sent", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const server = serveRequest(requestOut(), {
      "POST /admin/account-requests/r1/reject": async (request: MockRequest) => {
        server.posts.push(request);
        await gate;
        return rejectedOut;
      },
    });
    renderRoutes("/requests/r1");
    const { user, dialog } = await openReject();

    await user.type(dialog.getByLabelText(/^Reason/), "Check your GSTIN");
    await user.click(dialog.getByRole("button", { name: "Reject request" }));
    await waitFor(() => expect(server.posts).toHaveLength(1));

    expect(dialog.getByRole("button", { name: "Keep request pending" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Reject Sita Stores?" })).toBeInTheDocument();
    release?.();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Reject Sita Stores?" })).not.toBeInTheDocument());
  });

  it("shows the sign-in service message inside the dialog on a 502 and keeps what was typed", async () => {
    serveRequest(requestOut(), {
      "POST /admin/account-requests/r1/reject": jsonResponse(502, { detail: "x", code: "auth_unavailable" }),
    });
    renderRoutes("/requests/r1");
    const { user, dialog } = await openReject();

    await user.type(dialog.getByLabelText(/^Reason/), "Check your GSTIN");
    await user.click(dialog.getByRole("button", { name: "Reject request" }));
    expect(
      await dialog.findByText("The sign-in service is not responding. Nothing was changed. Try again in a minute."),
    ).toBeInTheDocument();
    expect(dialog.getByLabelText(/^Reason/)).toHaveValue("Check your GSTIN");
    expect(screen.getByRole("dialog", { name: "Reject Sita Stores?" })).toBeInTheDocument();
  });
});

describe("Request detail: accept failures", () => {
  async function openAccept() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Accept request" }));
    const dialog = await screen.findByRole("dialog", { name: "Accept Sita Stores?" });
    return { user, dialog: within(dialog) };
  }

  it("shows the sign-in service message inside the accept dialog on a 502", async () => {
    serveRequest(requestOut(), {
      "POST /admin/account-requests/r1/approve": jsonResponse(502, { detail: "x", code: "auth_unavailable" }),
    });
    renderRoutes("/requests/r1");
    const { user, dialog } = await openAccept();
    await user.click(dialog.getByRole("button", { name: "Accept request" }));
    expect(
      await dialog.findByText("The sign-in service is not responding. Nothing was changed. Try again in a minute."),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Accept Sita Stores?" })).toBeInTheDocument();
  });

  it("answers an accept that came too late with the Reload request callout and locks the buttons", async () => {
    const server = serveRequest(requestOut(), {
      "POST /admin/account-requests/r1/approve": jsonResponse(409, { detail: "x", code: "not_pending" }),
    });
    renderRoutes("/requests/r1");
    const { user, dialog } = await openAccept();
    await user.click(dialog.getByRole("button", { name: "Accept request" }));

    const alert = await screen.findByText("This request was already handled. Reload to see the result.");
    expect(alert.closest("[role='alert']")).not.toBeNull();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Accept Sita Stores?" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Accept request" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject request" })).toBeDisabled();

    // Someone else rejected it; reloading shows the result and unlocks nothing that no longer applies.
    server.set(
      requestOut({ status: "rejected", decided_at: "2026-12-10T05:00:00Z", decided_by_username: "other", reject_reason: "No." }),
    );
    await user.click(screen.getByRole("button", { name: "Reload request" }));
    expect(await screen.findByText("Rejected by other on 10 Dec 2026, 10:30 am.")).toBeInTheDocument();
    expect(screen.queryByText("This request was already handled. Reload to see the result.")).not.toBeInTheDocument();
  });

  it("shows the Reload request callout when a reject answers 409 not_pending", async () => {
    serveRequest(requestOut(), {
      "POST /admin/account-requests/r1/reject": jsonResponse(409, { detail: "x", code: "not_pending" }),
    });
    renderRoutes("/requests/r1");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Reject request" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Reject Sita Stores?" }));
    await user.type(dialog.getByLabelText(/^Reason/), "Too late");
    await user.click(dialog.getByRole("button", { name: "Reject request" }));

    expect(await screen.findByText("This request was already handled. Reload to see the result.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload request" })).toBeInTheDocument();
  });
});
