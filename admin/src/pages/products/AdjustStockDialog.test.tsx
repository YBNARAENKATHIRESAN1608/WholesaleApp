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
import type { ProductAdminOut, ProductDetailAdminOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const NAME = "Whole wheat atta 5 kg";

function detail(overrides: Partial<ProductDetailAdminOut> = {}): ProductDetailAdminOut {
  return {
    id: "p9",
    sku: "ATTA-5",
    name: NAME,
    category_id: "c1",
    category_name: "Flour",
    parent_category_name: "Grains",
    unit: "pack",
    pack_size: "5 x 1 kg",
    icon: "🌾",
    price: "1234.50",
    mrp: null,
    gst_rate: "5.00",
    moq: 10,
    qty_step: 5,
    stock_qty: 5,
    stock_status: "out_of_stock",
    is_active: true,
    thumb_url: null,
    updated_at: "2026-12-09T11:00:00Z",
    description: null,
    hsn_code: null,
    images: [],
    ...overrides,
  };
}

function row(overrides: Partial<ProductAdminOut> = {}): ProductAdminOut {
  const { description: _d, hsn_code: _h, images: _i, ...base } = detail();
  return { ...base, ...overrides };
}

const settings = {
  legal_name: null,
  gstin: null,
  address: null,
  state: null,
  state_code: null,
  invoice_prefix: "INV",
  alert_email: null,
  low_stock_threshold: 10,
  payment_timeout_minutes: 30,
  updated_at: null,
};

const EMPTY_MOVEMENTS = { items: [], page: 1, page_size: 10, total: 0 };

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Server {
  posts: MockRequest[];
  /** What the product looks like on the next read. */
  current: { stock: ProductDetailAdminOut };
}

/** The API for one product at /products/p9 and the list. `adjust` answers the stock change. */
function serve(adjust: (request: MockRequest) => Response | unknown): Server {
  const server: Server = { posts: [], current: { stock: detail() } };
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/categories": [],
    "GET /admin/settings": settings,
    "GET /admin/products": () => ({
      items: [row({ stock_qty: server.current.stock.stock_qty, stock_status: server.current.stock.stock_status })],
      page: 1,
      page_size: 25,
      total: 1,
    }),
    "GET /admin/products/p9": () => server.current.stock,
    "GET /admin/products/p9/stock-movements": EMPTY_MOVEMENTS,
    "POST /admin/products/p9/stock-adjustments": (request: MockRequest) => {
      server.posts.push(request);
      return adjust(request);
    },
  });
  return server;
}

async function openFromCard(user: ReturnType<typeof userEvent.setup>) {
  renderRoutes("/products/p9");
  await user.click(await screen.findByRole("button", { name: "Adjust stock" }));
  return within(await screen.findByRole("dialog", { name: "Adjust stock" }));
}

