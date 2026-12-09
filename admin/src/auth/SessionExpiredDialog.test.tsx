import "@testing-library/jest-dom/vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "../lib/api";
import { useUnsavedChangesGuard } from "../hooks/useUnsavedChangesGuard";
import {
  adminSession,
  fakeAuth,
  jsonResponse,
  mockApi,
  renderRoutes,
  resetSupabase,
} from "../test/utils";

vi.mock("../lib/supabase", async () => (await import("../test/supabaseFake")).mockSupabase());

const SESSION_ENDED = "Your session ended. Please sign in again.";

/** A tiny form: typing makes it dirty, "Save form" calls the API. */
function TestForm() {
  const [name, setName] = useState("");
  const [result, setResult] = useState("");
  useUnsavedChangesGuard(name !== "");

  async function save() {
    try {
      await apiFetch("/save", { method: "POST", body: JSON.stringify({ name }) });
      setResult("Saved");
    } catch (error) {
      setResult(error instanceof ApiError ? `Failed with ${error.status}` : "Failed");
    }
  }

  return (
    <div>
      <label>
        Product name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="button" onClick={() => void save()}>
        Save form
      </button>
      <p>{result}</p>
    </div>
  );
}

const extraRoutes = [{ path: "form", element: <TestForm /> }];

function postCount(fetchMock: ReturnType<typeof mockApi>) {
  return fetchMock.mock.calls.filter(([, init]) => (init?.method ?? "GET") === "POST").length;
}

async function typeEdit() {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Product name"), "Rice 5kg");
  return user;
}

beforeEach(() => {
  resetSupabase(true);
});

