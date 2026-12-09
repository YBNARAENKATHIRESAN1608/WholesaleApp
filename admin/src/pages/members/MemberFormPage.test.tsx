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
        "That GSTIN doesn't look right. It has 15 letters and numbers, for example 33ABCDE1234F1Z5.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Enter a 10-digit mobile number.")).toBeInTheDocument();
    expect(posted).toHaveLength(0);

    await user.type(gstin, "5");
    await user.clear(screen.getByLabelText(/^Phone/));
    await user.type(screen.getByLabelText(/^Phone/), "+91 98400 00001");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await screen.findByRole("alertdialog", { name: "Account created" });
    expect(posted[0].body).toMatchObject({
      username: "sita",
      role: "member",
      phone: "9840000001",
      gstin: "33ABCDE1234F1Z5",
      state_code: "33",
      business_name: "Sita Stores",
    });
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
