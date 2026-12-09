import { screen, waitFor } from "@testing-library/react";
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
import type { SettingsOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const FIRST_RUN: SettingsOut = {
  legal_name: null,
  gstin: null,
  address: null,
  state: null,
  state_code: null,
  invoice_prefix: "INV",
  alert_email: null,
  low_stock_threshold: 10,
  payment_timeout_minutes: 10,
  updated_at: null,
};

const SAVED: SettingsOut = {
  legal_name: "Kumar Wholesale Pvt Ltd",
  gstin: "33ABCDE1234F1Z5",
  address: "12 Market Road, Chennai",
  state: "Tamil Nadu",
  state_code: "33",
  invoice_prefix: "KW",
  alert_email: "owner@example.com",
  low_stock_threshold: 25,
  payment_timeout_minutes: 30,
  updated_at: "2026-12-09T10:00:00Z",
};

let puts: MockRequest[];

function serve(
  initial: SettingsOut,
  put: (request: MockRequest) => Response | unknown = () => ({ ...SAVED }),
) {
  puts = [];
  const state = { current: initial };
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/settings": () => state.current,
    "PUT /admin/settings": (request: MockRequest) => {
      puts.push(request);
      return put(request);
    },
  });
  return state;
}

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function fillAll(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^Legal name/), "Kumar Wholesale Pvt Ltd");
  await user.type(screen.getByLabelText(/^GSTIN/), "33abcde1234f1z5");
  await user.type(screen.getByLabelText(/^Address/), "12 Market Road, Chennai");
  await user.selectOptions(screen.getByLabelText(/^State \*/), "Tamil Nadu");
  await user.clear(screen.getByLabelText(/^Invoice prefix/));
  await user.type(screen.getByLabelText(/^Invoice prefix/), "kw");
}

