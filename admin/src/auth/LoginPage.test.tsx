import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { ToastProvider } from "../components/Toast";
import { routes } from "../router";
import { AuthProvider } from "./AuthProvider";

const fake = vi.hoisted(() => ({
  session: null as { access_token: string } | null,
  getSession: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  refreshSession: vi.fn(),
  onAuthStateChange: vi.fn(),
}));

vi.mock("../lib/supabase", async (importActual) => {
  const actual = await importActual<typeof import("../lib/supabase")>();
  return {
    ...actual,
    supabase: {
      auth: {
        getSession: fake.getSession,
        signInWithPassword: fake.signInWithPassword,
        signOut: fake.signOut,
        refreshSession: fake.refreshSession,
        onAuthStateChange: fake.onAuthStateChange,
      },
    },
  };
});

const fetchMock = vi.fn();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Entries = NonNullable<Parameters<typeof createMemoryRouter>[1]>["initialEntries"];

// ToastProvider adds two always-present live regions, so only the tests that reach a page using
// toasts (the password change screen) mount it; the others keep one role=alert on screen.
function renderApp(initialEntries: Entries = ["/"], withToasts = false) {
  const router = createMemoryRouter(routes, { initialEntries });
  const app = <RouterProvider router={router} />;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>{withToasts ? <ToastProvider>{app}</ToastProvider> : app}</AuthProvider>
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  fake.session = null;
  fake.getSession.mockImplementation(async () => ({ data: { session: fake.session } }));
  fake.signInWithPassword.mockImplementation(async () => {
    fake.session = { access_token: "tok" };
    return { data: { session: fake.session }, error: null };
  });
  fake.signOut.mockImplementation(async () => {
    fake.session = null;
    return { error: null };
  });
  fake.refreshSession.mockResolvedValue({ error: { message: "no refresh" } });
  fake.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  fetchMock.mockResolvedValue(json(200, { user_id: "u1", username: "owner", role: "admin" }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function signInAs(username = "owner", password = "a-long-password") {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Username"), username);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in to admin" }));
  return user;
}

describe("admin sign-in", () => {
  it("signs an admin in with a trimmed, lowercased username and lands in the shell", async () => {
    renderApp(["/login"]);
    await signInAs(" Owner ");

    expect(await screen.findByText("Signed in as owner")).toBeInTheDocument();
    expect(fake.signInWithPassword).toHaveBeenCalledWith({
      email: "owner@members.invalid",
      password: "a-long-password",
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://api.test/admin/session");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok");

    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual([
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
  });

  it.each(["admin_required", "account_inactive"])(
    "refuses a %s account: signs out locally and stays on the login screen",
    async (code) => {
      fetchMock.mockResolvedValue(json(403, { detail: "Forbidden", code }));
      const router = renderApp(["/login"]);
      await signInAs("ramesh");

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "This account cannot use the admin panel. Ask the owner for an admin account.",
      );
      expect(fake.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(router.state.location.pathname).toBe("/login");
      expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    },
  );

  it("gives one combined message for a wrong username or password, clears the password and keeps the username", async () => {
    fake.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { message: "Invalid login credentials", status: 400 },
    });
    renderApp(["/login"]);
    await signInAs("owner", "wrong-password");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("That username or password is not right. Check both and try again.");
    expect(alert.textContent).not.toMatch(/username is|password is wrong|no such/i);
    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(screen.getByLabelText("Username")).toHaveValue("owner");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends an admin with a temporary password to /change-password", async () => {
    fetchMock.mockResolvedValue(
      json(403, { detail: "Password change required", code: "password_change_required" }),
    );
    const router = renderApp(["/login"], true);
    await signInAs();

    expect(
      await screen.findByRole("heading", { name: "Choose a new password" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/change-password");
    expect(fake.signOut).not.toHaveBeenCalled();
  });

  it("refuses a member who still has a temporary password instead of offering the password screen", async () => {
    // The server checks the role before the must-change gate on every /admin route (UAT item 7),
    // so a temporary-password member gets admin_required, not password_change_required.
    fetchMock.mockResolvedValue(json(403, { detail: "Admin access required", code: "admin_required" }));
    const router = renderApp(["/login"], true);
    await signInAs("ramesh", "Temp@12345");

    expect(await screen.findByText(/This account cannot use the admin panel\./)).toBeInTheDocument();
    expect(fake.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(router.state.location.pathname).toBe("/login");
    expect(screen.queryByRole("heading", { name: "Choose a new password" })).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("http://api.test/admin/session");
  });

  it("says the server cannot be reached when fetch rejects", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    renderApp(["/login"]);
    await signInAs();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cannot reach the server. Check your internet connection and try again.",
    );
    expect(screen.getByLabelText("Password")).toHaveValue("");
  });

  it("says something went wrong on our side for a 5xx", async () => {
    fetchMock.mockResolvedValue(json(503, { detail: "Auth unavailable", code: "auth_unavailable" }));
    renderApp(["/login"]);
    await signInAs();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong on our side. Nothing was changed. Try again in a moment.",
    );
  });

  it("logs out of admin and returns to the login screen", async () => {
    fake.session = { access_token: "tok" };
    const router = renderApp(["/products"]);
    const user = userEvent.setup();

    await screen.findByText("Signed in as owner");
    await user.click(screen.getByRole("button", { name: "Log out of admin" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(fake.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(router.state.location.pathname).toBe("/login");
  });

  it("returns to the page the admin came from after sign-in", async () => {
    const router = renderApp(["/members"]);
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");

    await signInAs();

    expect(await screen.findByText("Signed in as owner")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/members");
  });

  it.each(["//evil.example", "/\\evil.example", "https://evil.example"])(
    "ignores an unsafe return path (%s) and goes to the Dashboard",
    async (from) => {
      const router = renderApp([{ pathname: "/login", state: { from } }]);
      await signInAs();

      expect(await screen.findByText("Signed in as owner")).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/");
    },
  );

  it("shows Checking your sign-in in a status region while the stored session is checked", async () => {
    let release: (value: { data: { session: null } }) => void = () => {};
    fake.getSession.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    renderApp(["/products"]);

    expect(await screen.findByRole("status")).toHaveTextContent("Checking your sign-in…");
    release({ data: { session: null } });
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("the Show password toggle switches the input type and aria-pressed", async () => {
    renderApp(["/login"]);
    const user = userEvent.setup();
    const password = await screen.findByLabelText("Password");
    expect(password).toHaveAttribute("type", "password");

    const show = screen.getByRole("button", { name: "Show password" });
    expect(show).toHaveAttribute("aria-pressed", "false");
    await user.click(show);

    expect(password).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Hide password" })).toHaveAttribute("aria-pressed", "true");
  });

  it("submits with Enter", async () => {
    renderApp(["/login"]);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Username"), "owner");
    await user.type(screen.getByLabelText("Password"), "a-long-password{Enter}");

    expect(await screen.findByText("Signed in as owner")).toBeInTheDocument();
  });
});
