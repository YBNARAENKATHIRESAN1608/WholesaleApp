import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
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
// What the fake API answers: the server flag, and how POST /me/password responds.
const api = {
  needsChange: true,
  // true: the password is saved but the server still reports the temporary-password flag
  keepFlag: false,
  // set: GET /admin/session answers this instead of the admin
  sessionStatus: null as number | null,
  password: () => new Response(null, { status: 204 }),
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderApp(path = "/change-password") {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  api.needsChange = true;
  api.keepFlag = false;
  api.sessionStatus = null;
  api.password = () => new Response(null, { status: 204 });
  fake.session = { access_token: "tok" };
  fake.getSession.mockImplementation(async () => ({ data: { session: fake.session } }));
  fake.signOut.mockImplementation(async () => {
    fake.session = null;
    return { error: null };
  });
  fake.refreshSession.mockResolvedValue({ error: { message: "no refresh" } });
  fake.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith("/me/password")) {
      const res = api.password();
      if (res.ok && !api.keepFlag) api.needsChange = false;
      return res;
    }
    if (api.sessionStatus !== null && !api.needsChange) {
      return json(api.sessionStatus, { detail: "no", code: "unauthorised" });
    }
    if (api.needsChange) {
      return json(403, { detail: "Password change required", code: "password_change_required" });
    }
    return json(200, { user_id: "u1", username: "owner", role: "admin" });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const currentField = () => screen.getByLabelText(/^Current \(temporary\) password/);
const newField = () => screen.getByLabelText(/^New password/);
const confirmField = () => screen.getByLabelText(/^Confirm new password/);

async function fill(user: UserEvent, current: string, next: string, confirm = next) {
  await screen.findByRole("heading", { name: "Choose a new password" });
  await user.type(currentField(), current);
  await user.type(newField(), next);
  await user.type(confirmField(), confirm);
}

const submit = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Save new password" }));

describe("forced password change", () => {
  it("shows the heading and intro for an admin with a temporary password", async () => {
    renderApp();

    expect(await screen.findByRole("heading", { name: "Choose a new password" })).toBeInTheDocument();
    expect(
      screen.getByText("You are using a temporary password. Choose your own password to continue."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("ticks the live checklist as the new password is typed", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "Choose a new password" });
    const rules = screen.getByRole("list", { name: "Password rules" });
    const length = within(rules).getByText(/At least 10 characters/).closest("li");
    const different = within(rules).getByText(/Different from your temporary password/).closest("li");
    expect(length).toHaveAttribute("data-met", "false");
    expect(different).toHaveAttribute("data-met", "false");

    await user.type(currentField(), "temp-pass-123");
    await user.type(newField(), "short");
    expect(length).toHaveAttribute("data-met", "false");
    expect(different).toHaveAttribute("data-met", "true");

    await user.clear(newField());
    await user.type(newField(), "temp-pass-123");
    expect(length).toHaveAttribute("data-met", "true");
    expect(different).toHaveAttribute("data-met", "false");

    await user.type(newField(), "-longer");
    expect(length).toHaveAttribute("data-met", "true");
    expect(different).toHaveAttribute("data-met", "true");
  });

  it("says the two passwords do not match", async () => {
    renderApp();
    const user = userEvent.setup();
    await fill(user, "temp-pass-123", "a-brand-new-pass", "a-brand-new-pasx");
    await user.tab();

    expect(await screen.findByText("The two passwords do not match.")).toBeInTheDocument();
    expect(confirmField()).toHaveAttribute("aria-invalid", "true");
    expect(confirmField().getAttribute("aria-describedby")).toBeTruthy();
    await submit(user);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/me/password"))).toBe(false);
  });

  it("asks for a different password when the new one equals the temporary one", async () => {
    renderApp();
    const user = userEvent.setup();
    await fill(user, "temp-pass-123", "temp-pass-123");
    await submit(user);

    expect(
      await screen.findByText("Choose a password different from your temporary one."),
    ).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/me/password"))).toBe(false);
  });

  it("shows the 72-character hint only when the password is longer than that", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "Choose a new password" });
    const hint = "That password is too long. Use 72 characters or fewer.";

    await user.type(newField(), "a".repeat(72));
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    await user.type(newField(), "a");
    expect(screen.getByText(hint)).toBeInTheDocument();
  });

  it("posts the passwords, re-checks the session, opens the panel and toasts success", async () => {
    const router = renderApp();
    const user = userEvent.setup();
    await fill(user, "temp-pass-123", "a-brand-new-pass");
    await submit(user);

    expect(await screen.findByText("Signed in as owner")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");

    const post = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/me/password"));
    expect(post![0]).toBe("http://api.test/me/password");
    expect(post![1].method).toBe("POST");
    expect(JSON.parse(post![1].body as string)).toEqual({
      current_password: "temp-pass-123",
      new_password: "a-brand-new-pass",
    });
    expect(new Headers(post![1].headers).get("Authorization")).toBe("Bearer tok");

    const toast = await screen.findByText("Password changed. You are all set.");
    expect(toast.closest('[role="status"]')).not.toBeNull();
  });

  it("does not toast success or open the panel when the re-check says this is no longer an admin", async () => {
    api.sessionStatus = 403;
    const router = renderApp();
    const user = userEvent.setup();
    await fill(user, "temp-pass-123", "a-brand-new-pass");
    await submit(user);

    expect(
      await screen.findByText("This account cannot use the admin panel. Ask the owner for an admin account."),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(screen.queryByText("Password changed. You are all set.")).not.toBeInTheDocument();
    expect(screen.queryByText("Signed in as owner")).not.toBeInTheDocument();
  });

  it("stays on the page, with a message and empty fields, when the server still asks for a new password", async () => {
    api.keepFlag = true;
    const router = renderApp();
    const user = userEvent.setup();
    await fill(user, "temp-pass-123", "a-brand-new-pass");
    await submit(user);

    const message = await screen.findByText(/Your password was changed, but we could not confirm your sign-in/);
    expect(message.closest('[role="alert"]')).not.toBeNull();
    expect(router.state.location.pathname).toBe("/change-password");
    expect(newField()).toHaveValue("");
    expect(screen.queryByText("Password changed. You are all set.")).not.toBeInTheDocument();
  });

  it.each([
    [403, "invalid_current_password", "The temporary password is not right. Check it and try again."],
    [422, "password_unchanged", "Choose a password different from your temporary one."],
    [
      422,
      "weak_password",
      "That password is too easy to guess. Add more letters, numbers or symbols.",
    ],
    [429, "rate_limited", "You are doing that too fast. Wait a minute and try again."],
    [
      502,
      "password_update_failed",
      "The sign-in service is not responding. Nothing was changed. Try again in a minute.",
    ],
  ])("maps %i %s to its message and clears the password fields", async (status, code, message) => {
    api.password = () => json(status, { detail: "x", code });
    const router = renderApp();
    const user = userEvent.setup();
    await fill(user, "temp-pass-123", "a-brand-new-pass");
    await submit(user);

    const text = await screen.findByText(message);
    expect(text.closest('[role="alert"]')).not.toBeNull();
    expect(currentField()).toHaveValue("");
    expect(newField()).toHaveValue("");
    expect(confirmField()).toHaveValue("");
    expect(router.state.location.pathname).toBe("/change-password");
    expect(screen.queryByText("Password changed. You are all set.")).not.toBeInTheDocument();
  });

  it("says the server cannot be reached when the request fails", async () => {
    const router = renderApp();
    const user = userEvent.setup();
    await fill(user, "temp-pass-123", "a-brand-new-pass");
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await submit(user);

    expect(
      await screen.findByText("Cannot reach the server. Check your internet connection and try again."),
    ).toBeInTheDocument();
    expect(newField()).toHaveValue("");
    expect(router.state.location.pathname).toBe("/change-password");
  });

  it("the Show password toggle switches that field only", async () => {
    renderApp();
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "Choose a new password" });

    const toggles = screen.getAllByRole("button", { name: "Show password" });
    expect(toggles).toHaveLength(3);
    await user.click(toggles[1]);

    expect(currentField()).toHaveAttribute("type", "password");
    expect(newField()).toHaveAttribute("type", "text");
    expect(confirmField()).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Hide password" })).toHaveAttribute("aria-pressed", "true");
  });

  it("Sign out ends the session and returns to the sign-in screen", async () => {
    const router = renderApp();
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "Choose a new password" });
    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(fake.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(router.state.location.pathname).toBe("/login");
  });

  it("sends an admin who has no temporary password to the Dashboard", async () => {
    api.needsChange = false;
    const router = renderApp();

    expect(await screen.findByText("Signed in as owner")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
  });

  it("sends a signed-out visitor to /login", async () => {
    fake.session = null;
    const router = renderApp();

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
  });
});
