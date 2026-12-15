import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../../components/Toast";
import { order } from "../../test/orderFixtures";
import { jsonResponse, mockApi, resetSupabase } from "../../test/utils";
import { InvoiceCard } from "./InvoiceCard";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const INVOICE = { number: "INV/26-27/0001", date: "2026-12-12T07:00:00Z", total: "4914.00", printable: true };

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderCard(invoice: ReturnType<typeof order>["invoice"]) {
  render(
    <MemoryRouter>
      <ToastProvider>
        <InvoiceCard order={order({ invoice })} />
      </ToastProvider>
    </MemoryRouter>,
  );
}

function stubDownload() {
  const create = vi.fn(() => "blob:invoice");
  const revoke = vi.fn();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  return { names, revoke };
}

describe("InvoiceCard", () => {
  it("says there is no invoice yet and shows no button", () => {
    renderCard(null);
    expect(screen.getByRole("heading", { level: 2, name: "Invoice" })).toBeInTheDocument();
    expect(
      screen.getByText("No invoice yet. It is created when the order is paid or, for credit orders, when you confirm it."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the number, date and total with a Download invoice button", () => {
    renderCard(INVOICE);
    expect(screen.getByText("INV/26-27/0001")).toBeInTheDocument();
    expect(screen.getByText("12 Dec 2026")).toBeInTheDocument();
    expect(screen.getByText("₹4,914.00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download invoice" })).toHaveClass("button-secondary");
  });

  it("shows the Settings warning and no button when the invoice cannot be printed yet", () => {
    renderCard({ ...INVOICE, printable: false });
    expect(
      screen.getByText(
        "Add your business details in Settings to print this invoice. The invoice number INV/26-27/0001 is already reserved for this order.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");
    expect(screen.queryByRole("button", { name: "Download invoice" })).not.toBeInTheDocument();
    expect(document.querySelector(".callout-warning")).not.toBeNull();
  });

  it("downloads the PDF as INV-26-27-0001.pdf, shows Preparing… meanwhile and says so", async () => {
    let release: (() => void) | undefined;
    mockApi({
      "GET /admin/orders/o1/invoice": () =>
        new Promise((resolve) => {
          release = () => resolve(new Response(new Blob(["%PDF"]), { headers: { "Content-Type": "application/pdf" } }));
        }),
    });
    const { names, revoke } = stubDownload();
    renderCard(INVOICE);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Download invoice" }));
    expect(await screen.findByRole("button", { name: "Preparing…" })).toBeDisabled();
    release?.();
    expect(await screen.findByText("Invoice downloaded.")).toBeInTheDocument();
    expect(names).toEqual(["INV-26-27-0001.pdf"]);
    expect(screen.getByRole("button", { name: "Download invoice" })).toBeEnabled();
    await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:invoice"), { timeout: 2000 });
  });

  it("explains a server failure and puts the button back", async () => {
    mockApi({ "GET /admin/orders/o1/invoice": jsonResponse(500, { detail: "boom" }) });
    stubDownload();
    renderCard(INVOICE);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Download invoice" }));
    expect(
      await screen.findByText("We could not prepare the invoice. Check your internet connection and try again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download invoice" })).toBeEnabled();
    expect(screen.queryByText("Invoice downloaded.")).not.toBeInTheDocument();
  });

  it("explains a network failure the same way", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    stubDownload();
    renderCard(INVOICE);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Download invoice" }));
    expect(
      await screen.findByText("We could not prepare the invoice. Check your internet connection and try again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download invoice" })).toBeEnabled();
  });

  it("switches to the Settings message when the server says the business details are missing", async () => {
    mockApi({
      "GET /admin/orders/o1/invoice": jsonResponse(409, { detail: "details missing", code: "business_details_missing" }),
    });
    stubDownload();
    renderCard(INVOICE);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Download invoice" }));
    const link = await screen.findByRole("link", { name: "Open Settings" });
    expect(link).toHaveAttribute("href", "/settings");
    expect(within(link.closest("section") as HTMLElement).queryByRole("button")).not.toBeInTheDocument();
    expect(
      screen.queryByText("We could not prepare the invoice. Check your internet connection and try again."),
    ).not.toBeInTheDocument();
  });
});