describe("session ends while a form has unsaved edits", () => {
  it("keeps the form, signs in again and repeats the save once", async () => {
    // The first save fails because the session is over; after signing in again it works.
    let saves = 0;
    const fetchMock = mockApi({
      "GET /admin/session": adminSession,
      "POST /save": () => (++saves === 1 ? jsonResponse(401, { detail: "expired" }) : { ok: true }),
    });
    renderRoutes("/form", { extraRoutes });
    const user = await typeEdit();
    await user.click(screen.getByRole("button", { name: "Save form" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Sign in again to save" });
    expect(dialog).toHaveTextContent("Your session ended. Sign in to save your changes.");
    expect(screen.getByLabelText("Username")).toHaveValue("owner");
    expect(screen.getByLabelText("Username")).toHaveAttribute("readonly");
    // The unsaved edit is still on the page, and the admin was not sent away.
    expect(screen.getByLabelText("Product name")).toHaveValue("Rice 5kg");
    expect(screen.queryByText(SESSION_ENDED)).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toHaveAttribute("open");

    await user.type(screen.getByLabelText("Password"), "a-long-password");
    await user.click(screen.getByRole("button", { name: "Sign in and save" }));

    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(fakeAuth.signInWithPassword).toHaveBeenCalledWith({
      email: "owner@members.invalid",
      password: "a-long-password",
    });
    expect(postCount(fetchMock)).toBe(2);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Product name")).toHaveValue("Rice 5kg");
  });

  it("shows the normal error when the save fails again after signing in", async () => {
    const fetchMock = mockApi({
      "GET /admin/session": adminSession,
      "POST /save": jsonResponse(401, { detail: "expired" }),
    });
    renderRoutes("/form", { extraRoutes });
    const user = await typeEdit();
    await user.click(screen.getByRole("button", { name: "Save form" }));
    await screen.findByRole("alertdialog", { name: "Sign in again to save" });
    await user.type(screen.getByLabelText("Password"), "a-long-password");
    await user.click(screen.getByRole("button", { name: "Sign in and save" }));

    expect(await screen.findByText("Failed with 401")).toBeInTheDocument();
    expect(postCount(fetchMock)).toBe(2); // exactly one retry, no loop
    expect(fakeAuth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Product name")).toHaveValue("Rice 5kg");
  });

  it("stays open with a message when the password is wrong", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "POST /save": jsonResponse(401, { detail: "expired" }),
    });
    renderRoutes("/form", { extraRoutes });
    const user = await typeEdit();
    await user.click(screen.getByRole("button", { name: "Save form" }));
    await screen.findByRole("alertdialog", { name: "Sign in again to save" });
    fakeAuth.signInWithPassword.mockResolvedValueOnce({
      data: { session: null },
      error: { status: 400, name: "AuthApiError" },
    });
    await user.type(screen.getByLabelText("Password"), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Sign in and save" }));

    expect(await screen.findByText(/That username or password is not right/)).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toHaveAttribute("open");
    expect(screen.getByLabelText("Product name")).toHaveValue("Rice 5kg");
  });

  it("'Log out without saving' signs out and goes to the sign-in page", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "POST /save": jsonResponse(401, { detail: "expired" }),
    });
    renderRoutes("/form", { extraRoutes });
    const user = await typeEdit();
    await user.click(screen.getByRole("button", { name: "Save form" }));
    await screen.findByRole("alertdialog", { name: "Sign in again to save" });
    await user.click(screen.getByRole("button", { name: "Log out without saving" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(fakeAuth.signOut).toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("session ends with no unsaved edits", () => {
  it("goes to the sign-in page with a notice and returns to the same page after signing in", async () => {
    let saves = 0;
    mockApi({
      "GET /admin/session": adminSession,
      "POST /save": () => (++saves === 1 ? jsonResponse(401, { detail: "expired" }) : { ok: true }),
    });
    renderRoutes("/form", { extraRoutes });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Save form" })); // nothing typed

    expect(await screen.findByText(SESSION_ENDED)).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Username"), "owner");
    await user.type(screen.getByLabelText("Password"), "a-long-password");
    await user.click(screen.getByRole("button", { name: "Sign in to admin" }));

    await waitFor(() => expect(screen.getByLabelText("Product name")).toBeInTheDocument());
  });
});

describe("leaving a form with unsaved edits", () => {
  it("asks first, and 'Keep editing' stays on the page", async () => {
    mockApi({ "GET /admin/session": adminSession });
    const { router } = renderRoutes("/form", { extraRoutes });
    const user = await typeEdit();
    await user.click(screen.getByRole("link", { name: "Categories" }));

    const dialog = await screen.findByRole("dialog", { name: "Leave without saving?" });
    expect(dialog).toHaveTextContent("Your changes will be lost.");
    const keep = screen.getByRole("button", { name: "Keep editing" });
    expect(keep).toHaveFocus();
    expect(screen.getByRole("button", { name: "Leave without saving" })).toHaveClass(
      "button-destructive",
    );

    await user.click(keep);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe("/form");
    expect(screen.getByLabelText("Product name")).toHaveValue("Rice 5kg");
  });

  it("'Leave without saving' goes on to the page that was clicked", async () => {
    mockApi({ "GET /admin/session": adminSession });
    const { router } = renderRoutes("/form", { extraRoutes });
    const user = await typeEdit();
    await user.click(screen.getByRole("link", { name: "Categories" }));
    await user.click(await screen.findByRole("button", { name: "Leave without saving" }));

    // The router's location changes before React re-renders, so wait for both, not one then the
    // other: checking the form synchronously after the path changed was flaky (WR-10).
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/categories");
      expect(screen.queryByLabelText("Product name")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("dialog", { name: "Leave without saving?" })).not.toBeInTheDocument();
  });

  it("navigates without asking while the form is clean", async () => {
    mockApi({ "GET /admin/session": adminSession });
    const { router } = renderRoutes("/form", { extraRoutes });
    const user = userEvent.setup();
    await screen.findByLabelText("Product name");
    await user.click(screen.getByRole("link", { name: "Categories" }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/categories");
      expect(screen.queryByLabelText("Product name")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not ask again after 'Log out without saving'", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "POST /save": jsonResponse(401, { detail: "expired" }),
    });
    renderRoutes("/form", { extraRoutes });
    const user = await typeEdit();
    await user.click(screen.getByRole("button", { name: "Save form" }));
    await screen.findByRole("alertdialog", { name: "Sign in again to save" });
    await user.click(screen.getByRole("button", { name: "Log out without saving" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Leave without saving?" })).not.toBeInTheDocument();
  });

  it("listens for the browser's own leave warning only while the form is dirty", async () => {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    mockApi({ "GET /admin/session": adminSession });
    renderRoutes("/form", { extraRoutes });
    const user = userEvent.setup();
    const input = await screen.findByLabelText("Product name");
    const count = (spy: typeof added) => spy.mock.calls.filter(([type]) => type === "beforeunload").length;
    expect(count(added)).toBe(0);

    await user.type(input, "R");
    expect(count(added)).toBe(1);
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);

    await user.clear(input);
    expect(count(removed)).toBe(1);
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    added.mockRestore();
    removed.mockRestore();
  });
});
