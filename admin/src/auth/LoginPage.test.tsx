import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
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

function renderApp(initialEntries: Entries = ["/"]) {
  const router = createMemoryRouter(routes, { initialEntries });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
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
      "Products",
      "Categories",
      "Members",
      "Import / Export",
      "Settings",
    ]);
  });
});
