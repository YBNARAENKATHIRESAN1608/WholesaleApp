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
import { GSTIN_CHECK_MESSAGE } from "../../lib/gstStates";
import type { MemberOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const PASSWORD = "Maple-River-4821-Tulip";

function member(overrides: Partial<MemberOut> = {}): MemberOut {
  return {
    id: "m9",
    username: "sita",
    role: "member",
    business_name: "Sita Stores",
    contact_name: "Sita Devi",
    phone: "9840000001",
    email: null,
    gstin: null,
    address: "12 Market Road",
    state: "Tamil Nadu",
    state_code: "33",
    is_active: true,
    must_change_password: true,
    credit_allowed: false,
    created_at: "2026-12-09T11:00:00Z",
    updated_at: "2026-12-09T11:00:00Z",
    ...overrides,
  };
}

const writeText = vi.fn();

beforeEach(() => {
  resetSupabase(true);
  sessionStorage.clear();
  localStorage.clear();
  writeText.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** userEvent.setup() installs its own clipboard, so the stub goes in after it. */
function setup() {
  const user = userEvent.setup();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  return user;
}

async function fillMember(user: ReturnType<typeof setup>, overrides: Record<string, string> = {}) {
  const values = {
    username: "Sita",
    business: "Sita Stores",
    contact: "Sita Devi",
    phone: "+91 98400 00001",
    address: "12 Market Road",
    state: "Tamil Nadu",
    ...overrides,
  };
  await user.type(screen.getByLabelText(/^Username/), values.username);
  await user.type(screen.getByLabelText(/^Business name/), values.business);
  await user.type(screen.getByLabelText(/^Contact person/), values.contact);
  await user.type(screen.getByLabelText(/^Phone/), values.phone);
  await user.type(screen.getByLabelText(/^Address/), values.address);
  await user.selectOptions(screen.getByLabelText(/^State/), values.state);
}

describe("Add member", () => {
  let posted: MockRequest[];

  function serve(create: (request: MockRequest) => Response | unknown) {
    posted = [];
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/members": { items: [], page: 1, page_size: 25, total: 0 },
      "POST /admin/members": (request: MockRequest) => {
        posted.push(request);
        return create(request);
      },
    });
  }

  const created = () =>
    jsonResponse(201, { member: member(), temporary_password: PASSWORD });

  it("asks for the account type first, and shows what a member needs", async () => {
    serve(created);
    renderRoutes("/members/new");
    const type = await screen.findByRole("group", { name: "Account type" });
    expect(within(type).getByRole("radio", { name: /^Member/ })).toBeChecked();
    expect(within(type).getByText("A shop that orders from the app.")).toBeInTheDocument();
    expect(
      within(type).getByText(/Staff who manage this panel\. Admins can change products/),
    ).toBeInTheDocument();
    expect(screen.getByText("* Required")).toBeInTheDocument();
  });

  it("requires business name, contact person, phone, address and state for a member", async () => {
    serve(created);
    const user = setup();
    renderRoutes("/members/new");
    await screen.findByRole("button", { name: "Create account" });
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Enter username.")).toBeInTheDocument();
    expect(screen.getByText("Enter business name.")).toBeInTheDocument();
    expect(screen.getByText("Enter contact person.")).toBeInTheDocument();
    expect(screen.getByText("Enter phone.")).toBeInTheDocument();
    expect(screen.getByText("Enter address.")).toBeInTheDocument();
    expect(screen.getByText("Choose state.")).toBeInTheDocument();
    expect(posted).toHaveLength(0);
    expect(screen.getByLabelText(/^Username/)).toHaveFocus(); // first invalid field
  });

  it("an admin needs only a username and a contact person", async () => {
    serve(() =>
      jsonResponse(201, {
        member: member({ id: "a1", username: "meena", role: "admin", business_name: null }),
        temporary_password: PASSWORD,
      }),
    );
    const user = setup();
    renderRoutes("/members/new");
    await user.click(await screen.findByRole("radio", { name: /^Admin/ }));
    expect(screen.getAllByText("Optional for admins").length).toBeGreaterThan(0);
    await user.type(screen.getByLabelText(/^Username/), "meena");
    await user.type(screen.getByLabelText(/^Contact person/), "Meena");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await screen.findByRole("alertdialog", { name: "Account created" });
    expect(posted[0].body).toMatchObject({
      username: "meena",
      role: "admin",
      contact_name: "Meena",
      business_name: null,
      phone: null,
      address: null,
      state_code: null,
      gstin: null,
    });
  });

  it("upper-cases the GSTIN, checks it and checks the phone", async () => {
    serve(created);
    const user = setup();
    renderRoutes("/members/new");
    await screen.findByRole("button", { name: "Create account" });
    await fillMember(user, { phone: "12345" });
    const gstin = screen.getByLabelText(/^GSTIN/);
    await user.type(gstin, "33abcde1234f1z");
    expect(gstin).toHaveValue("33ABCDE1234F1Z");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(
      await screen.findByText(
        "That GSTIN doesn't look right. It has 15 letters and numbers, for example 33ABCDE1234F1Z7.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Enter a 10-digit mobile number.")).toBeInTheDocument();
    expect(posted).toHaveLength(0);

    // Right shape, wrong check letter: refused with the check-digit message, nothing is sent.
    await user.type(gstin, "5");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(GSTIN_CHECK_MESSAGE)).toBeInTheDocument();
    expect(posted).toHaveLength(0);

    await user.clear(gstin);
    await user.type(gstin, "33abcde1234f1z7");
    await user.clear(screen.getByLabelText(/^Phone/));
    await user.type(screen.getByLabelText(/^Phone/), "+91 98400 00001");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await screen.findByRole("alertdialog", { name: "Account created" });
    expect(posted[0].body).toMatchObject({
      username: "sita",
      role: "member",
      phone: "9840000001",
      gstin: "33ABCDE1234F1Z7",
      state_code: "33",
      business_name: "Sita Stores",
    });
  });

  it("shows the GSTIN hint with a valid example and allows a blank GSTIN", async () => {
    serve(created);
    const user = setup();
    renderRoutes("/members/new");
    await screen.findByRole("button", { name: "Create account" });
    expect(
      screen.getByText("Leave blank if the shop is not GST registered. Example: 33ABCDE1234F1Z7."),
    ).toBeInTheDocument();
    await fillMember(user);
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await screen.findByRole("alertdialog", { name: "Account created" });
    expect(posted[0].body).toMatchObject({ gstin: null });
  });

  it("shows the temporary password once, copies it, and only closes from the footer button", async () => {
    serve(created);
    const user = setup();
    const { router } = renderRoutes("/members/new", {
      extraRoutes: [{ path: "members/:memberId", element: <p>Member page</p> }],
    });
    await screen.findByRole("button", { name: "Create account" });
    await fillMember(user);
    await user.click(screen.getByRole("button", { name: "Create account" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Account created" });
    expect(dialog).toHaveTextContent("sita");
    expect(dialog).toHaveTextContent("Give these sign-in details to Sita Stores.");
    expect(within(dialog).getByText(/Maple/, { selector: "output" }).textContent).toBe(PASSWORD);

    await user.click(within(dialog).getByRole("button", { name: "Copy password" }));
    expect(writeText).toHaveBeenCalledWith(PASSWORD);
    expect(within(dialog).getByRole("button", { name: "Copied" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toHaveAttribute("open");
    expect(router.state.location.pathname).toBe("/members/new");

    await user.click(within(dialog).getByRole("button", { name: "I have copied the password" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/members/m9"));
    expect(await screen.findByText("Account created for sita.")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("leaves the password nowhere in the browser once the dialog is closed", async () => {
    serve(created);
    const user = setup();
    const { router, queryClient } = renderRoutes("/members/new", {
      extraRoutes: [{ path: "members/:memberId", element: <p>Member page</p> }],
    });
    await screen.findByRole("button", { name: "Create account" });
    await fillMember(user);
    await user.click(screen.getByRole("button", { name: "Create account" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Account created" });
    await user.click(within(dialog).getByRole("button", { name: "I have copied the password" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/members/m9"));

    const everywhere = [
      JSON.stringify({ ...sessionStorage }),
      JSON.stringify({ ...localStorage }),
      JSON.stringify(queryClient.getQueryCache().getAll().map((query) => query.state)),
      JSON.stringify(
        queryClient.getMutationCache().getAll().map((mutation) => [mutation.state, mutation.options.mutationKey]),
      ),
      window.location.href,
      window.location.search,
      window.location.hash,
      JSON.stringify(router.state),
      document.body.textContent ?? "",
    ].join("\n");
    expect(everywhere).not.toContain(PASSWORD);
    expect(everywhere).not.toContain("Maple");
  });

  it("says the username is taken, under Username", async () => {
    serve(() => jsonResponse(409, { detail: "Username already exists", code: "username_taken" }));
    const user = setup();
    renderRoutes("/members/new");
    await screen.findByRole("button", { name: "Create account" });
    await fillMember(user);
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(
      await screen.findByText("That username is already taken. Choose another."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^Username/)).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("explains a sign-in service failure and changes nothing", async () => {
    serve(() => jsonResponse(502, { detail: "Account service unavailable", code: "auth_unavailable" }));
    const user = setup();
    renderRoutes("/members/new");
    await screen.findByRole("button", { name: "Create account" });
    await fillMember(user);
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(
      await screen.findByText(
        "The sign-in service is not responding. Nothing was changed. Try again in a minute.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("puts a server 422 on the field it names", async () => {
    serve(() =>
      jsonResponse(422, {
        detail: [
          {
            loc: ["body", "gstin"],
            msg: "Value error, The first two digits of the GSTIN must match the state code",
            type: "value_error",
          },
        ],
        code: "validation_error",
      }),
    );
    const user = setup();
    renderRoutes("/members/new");
    await screen.findByRole("button", { name: "Create account" });
    await fillMember(user);
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(
      await screen.findByText("The first two digits of the GSTIN must match the state code"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^GSTIN/)).toHaveAttribute("aria-invalid", "true");
  });
});

describe("Edit member", () => {
  let current: MemberOut;
  let calls: MockRequest[];

  function serve(
    account: MemberOut,
    extra: Record<string, (request: MockRequest) => Response | unknown> = {},
  ) {
    current = account;
    calls = [];
    const record =
      (handler: (request: MockRequest) => Response | unknown) => (request: MockRequest) => {
        calls.push(request);
        return handler(request);
      };
    const routes: Record<string, (request: MockRequest) => Response | unknown> = {
      [`GET /admin/members/${account.id}`]: () => current,
      ...extra,
    };
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/members": { items: [], page: 1, page_size: 25, total: 0 },
      ...Object.fromEntries(Object.entries(routes).map(([key, fn]) => [key, record(fn)])),
    });
  }

  const dialogNamed = (name: string) => screen.findByRole("dialog", { name });

  it("loads the account with the username locked and its status shown", async () => {
    serve(member());
    renderRoutes("/members/m9");
    const username = await screen.findByLabelText("Username");
    expect(username).toHaveValue("sita");
    expect(username).toHaveAttribute("readonly");
    expect(screen.getByText(/The username is locked/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
    expect(screen.getByText("This account can sign in.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Business name/)).toHaveValue("Sita Stores");
    expect(screen.getByLabelText(/^State/)).toHaveValue("33");
  });

  it("saves changes with the version it opened, and says so", async () => {
    const saved = member({ business_name: "Sita Mart", updated_at: "2026-12-09T12:00:00Z" });
    serve(member(), { "PATCH /admin/members/m9": () => saved });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    const business = await screen.findByLabelText(/^Business name/);
    await user.clear(business);
    await user.type(business, "Sita Mart");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toMatchObject({
      business_name: "Sita Mart",
      expected_updated_at: "2026-12-09T11:00:00Z",
    });
    expect(patch?.body).not.toHaveProperty("role");
    expect(patch?.body).not.toHaveProperty("username");
  });

  it("saves an account whose stored GSTIN has an old wrong check letter when the GSTIN is unchanged (IN-10)", async () => {
    const oldBad = "33ABCDE1234F1Z5";
    const saved = member({ gstin: oldBad, phone: "9840000002", updated_at: "2026-12-09T12:00:00Z" });
    serve(member({ gstin: oldBad }), { "PATCH /admin/members/m9": () => saved });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    const phone = await screen.findByLabelText(/^Phone/);
    await user.clear(phone);
    await user.type(phone, "9840000002");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
    expect(screen.queryByText(GSTIN_CHECK_MESSAGE)).not.toBeInTheDocument();
    expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ gstin: oldBad });
  });

  it("still checks the check letter when the stored GSTIN is changed", async () => {
    serve(member({ gstin: "33ABCDE1234F1Z5" }), { "PATCH /admin/members/m9": () => current });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    const gstin = await screen.findByLabelText(/^GSTIN/);
    await user.clear(gstin);
    await user.type(gstin, "33ABCDE1234F1Z6");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText(GSTIN_CHECK_MESSAGE)).toBeInTheDocument();
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("asks before making a member an admin, and does nothing when declined", async () => {
    serve(member(), { "PATCH /admin/members/m9": () => member({ role: "admin" }) });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("radio", { name: /^Admin/ }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const dialog = await dialogNamed("Make sita an admin?");
    expect(dialog).toHaveTextContent(
      "Admins can change products, stock, members and settings. All admins have the same rights.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Keep as member" }));
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const again = await dialogNamed("Make sita an admin?");
    await user.click(within(again).getByRole("button", { name: "Make admin" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ role: "admin" });
  });

  it("asks before changing an admin to a member, with the safe button focused", async () => {
    serve(member({ id: "m9", username: "meena", role: "admin" }), {
      "PATCH /admin/members/m9": () => member({ username: "meena", role: "member" }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("radio", { name: /^Member/ }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const dialog = await dialogNamed("Change meena to a member?");
    expect(dialog).toHaveTextContent(
      "They will lose access to this admin panel and can only use the shop app.",
    );
    expect(within(dialog).getByRole("button", { name: "Keep as admin" })).toHaveFocus();
    expect(within(dialog).getByRole("button", { name: "Change to member" })).toBeInTheDocument();
  });

  it("on a stale save shows the changed-by-someone-else notice, blocks saving, and reloads", async () => {
    serve(member(), {
      "PATCH /admin/members/m9": () =>
        jsonResponse(409, { detail: "This account was changed by someone else", code: "changed_elsewhere" }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    const business = await screen.findByLabelText(/^Business name/);
    await user.clear(business);
    await user.type(business, "Mine");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      await screen.findByText("This member was changed by someone else. Reload to see their changes."),
    ).toBeInTheDocument();
    expect(screen.getByText("Your unsaved edits will be replaced.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();

    current = member({ business_name: "Theirs", updated_at: "2026-12-09T13:00:00Z" });
    await user.click(screen.getByRole("button", { name: "Reload member" }));
    await waitFor(() => expect(screen.getByLabelText(/^Business name/)).toHaveValue("Theirs"));
    expect(screen.queryByText(/changed by someone else/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  });

  it("resets the password after a confirm and shows the one-time dialog", async () => {
    serve(member(), {
      "POST /admin/members/m9/reset-password": () => ({
        temporary_password: PASSWORD,
        previous_updated_at: "2026-12-09T11:00:00Z",
        updated_at: "2026-12-09T11:02:00Z",
      }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("button", { name: "Reset password" }));
    const confirmation = await dialogNamed("Reset password for sita?");
    expect(confirmation).toHaveTextContent(
      "A new temporary password will be created. Their current password stops working and they will be signed out.",
    );
    expect(within(confirmation).getByRole("button", { name: "Keep current password" })).toBeInTheDocument();
    await user.click(within(confirmation).getByRole("button", { name: "Reset password" }));
    const shown = await screen.findByRole("alertdialog", { name: "Password reset" });
    expect(within(shown).getByText(/Maple/, { selector: "output" }).textContent).toBe(PASSWORD);
    await user.click(within(shown).getByRole("button", { name: "I have copied the password" }));
    expect(document.body.textContent).not.toContain("Maple");
  });

  it("after a password reset, saves with the new version: no false changed-by-someone-else", async () => {
    serve(member(), {
      "POST /admin/members/m9/reset-password": () => ({
        temporary_password: PASSWORD,
        previous_updated_at: "2026-12-09T11:00:00Z",
        updated_at: "2026-12-09T11:02:00Z",
      }),
      "PATCH /admin/members/m9": () => member({ business_name: "Mine", updated_at: "2026-12-09T11:03:00Z" }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    const business = await screen.findByLabelText(/^Business name/);
    await user.clear(business);
    await user.type(business, "Mine");
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    await user.click(within(await dialogNamed("Reset password for sita?")).getByRole("button", { name: "Reset password" }));
    const shown = await screen.findByRole("alertdialog", { name: "Password reset" });
    await user.click(within(shown).getByRole("button", { name: "I have copied the password" }));
    expect(screen.getByLabelText(/^Business name/)).toHaveValue("Mine");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
    expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({
      business_name: "Mine",
      expected_updated_at: "2026-12-09T11:02:00Z",
    });
    expect(screen.queryByText(/changed by someone else/)).not.toBeInTheDocument();
  });

  it("after a password reset that followed someone else's save, blocks saving", async () => {
    serve(member(), {
      "POST /admin/members/m9/reset-password": () => ({
        temporary_password: PASSWORD,
        previous_updated_at: "2026-12-09T11:30:00Z",
        updated_at: "2026-12-09T11:32:00Z",
      }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await screen.findByLabelText(/^Business name/);
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    await user.click(within(await dialogNamed("Reset password for sita?")).getByRole("button", { name: "Reset password" }));
    const shown = await screen.findByRole("alertdialog", { name: "Password reset" });
    await user.click(within(shown).getByRole("button", { name: "I have copied the password" }));
    expect(
      await screen.findByText("This member was changed by someone else. Reload to see their changes."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("deactivates after a destructive confirm: a clean answer gives the success toast", async () => {
    serve(member(), {
      "POST /admin/members/m9/deactivate": () => ({
        member: member({ is_active: false }),
        warning: null,
        previous_updated_at: "2026-12-09T11:00:00Z",
      }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("button", { name: "Deactivate account" }));
    const dialog = await dialogNamed("Deactivate sita?");
    expect(dialog).toHaveTextContent(
      "They will be signed out straight away and cannot sign in until you reactivate the account. Their old orders are kept.",
    );
    expect(within(dialog).getByRole("button", { name: "Keep account active" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Deactivate account" }));
    const toast = await screen.findByText("Account deactivated. Their access is already blocked.");
    expect(toast.closest('[role="status"]')).not.toBeNull();
    expect(await screen.findByText("This account is deactivated and cannot sign in.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reactivate account" })).toBeInTheDocument();
  });

  it("deactivates with login_block_pending: a plain-English warning toast, not the success one", async () => {
    serve(member(), {
      "POST /admin/members/m9/deactivate": () => ({
        member: member({ is_active: false }),
        warning: "login_block_pending",
        previous_updated_at: "2026-12-09T11:00:00Z",
      }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("button", { name: "Deactivate account" }));
    const dialog = await dialogNamed("Deactivate sita?");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate account" }));
    const toast = await screen.findByText(
      "Account deactivated. They can no longer use the app — our server already refuses every request from this account. The sign-in service did not confirm the block, so their login screen may still accept the password.",
    );
    expect(toast.closest('[role="alert"]')).not.toBeNull();
    expect(
      screen.queryByText("Account deactivated. Their access is already blocked."),
    ).not.toBeInTheDocument();
  });

  it("after its own deactivation, saves with the new version and keeps the typed edits", async () => {
    serve(member(), {
      "POST /admin/members/m9/deactivate": () => ({
        member: member({ is_active: false, updated_at: "2026-12-09T11:05:00Z" }),
        warning: null,
        previous_updated_at: "2026-12-09T11:00:00Z",
      }),
      "PATCH /admin/members/m9": () => member({ business_name: "Mine", updated_at: "2026-12-09T11:06:00Z" }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    const business = await screen.findByLabelText(/^Business name/);
    await user.clear(business);
    await user.type(business, "Mine");
    await user.click(screen.getByRole("button", { name: "Deactivate account" }));
    await user.click(within(await dialogNamed("Deactivate sita?")).getByRole("button", { name: "Deactivate account" }));
    expect(await screen.findByText("This account is deactivated and cannot sign in.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Business name/)).toHaveValue("Mine");
    expect(screen.queryByText(/changed by someone else/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
    expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({
      business_name: "Mine",
      expected_updated_at: "2026-12-09T11:05:00Z",
    });
  });

  it("blocks saving after a deactivation when someone else saved the account in between", async () => {
    serve(member(), {
      "POST /admin/members/m9/deactivate": () => ({
        // Another admin saved at 11:30, after this page loaded the 11:00 version.
        member: member({ business_name: "Theirs", is_active: false, updated_at: "2026-12-09T11:35:00Z" }),
        warning: null,
        previous_updated_at: "2026-12-09T11:30:00Z",
      }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    const business = await screen.findByLabelText(/^Business name/);
    await user.clear(business);
    await user.type(business, "Mine");
    await user.click(screen.getByRole("button", { name: "Deactivate account" }));
    await user.click(within(await dialogNamed("Deactivate sita?")).getByRole("button", { name: "Deactivate account" }));

    expect(
      await screen.findByText("This member was changed by someone else. Reload to see their changes."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(screen.getByLabelText(/^Business name/)).toHaveValue("Mine");
    expect(screen.getByText("This account is deactivated and cannot sign in.")).toBeInTheDocument();
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("keeps the account active when the confirm is declined", async () => {
    serve(member(), {
      "POST /admin/members/m9/deactivate": () => ({
        member: member({ is_active: false }),
        warning: null,
        previous_updated_at: "2026-12-09T11:00:00Z",
      }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("button", { name: "Deactivate account" }));
    const dialog = await dialogNamed("Deactivate sita?");
    await user.click(within(dialog).getByRole("button", { name: "Keep account active" }));
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    expect(screen.getByText("This account can sign in.")).toBeInTheDocument();
  });

  it("reactivates without a confirm, and explains a sign-in service failure", async () => {
    let up = false;
    serve(member({ is_active: false }), {
      "POST /admin/members/m9/activate": () =>
        up
          ? { member: member(), previous_updated_at: "2026-12-09T11:00:00Z" }
          : jsonResponse(502, { detail: "Account service unavailable", code: "auth_unavailable" }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("button", { name: "Reactivate account" }));
    expect(
      await screen.findByText(
        "The sign-in service is not responding. Nothing was changed. Try again in a minute.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    up = true;
    await user.click(screen.getByRole("button", { name: "Reactivate account" }));
    expect(
      await screen.findByText("Account reactivated. sita can sign in again."),
    ).toBeInTheDocument();
    expect(await screen.findByText("This account can sign in.")).toBeInTheDocument();
  });

  it("on the admin's own account, disables the account type and Deactivate", async () => {
    serve(member({ id: "m9", username: "owner", role: "admin", business_name: null }));
    renderRoutes("/members/m9");
    const admin = await screen.findByRole("radio", { name: /^Admin/ });
    expect(admin).toBeChecked();
    expect(admin).toBeDisabled();
    expect(screen.getByRole("radio", { name: /^Member/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deactivate account" })).toBeDisabled();
    expect(screen.getAllByText("You cannot change or deactivate your own account.")).toHaveLength(2);
    // Admin rules: only the contact person is required, so a save is not blocked by the rest.
    expect(screen.getAllByText("Optional for admins").length).toBeGreaterThan(0);
  });

  it("allows credit after a confirm that keeps credit off first, saves at once and toasts", async () => {
    const account = member({ business_name: "Test Traders" });
    serve(account, {
      "PATCH /admin/members/m9/credit": () =>
        member({ business_name: "Test Traders", credit_allowed: true, updated_at: "2026-12-09T11:10:00Z" }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    const card = (await screen.findByRole("heading", { name: "Payment options" })).closest("section");
    expect(card).not.toBeNull();
    // The card sits between the form and Account access.
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings.indexOf("Payment options")).toBeLessThan(headings.indexOf("Account access"));
    expect(card).toHaveTextContent(
      "When this is on, Test Traders can choose Pay later on credit at checkout. You collect the money yourself and mark the order paid. It is off by default.",
    );
    expect(card).toHaveTextContent("Orders already placed on credit stay on credit.");

    const toggle = within(card as HTMLElement).getByRole("switch", { name: "Allow pay later on credit" });
    expect(toggle).not.toBeChecked();
    expect(card).toHaveTextContent("Off");

    await user.click(toggle);
    const dialog = await dialogNamed("Allow Test Traders to pay later on credit?");
    expect(dialog).toHaveTextContent(
      "Test Traders will be able to place orders without paying online. You will need to collect the money yourself and mark each order paid.",
    );
    expect(within(dialog).getByRole("button", { name: "Keep credit off" })).toHaveFocus();
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Allow credit" }));
    expect(await screen.findByText("Credit is on for Test Traders.")).toBeInTheDocument();
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({ credit_allowed: true });
    await waitFor(() =>
      expect(within(card as HTMLElement).getByRole("switch", { name: "Allow pay later on credit" })).toBeChecked(),
    );
    expect(card).toHaveTextContent("On");
  });

  it("turns credit off with no confirm and toasts", async () => {
    serve(member({ business_name: "Test Traders", credit_allowed: true }), {
      "PATCH /admin/members/m9/credit": () =>
        member({ business_name: "Test Traders", credit_allowed: false, updated_at: "2026-12-09T11:10:00Z" }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    const toggle = await screen.findByRole("switch", { name: "Allow pay later on credit" });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(await screen.findByText("Credit is off for Test Traders.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ credit_allowed: false });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Allow pay later on credit" })).not.toBeChecked());
  });

  it("sends nothing and leaves the switch off when Keep credit off is chosen", async () => {
    serve(member({ business_name: "Test Traders" }), {
      "PATCH /admin/members/m9/credit": () => member({ credit_allowed: true }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("switch", { name: "Allow pay later on credit" }));
    const dialog = await dialogNamed("Allow Test Traders to pay later on credit?");
    await user.click(within(dialog).getByRole("button", { name: "Keep credit off" }));
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
    expect(screen.getByRole("switch", { name: "Allow pay later on credit" })).not.toBeChecked();
  });

  it("rolls the switch back and says so when the save fails, and is busy while it runs", async () => {
    let release: (() => void) | undefined;
    serve(member({ business_name: "Test Traders" }), {
      "PATCH /admin/members/m9/credit": () =>
        new Promise((resolve) => {
          release = () => resolve(jsonResponse(500, { detail: "boom", code: "server_error" }));
        }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("switch", { name: "Allow pay later on credit" }));
    const dialog = await dialogNamed("Allow Test Traders to pay later on credit?");
    await user.click(within(dialog).getByRole("button", { name: "Allow credit" }));

    const busy = await screen.findByRole("switch", { name: "Allow pay later on credit" });
    await waitFor(() => expect(busy).toBeDisabled());
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(busy).toBeChecked(); // shows the value being saved

    release?.();
    expect(
      await screen.findByText("We could not change credit. Nothing was changed. Try again in a moment."),
    ).toBeInTheDocument();
    await waitFor(() => expect(busy).toBeEnabled());
    expect(busy).not.toBeChecked();
    expect(busy).not.toHaveAttribute("aria-busy");
    expect(screen.queryByText(/Credit is on for/)).not.toBeInTheDocument();
  });

  it("moves its own version on after a credit change, so the next save is not a false conflict", async () => {
    serve(member({ business_name: "Test Traders" }), {
      "PATCH /admin/members/m9/credit": () =>
        member({ business_name: "Test Traders", credit_allowed: true, updated_at: "2026-12-09T11:10:00Z" }),
      "PATCH /admin/members/m9": () =>
        member({ business_name: "Mine", credit_allowed: true, updated_at: "2026-12-09T11:11:00Z" }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("switch", { name: "Allow pay later on credit" }));
    await user.click(
      within(await dialogNamed("Allow Test Traders to pay later on credit?")).getByRole("button", {
        name: "Allow credit",
      }),
    );
    await screen.findByText("Credit is on for Test Traders.");
    const business = screen.getByLabelText(/^Business name/);
    await user.clear(business);
    await user.type(business, "Mine");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
    const save = calls.filter((call) => call.method === "PATCH").pop();
    expect(save?.body).toMatchObject({ expected_updated_at: "2026-12-09T11:10:00Z" });
  });

  it("shows no Payment options card on an admin account", async () => {
    serve(member({ username: "meena", role: "admin", business_name: null }));
    renderRoutes("/members/m9");
    await screen.findByRole("heading", { name: "Account access" });
    expect(screen.queryByRole("heading", { name: "Payment options" })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("shows the last-admin message when the server refuses", async () => {
    serve(member({ username: "meena", role: "admin" }), {
      "POST /admin/members/m9/deactivate": () =>
        jsonResponse(409, { detail: "The last active admin cannot be removed", code: "last_admin" }),
    });
    const user = userEvent.setup();
    renderRoutes("/members/m9");
    await user.click(await screen.findByRole("button", { name: "Deactivate account" }));
    const dialog = await dialogNamed("Deactivate meena?");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate account" }));
    expect(
      await screen.findByText("This is the last active admin. Make another admin first."),
    ).toBeInTheDocument();
  });
});