describe("Settings", () => {
  it("on first run leaves every required field blank, shows the defaults, and no errors", async () => {
    serve(FIRST_RUN);
    renderRoutes("/settings");
    expect(await screen.findByLabelText(/^Legal name/)).toHaveValue("");
    expect(screen.getByLabelText(/^GSTIN/)).toHaveValue("");
    expect(screen.getByLabelText(/^Address/)).toHaveValue("");
    expect(screen.getByLabelText(/^State \*/)).toHaveValue("");
    expect(screen.getByLabelText("State code")).toHaveValue("");
    expect(screen.getByLabelText(/^Low stock level/)).toHaveValue("10");
    expect(screen.getByLabelText(/^Payment timeout \(minutes\)/)).toHaveValue("10");
    expect(screen.getByText("* Required")).toBeInTheDocument();
    expect(document.querySelectorAll(".field-error")).toHaveLength(0);
    expect(
      screen.getByText(/An online order that is not paid within this time is cancelled/),
    ).toBeInTheDocument();
  });

  it("shows an error only after a field is left, and for all of them on submit", async () => {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    const legal = await screen.findByLabelText(/^Legal name/);
    await user.click(legal);
    expect(document.querySelectorAll(".field-error")).toHaveLength(0);
    await user.tab();
    expect(await screen.findByText("Enter legal name.")).toBeInTheDocument();
    expect(screen.queryByText("Enter GSTIN.")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Enter GSTIN.")).toBeInTheDocument();
    expect(screen.getByText("Enter address.")).toBeInTheDocument();
    expect(screen.getByText("Choose state.")).toBeInTheDocument();
    expect(puts).toHaveLength(0);
  });

  it("fills the read-only state code from the state, and upper-cases GSTIN and prefix as typed", async () => {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    await screen.findByLabelText(/^Legal name/);
    await user.selectOptions(screen.getByLabelText(/^State \*/), "Tamil Nadu");
    const code = screen.getByLabelText("State code");
    expect(code).toHaveValue("33");
    expect(code).toHaveAttribute("readonly");
    expect(screen.getByText("Filled in automatically from the state.")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^GSTIN/), "33abc");
    expect(screen.getByLabelText(/^GSTIN/)).toHaveValue("33ABC");
    await user.clear(screen.getByLabelText(/^Invoice prefix/));
    await user.type(screen.getByLabelText(/^Invoice prefix/), "kw/1");
    expect(screen.getByLabelText(/^Invoice prefix/)).toHaveValue("KW/1");
  });

  it("checks the payment timeout, the low stock level and the e-mail", async () => {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    const minutes = await screen.findByLabelText(/^Payment timeout/);
    await user.clear(minutes);
    await user.type(minutes, "9");
    await user.tab();
    expect(await screen.findByText("Enter a number from 10 to 1440.")).toBeInTheDocument();
    await user.clear(minutes);
    await user.type(minutes, "1441");
    await user.tab();
    expect(screen.getByText("Enter a number from 10 to 1440.")).toBeInTheDocument();
    await user.clear(minutes);
    await user.type(minutes, "10");
    await user.tab();
    expect(screen.queryByText("Enter a number from 10 to 1440.")).not.toBeInTheDocument();

    const low = screen.getByLabelText(/^Low stock level/);
    await user.clear(low);
    await user.type(low, "-1");
    await user.tab();
    expect(await screen.findByText("Enter a whole number of 0 or more.")).toBeInTheDocument();

    const email = screen.getByLabelText("Alert e-mail");
    await user.type(email, "nobody");
    await user.tab();
    expect(
      await screen.findByText("Enter an e-mail address like name@example.com."),
    ).toBeInTheDocument();
  });

  it("saves with the version it opened and says so", async () => {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    await screen.findByLabelText(/^Legal name/);
    await fillAll(user);
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Settings saved.")).toBeInTheDocument();
    expect(puts[0].body).toEqual({
      legal_name: "Kumar Wholesale Pvt Ltd",
      gstin: "33ABCDE1234F1Z5",
      address: "12 Market Road, Chennai",
      state_code: "33",
      invoice_prefix: "KW",
      alert_email: null,
      low_stock_threshold: 10,
      payment_timeout_minutes: 10,
      expected_updated_at: null,
    });
    // The saved values stay in the form and it is clean again.
    expect(screen.getByLabelText(/^Low stock level/)).toHaveValue("25");
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeDisabled();
  });

  it("sends expected_updated_at on later saves", async () => {
    serve(SAVED);
    const user = userEvent.setup();
    renderRoutes("/settings");
    const minutes = await screen.findByLabelText(/^Payment timeout/);
    expect(minutes).toHaveValue("30");
    await user.clear(minutes);
    await user.type(minutes, "15");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body).toMatchObject({
      payment_timeout_minutes: 15,
      alert_email: "owner@example.com",
      expected_updated_at: "2026-12-09T10:00:00Z",
    });
  });

  it("enables Discard changes only when edited, and restores the saved values without asking", async () => {
    serve(SAVED);
    const user = userEvent.setup();
    renderRoutes("/settings");
    const legal = await screen.findByLabelText(/^Legal name/);
    const discard = screen.getByRole("button", { name: "Discard changes" });
    expect(discard).toBeDisabled();
    await user.clear(legal);
    await user.type(legal, "Something else");
    expect(discard).toBeEnabled();
    await user.click(discard);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(legal).toHaveValue("Kumar Wholesale Pvt Ltd");
    expect(discard).toBeDisabled();
  });

  it("puts a server 422 for gstin under GSTIN", async () => {
    serve(FIRST_RUN, () =>
      jsonResponse(422, {
        detail: [
          { loc: ["body", "gstin"], msg: "Value error, GSTIN must be 15 characters in the standard format", type: "value_error" },
        ],
        code: "validation_error",
      }),
    );
    const user = userEvent.setup();
    renderRoutes("/settings");
    await screen.findByLabelText(/^Legal name/);
    await fillAll(user);
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(
      await screen.findByText("GSTIN must be 15 characters in the standard format"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^GSTIN/)).toHaveAttribute("aria-invalid", "true");
  });

  it("on 409 changed_elsewhere shows the notice, blocks saving until reloaded, then reloads", async () => {
    const state = serve(SAVED, () =>
      jsonResponse(409, { detail: "Settings were changed by someone else", code: "changed_elsewhere" }),
    );
    const user = userEvent.setup();
    renderRoutes("/settings");
    const minutes = await screen.findByLabelText(/^Payment timeout/);
    await user.clear(minutes);
    await user.type(minutes, "20");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(
      await screen.findByText("These settings were changed by someone else. Reload to see their changes."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();

    state.current = { ...SAVED, payment_timeout_minutes: 45, updated_at: "2026-12-09T12:00:00Z" };
    await user.click(screen.getByRole("button", { name: "Reload settings" }));
    await waitFor(() => expect(screen.getByLabelText(/^Payment timeout/)).toHaveValue("45"));
    expect(screen.queryByText(/changed by someone else/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save settings" })).toBeEnabled();
  });

  it("tells the admin when the settings cannot be loaded", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/settings": () => jsonResponse(500, { detail: "boom", code: "http_500" }),
    });
    renderRoutes("/settings");
    expect(await screen.findByText("We could not load settings.")).toBeInTheDocument();
  });
});
