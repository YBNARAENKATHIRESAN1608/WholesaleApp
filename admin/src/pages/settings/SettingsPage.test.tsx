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
import { gstinCheckChar, gstinChecksumOk } from "../../lib/gstStates";
import type { SettingsOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Append the mod-36 check digit, re-stated here so the tests do not trust the code. */
function withCheck(first14: string): string {
  let total = 0;
  for (let index = 0; index < first14.length; index += 1) {
    const product = CHARSET.indexOf(first14[index]) * (index % 2 === 0 ? 1 : 2);
    total += Math.floor(product / 36) + (product % 36);
  }
  return first14 + CHARSET[(36 - (total % 36)) % 36];
}

/** Change one character to another of the same kind (digit for digit, letter for letter). */
function typo(gstin: string, position: number): string {
  const char = gstin[position];
  const replacement = /[0-9]/.test(char)
    ? String((Number(char) + 1) % 10)
    : String.fromCharCode(((char.charCodeAt(0) - 65 + 1) % 26) + 65);
  return gstin.slice(0, position) + replacement + gstin.slice(position + 1);
}

// Made-up GSTINs (not real businesses) with a correct check digit.
const GSTIN_TN = withCheck("33ABCDE1234F1Z");
const GENERATED = [
  "33ABCDE1234F1Z",
  "29PQRST6789K2Z",
  "07ZZZZZ0000A9Z",
  "27AAAAA9999ZAZ",
  "36MNOPQ5555LBZ",
  "99XYZAB1357C1Z",
].map(withCheck);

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
  gstin: GSTIN_TN,
  address: "12 Market Road, Chennai - 600001",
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
  await user.type(screen.getByLabelText(/^GSTIN/), GSTIN_TN.toLowerCase());
  await user.type(screen.getByLabelText(/^Address/), "12 Market Road, Chennai - 600001");
  await user.selectOptions(screen.getByLabelText(/^State \*/), "Tamil Nadu");
  await user.clear(screen.getByLabelText(/^Invoice prefix/));
  await user.type(screen.getByLabelText(/^Invoice prefix/), "kw");
}