describe("Adjust stock dialog", () => {
  it("names the product and its count, and relabels Quantity to match what is being done", async () => {
    serve(() => ({}));
    const user = userEvent.setup();
    const dialog = await openFromCard(user);

    expect(dialog.getByText(`${NAME} · now 5`)).toBeInTheDocument();
    expect(dialog.getByRole("radio", { name: "Add stock" })).toBeChecked();
    expect(dialog.getByLabelText(/^Number to add/)).toBeInTheDocument();

    await user.click(dialog.getByRole("radio", { name: "Remove stock" }));
    expect(dialog.getByLabelText(/^Number to remove/)).toBeInTheDocument();

    await user.click(dialog.getByRole("radio", { name: "Set exact count" }));
    expect(dialog.getByLabelText(/^New stock count/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Save stock change" })).toBeEnabled();
  });

  it("previews the new count, and blocks a change below 0 or to the same count", async () => {
    serve(() => ({}));
    const user = userEvent.setup();
    const dialog = await openFromCard(user);

    await user.type(dialog.getByLabelText(/^Number to add/), "20");
    const preview = dialog.getByText("Stock after this change: 25");
    expect(preview).toHaveAttribute("aria-live", "polite");
    expect(dialog.getByRole("button", { name: "Save stock change" })).toBeEnabled();

    await user.click(dialog.getByRole("radio", { name: "Remove stock" }));
    const remove = dialog.getByLabelText(/^Number to remove/);
    await user.clear(remove);
    await user.type(remove, "8");
    const tooLow = dialog.getByText("That would take stock below 0. You only have 5.");
    expect(tooLow).toHaveClass("stock-preview-bad");
    expect(dialog.getByRole("button", { name: "Save stock change" })).toBeDisabled();

    await user.click(dialog.getByRole("radio", { name: "Set exact count" }));
    const set = dialog.getByLabelText(/^New stock count/);
    await user.clear(set);
    await user.type(set, "5");
    expect(dialog.getByText("That is the same as the current stock.")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Save stock change" })).toBeDisabled();

    await user.clear(set);
    await user.type(set, "0");
    expect(dialog.getByText("Stock after this change: 0")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Save stock change" })).toBeEnabled();
  });

  it("needs a reason, asks for details when the reason is Other, and counts the note", async () => {
    const server = serve(() => ({}));
    const user = userEvent.setup();
    const dialog = await openFromCard(user);

    await user.type(dialog.getByLabelText(/^Number to add/), "20");
    await user.click(dialog.getByRole("button", { name: "Save stock change" }));
    expect(dialog.getByText("Choose a reason.")).toBeInTheDocument();
    expect(server.posts).toHaveLength(0);

    expect(dialog.getByText(/Add details if useful, for example the supplier or invoice number\./)).toBeInTheDocument();
    const options = dialog.getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual([
      "Choose a reason",
      "New delivery received",
      "Damaged or expired",
      "Returned by a retailer",
      "Stock count correction",
      "Other",
    ]);

    await user.selectOptions(dialog.getByLabelText(/^Reason/), "Other");
    expect(dialog.getByText("Please say what happened.")).toBeInTheDocument();
    expect(dialog.queryByText(/for example the supplier/)).not.toBeInTheDocument();

    const note = dialog.getByLabelText("Note");
    expect(note).toHaveAttribute("maxlength", "500");
    await user.type(note, "Broken bags");
    expect(dialog.getByText("11 / 500")).toBeInTheDocument();
  });

  it("saves the change, closes, says what the stock is now and refreshes the Stock card", async () => {
    const server = serve(() => {
      server.current.stock = detail({ stock_qty: 25, stock_status: "in_stock" });
      return {
        stock_qty: 25,
        stock_status: "in_stock",
        movement: {
          id: "m1",
          created_at: "2026-12-09T11:30:00Z",
          change: 20,
          stock_after: 25,
          reason: "new_delivery",
          note: "Invoice 88",
          actor_username: "owner",
        },
      };
    });
    const user = userEvent.setup();
    const dialog = await openFromCard(user);

    await user.type(dialog.getByLabelText(/^Number to add/), "20");
    await user.selectOptions(dialog.getByLabelText(/^Reason/), "New delivery received");
    await user.type(dialog.getByLabelText("Note"), "  Invoice 88 ");
    await user.click(dialog.getByRole("button", { name: "Save stock change" }));

    expect(await screen.findByText(`Stock updated. ${NAME} now has 25.`)).toBeInTheDocument();
    expect(server.posts).toHaveLength(1);
    expect(server.posts[0].body).toEqual({
      mode: "add",
      quantity: 20,
      reason: "new_delivery",
      note: "Invoice 88",
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Adjust stock" })).not.toBeInTheDocument());
    // The Stock card shows the number the server now reports.
    const card = screen.getByRole("region", { name: "Stock" });
    await waitFor(() => expect(within(card).getByText("25")).toBeInTheDocument());
    expect(within(card).getByText("In stock")).toBeInTheDocument();
  });

  it("leaves the note out of the request when it is blank", async () => {
    const server = serve(() => ({
      stock_qty: 3,
      stock_status: "out_of_stock",
      movement: {
        id: "m2",
        created_at: "2026-12-09T11:30:00Z",
        change: -2,
        stock_after: 3,
        reason: "damaged",
        note: null,
        actor_username: "owner",
      },
    }));
    const user = userEvent.setup();
    const dialog = await openFromCard(user);

    await user.click(dialog.getByRole("radio", { name: "Remove stock" }));
    await user.type(dialog.getByLabelText(/^Number to remove/), "2");
    await user.selectOptions(dialog.getByLabelText(/^Reason/), "Damaged or expired");
    await user.click(dialog.getByRole("button", { name: "Save stock change" }));

    await waitFor(() => expect(server.posts).toHaveLength(1));
    expect(server.posts[0].body).toEqual({ mode: "remove", quantity: 2, reason: "damaged" });
  });

  it.each([
    [
      "stock_negative",
      jsonResponse(409, { detail: "Stock cannot go below 0", code: "stock_negative" }),
      "That would take stock below 0. You only have 5.",
    ],
    [
      "stock_unchanged",
      jsonResponse(422, { detail: "That is the same as the current stock", code: "stock_unchanged" }),
      "That is the same as the current stock.",
    ],
  ])("shows a %s refusal inside the dialog and keeps what was typed", async (_code, response, message) => {
    serve(() => response);
    const user = userEvent.setup();
    const dialog = await openFromCard(user);

    await user.type(dialog.getByLabelText(/^Number to add/), "20");
    await user.selectOptions(dialog.getByLabelText(/^Reason/), "Other");
    await user.type(dialog.getByLabelText("Note"), "kept");
    await user.click(dialog.getByRole("button", { name: "Save stock change" }));

    const alert = await dialog.findByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(screen.getByRole("dialog", { name: "Adjust stock" })).toBeInTheDocument();
    expect(dialog.getByLabelText(/^Number to add/)).toHaveValue("20");
    expect(dialog.getByLabelText(/^Reason/)).toHaveValue("other");
    expect(dialog.getByLabelText("Note")).toHaveValue("kept");
    expect(dialog.getByRole("button", { name: "Save stock change" })).toBeEnabled();
  });

  it("closes with Keep current stock and makes no request", async () => {
    const server = serve(() => ({}));
    const user = userEvent.setup();
    const dialog = await openFromCard(user);

    await user.type(dialog.getByLabelText(/^Number to add/), "20");
    await user.click(dialog.getByRole("button", { name: "Keep current stock" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Adjust stock" })).not.toBeInTheDocument());
    expect(server.posts).toHaveLength(0);
  });

  it("opens from the Adjust stock button on a products list row", async () => {
    serve(() => ({}));
    const user = userEvent.setup();
    renderRoutes("/products");

    const button = await screen.findByRole("button", { name: `Adjust stock for ${NAME}` });
    expect(button).toHaveTextContent("Adjust stock");
    await user.click(button);

    const dialog = within(await screen.findByRole("dialog", { name: "Adjust stock" }));
    expect(dialog.getByText(`${NAME} · now 5`)).toBeInTheDocument();
  });
});
