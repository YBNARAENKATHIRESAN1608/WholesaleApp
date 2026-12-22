import type { QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../lib/api";
import {
  adminSession,
  fakeAuth,
  jsonResponse,
  mockApi,
  renderRoutes,
  resetSupabase,
} from "../test/utils";

vi.mock("../lib/supabase", async () => (await import("../test/supabaseFake")).mockSupabase());

// AR-09 / IN-02: whichever way an admin session ends, nothing that admin loaded may stay in memory
// for the next person at this browser.

const SEEDED_KEY = ["members", "list", "seeded"];

function seed(queryClient: QueryClient) {
  queryClient.setQueryData(SEEDED_KEY, { items: [{ id: "m1", business_name: "Ramesh Traders" }] });
  expect(queryClient.getQueryCache().getAll()).not.toHaveLength(0);
}

/** An /admin/session answer that waits for `release()`, so a test can fill the cache first. */
function gatedSession(answer: () => Response) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const handler = async () => {
    await gate;
    return answer();
  };
  return { handler, release };
}

beforeEach(() => {
  resetSupabase(true);
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AuthProvider clears the query cache when the session ends", () => {
  it("clears it when Supabase reports SIGNED_OUT (a failed token refresh)", async () => {
    mockApi({ "GET /admin/session": adminSession });
    const { queryClient } = renderRoutes("/");
    await screen.findByRole("button", { name: "Log out of admin" });
    seed(queryClient);

    const listener = fakeAuth.onAuthStateChange.mock.calls[0][0] as (event: string) => void;
    act(() => listener("SIGNED_OUT"));

    await screen.findByRole("heading", { name: /sign in/i });
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it("clears it when a 401 survives the refresh and no form has unsaved edits", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/members": () => jsonResponse(401, { detail: "expired", code: "token_expired" }),
    });
    const { queryClient } = renderRoutes("/");
    await screen.findByRole("button", { name: "Log out of admin" });
    seed(queryClient);

    await act(async () => {
      await apiFetch("/admin/members").catch(() => undefined);
    });

    await screen.findByRole("heading", { name: /sign in/i });
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it("clears it when the start-up session check is refused with 403", async () => {
    const session = gatedSession(() =>
      jsonResponse(403, { detail: "Admins only", code: "admin_required" }),
    );
    mockApi({ "GET /admin/session": session.handler });
    const { queryClient } = renderRoutes("/");
    seed(queryClient);
    session.release();

    await screen.findByRole("heading", { name: /sign in/i });
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it("clears it when the start-up session check answers 401", async () => {
    const session = gatedSession(() =>
      jsonResponse(401, { detail: "expired", code: "token_expired" }),
    );
    mockApi({ "GET /admin/session": session.handler });
    const { queryClient } = renderRoutes("/");
    seed(queryClient);
    session.release();

    await screen.findByRole("heading", { name: /sign in/i });
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it("still clears it on an explicit log out", async () => {
    mockApi({ "GET /admin/session": adminSession });
    const { queryClient } = renderRoutes("/");
    const logout = await screen.findByRole("button", { name: "Log out of admin" });
    seed(queryClient);

    await userEvent.click(logout);

    await waitFor(() => expect(queryClient.getQueryCache().getAll()).toHaveLength(0));
    await screen.findByRole("heading", { name: /sign in/i });
  });
});

describe("AuthProvider reacts to a 403 about the account mid-session (audit fix)", () => {
  /** /admin/session answers as an admin the first time, then `later` from the next call on. */
  function sessionThen(later: () => Response) {
    let calls = 0;
    return () => {
      calls += 1;
      return calls === 1 ? jsonResponse(200, { username: "admin" }) : later();
    };
  }

  it("sends the admin to the sign-in screen when admin rights were removed", async () => {
    const refused = () => jsonResponse(403, { detail: "Admin access required", code: "admin_required" });
    mockApi({ "GET /admin/session": sessionThen(refused), "GET /admin/members": refused });
    renderRoutes("/");
    await screen.findByRole("button", { name: "Log out of admin" });

    await act(async () => {
      await apiFetch("/admin/members").catch(() => undefined);
    });

    await screen.findByRole("heading", { name: /sign in/i }, { timeout: 5000 });
    expect(await screen.findByText(/cannot use the admin panel/i, {}, { timeout: 5000 })).toBeTruthy();
  });

  it("opens Change password when another admin reset this password", async () => {
    const mustChange = () =>
      jsonResponse(403, { detail: "Password change required", code: "password_change_required" });
    mockApi({ "GET /admin/session": sessionThen(mustChange), "GET /admin/members": mustChange });
    renderRoutes("/");
    await screen.findByRole("button", { name: "Log out of admin" });

    await act(async () => {
      await apiFetch("/admin/members").catch(() => undefined);
    });

    await screen.findByRole("heading", { name: "Choose a new password" });
  });

  it("ignores an ordinary 403 that is about the action, not the account", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/members": () => jsonResponse(403, { detail: "Not allowed", code: "cannot_modify_self" }),
    });
    renderRoutes("/");
    await screen.findByRole("button", { name: "Log out of admin" });

    await act(async () => {
      await apiFetch("/admin/members").catch(() => undefined);
    });

    expect(screen.getByRole("button", { name: "Log out of admin" })).toBeTruthy();
  });
});