describe("GSTIN check digit", () => {
  it.each(GENERATED)("accepts the generated GSTIN %s", (gstin) => {
    expect(gstin).toHaveLength(15);
    expect(gstinChecksumOk(gstin)).toBe(true);
    expect(gstinCheckChar(gstin.slice(0, 14))).toBe(gstin[14]);
  });

  it.each(GENERATED)("refuses every one-character typo in %s", (gstin) => {
    for (let position = 0; position < 15; position += 1) {
      if (position === 13) continue; // always "Z"; the format check catches a change there
      const changed = typo(gstin, position);
      expect(changed).not.toBe(gstin);
      expect(gstinChecksumOk(changed)).toBe(false);
    }
  });

  it("refuses bad characters and lengths", () => {
    expect(gstinChecksumOk("")).toBe(false);
    expect(gstinChecksumOk(GSTIN_TN.slice(0, 14))).toBe(false);
    expect(gstinChecksumOk(GSTIN_TN + "1")).toBe(false);
    expect(gstinChecksumOk(GSTIN_TN.toLowerCase())).toBe(false);
    expect(gstinCheckChar("33ABCDE1234F1*")).toBeNull();
    expect(gstinCheckChar("33ABCDE1234F1")).toBeNull();
  });
});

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
    await user.type(screen.getByLabelText(/^Invoice prefix/), "kw1");
    expect(screen.getByLabelText(/^Invoice prefix/)).toHaveValue("KW1");
  });

  it("keeps the invoice prefix to 1 to 5 letters or numbers and shows the full number format", async () => {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    await screen.findByLabelText(/^Legal name/);
    expect(
      screen.getByText("Starts every invoice number, for example INV/26-27/0001."),
    ).toBeInTheDocument();
    const prefix = screen.getByLabelText(/^Invoice prefix/);
    expect(prefix).toHaveAttribute("maxLength", "5");
    for (const bad of ["IN/V", "IN-V", "IN V"]) {
      await user.clear(prefix);
      await user.type(prefix, bad);
      await user.tab();
      expect(
        await screen.findByText("Invoice prefix is 1 to 5 letters or numbers, for example INV."),
      ).toBeInTheDocument();
    }
    await user.clear(prefix);
    await user.type(prefix, "ab123");
    await user.tab();
    expect(prefix).toHaveValue("AB123");
    expect(
      screen.queryByText("Invoice prefix is 1 to 5 letters or numbers, for example INV."),
    ).not.toBeInTheDocument();
  });

  it("shows the error, without crashing, when the saved prefix is longer than 5", async () => {
    serve({ ...SAVED, invoice_prefix: "INVOICE/24" });
    const user = userEvent.setup();
    renderRoutes("/settings");
    const prefix = await screen.findByLabelText(/^Invoice prefix/);
    expect(prefix).toHaveValue("INVOICE/24");
    expect(
      await screen.findByText("Invoice prefix is 1 to 5 letters or numbers, for example INV."),
    ).toBeInTheDocument();
    expect(prefix).toHaveAttribute("aria-invalid", "true");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(puts).toHaveLength(0);

    await user.clear(prefix);
    await user.type(prefix, "inv");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body).toMatchObject({ invoice_prefix: "INV" });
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

  it.each([
    ["33ABC", "A GSTIN has exactly 15 characters. You typed 5."],
    [GSTIN_TN + "9", "A GSTIN has exactly 15 characters. You typed 16."],
    ["33ABCDE1234F1X5", "This GSTIN doesn't follow the GST format, for example 33ABCDE1234F1Z7."],
    [typo(GSTIN_TN, 14), "This GSTIN's last character doesn't match — please check for a typo."],
    [typo(GSTIN_TN, 6), "This GSTIN's last character doesn't match — please check for a typo."],
    [withCheck("29ABCDE1234F1Z"), "The first two digits of the GSTIN must match the state."],
  ])("explains what is wrong with the GSTIN %s", async (gstin, message) => {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    await screen.findByLabelText(/^Legal name/);
    await user.selectOptions(screen.getByLabelText(/^State \*/), "Tamil Nadu");
    await user.type(screen.getByLabelText(/^GSTIN/), gstin);
    await user.tab();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText(/^GSTIN/)).toHaveAttribute("aria-invalid", "true");
  });

  it("accepts a GSTIN with the right check digit", async () => {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    await screen.findByLabelText(/^Legal name/);
    await user.selectOptions(screen.getByLabelText(/^State \*/), "Tamil Nadu");
    await user.type(screen.getByLabelText(/^GSTIN/), GSTIN_TN);
    await user.tab();
    expect(screen.getByLabelText(/^GSTIN/)).not.toHaveAttribute("aria-invalid", "true");
  });

  async function typeEmail(value: string) {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    const email = await screen.findByLabelText("Alert e-mail");
    await user.type(email, value);
    await user.tab();
    return email;
  }

  it.each([
    ["rebuild-test@gmail.comHHHHHH", "rebuild-test@gmail.com"],
    ["name@gmail.comx", "name@gmail.com"],
    ["name@gmial.com", "name@gmail.com"],
    ["name@gmail.co", "name@gmail.com"],
    ["name@gmail..com", "name@gmail.com"],
    ["Name.Test@GMAIL.CON", "Name.Test@gmail.com"],
    ["name@yahoo.co.on", "name@yahoo.co.in"],
    ["name@hotmial.com", "name@hotmail.com"],
    ["name@rediffmial.com", "name@rediffmail.com"],
    ["name@icloud.co", "name@icloud.com"],
  ])("asks about a likely provider typo in %s", async (value, suggestion) => {
    const email = await typeEmail(value);
    expect(await screen.findByText(`Did you mean ${suggestion}?`)).toBeInTheDocument();
    expect(email).toHaveAttribute("aria-invalid", "true");
  });

  it.each([
    "name@example",
    "name@example.c",
    "name@example.abcdefghijklmnopqrstuvwxy",
    "name@example.c0m",
    "name@example..com",
    "name..x@example.com",
    ".name@example.com",
    "name@@example.com",
    "name@-example.com",
    "a?cc=x@example.com",
    "a&b=c@example.com",
    "mailto:owner@example.com",
  ])("refuses the badly formed e-mail %s", async (value) => {
    await typeEmail(value);
    expect(
      await screen.findByText("Enter an e-mail address like name@example.com."),
    ).toBeInTheDocument();
  });

  it.each([
    "owner@example.com",
    "Owner.Name+orders@Gmail.com",
    "owner@yahoo.co.in",
    "owner@ymail.com",
    "owner@mail.com",
    "owner@yahoo.co.uk",
    "owner@my-shop.example.co.in",
    "owner@example.photography",
    "o'brien@example.com",
  ])("accepts the e-mail %s", async (value) => {
    const email = await typeEmail(value);
    expect(email).not.toHaveAttribute("aria-invalid", "true");
    expect(document.querySelectorAll(".field-error")).toHaveLength(0);
  });

  it("leaves the alert e-mail optional", async () => {
    const email = await typeEmail("   ");
    expect(email).not.toHaveAttribute("aria-invalid", "true");
  });

  it.each([
    "Chennai 600001",
    "12 Market Road, Chennai",
    "12 Market Road, Chennai 60001",
    "12 Market Road, Chennai 6000011",
    "12 Market Road, Chennai 012345",
    "12 Market Road, Chennai PIN600001X",
  ])("asks for the full address with a PIN code, not %s", async (value) => {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    const address = await screen.findByLabelText(/^Address/);
    await user.type(address, value);
    await user.tab();
    expect(
      await screen.findByText("Include the full address with the 6-digit PIN code."),
    ).toBeInTheDocument();
    expect(address).toHaveAttribute("aria-invalid", "true");
  });

  it.each(["Chennai - 600001", "600001, 12 Market Road, Chennai", "Shop 4, Market Road, Chennai-600001."])(
    "accepts the address %s",
    async (value) => {
      serve(FIRST_RUN);
      const user = userEvent.setup();
      renderRoutes("/settings");
      const address = await screen.findByLabelText(/^Address/);
      await user.type(address, value);
      await user.tab();
      expect(address).not.toHaveAttribute("aria-invalid", "true");
    },
  );

  it.each(["AB", "123", "-- 12 --", "..."])("asks for a real legal name, not %s", async (value) => {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    const legal = await screen.findByLabelText(/^Legal name/);
    await user.type(legal, value);
    await user.tab();
    expect(
      await screen.findByText("Legal name needs at least 3 characters, including letters."),
    ).toBeInTheDocument();
    expect(legal).toHaveAttribute("aria-invalid", "true");
  });

  it.each(["ABC", "M&S", "3M India Ltd", "சரவணா"])("accepts the legal name %s", async (value) => {
    serve(FIRST_RUN);
    const user = userEvent.setup();
    renderRoutes("/settings");
    const legal = await screen.findByLabelText(/^Legal name/);
    await user.type(legal, value);
    await user.tab();
    expect(legal).not.toHaveAttribute("aria-invalid", "true");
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
      gstin: GSTIN_TN,
      address: "12 Market Road, Chennai - 600001",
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
          {
            loc: ["body", "gstin"],
            msg: "Value error, This GSTIN's last character doesn't match — please check for a typo.",
            type: "value_error",
          },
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
      await screen.findByText("This GSTIN's last character doesn't match — please check for a typo."),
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
