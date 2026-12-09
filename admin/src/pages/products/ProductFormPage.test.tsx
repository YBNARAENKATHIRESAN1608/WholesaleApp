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
import type { CategoryOut } from "../categories/api";
import type { ProductDetailAdminOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const GRAINS = "aaaaaaaa-0000-4000-8000-000000000002";
const FLOUR = "aaaaaaaa-0000-4000-8000-000000000001";
const SNACKS = "aaaaaaaa-0000-4000-8000-000000000003";

function category(overrides: Partial<CategoryOut>): CategoryOut {
  return {
    id: "c",
    parent_id: null,
    name: "Category",
    slug: "category",
    icon: null,
    sort_order: 0,
    is_active: true,
    has_children: false,
    updated_at: "2026-12-09T11:00:00Z",
    ...overrides,
  };
}

const categories: CategoryOut[] = [
  category({ id: GRAINS, name: "Grains", has_children: true }),
  category({ id: FLOUR, parent_id: GRAINS, name: "Flour" }),
  category({ id: SNACKS, name: "Snacks", sort_order: 1 }),
];

function detail(overrides: Partial<ProductDetailAdminOut> = {}): ProductDetailAdminOut {
  return {
    id: "p9",
    sku: "ATTA-5",
    name: "Whole wheat atta 5 kg",
    category_id: FLOUR,
    category_name: "Flour",
    parent_category_name: "Grains",
    unit: "pack",
    pack_size: "5 x 1 kg",
    icon: "🌾",
    price: "1234.50",
    mrp: "1500.00",
    gst_rate: "5.00",
    moq: 10,
    qty_step: 5,
    stock_qty: 40,
    stock_status: "in_stock",
    is_active: true,
    thumb_url: null,
    updated_at: "2026-12-09T11:00:00Z",
    description: "Stone ground.",
    hsn_code: "1101",
    images: [],
    ...overrides,
  };
}

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The red form-level callout (the toast regions are alerts too, so they are not used here). */
const formCallout = () => document.querySelector<HTMLElement>(".callout-danger");

const ONE_PAGE = { items: [], page: 1, page_size: 25, total: 0 };

async function fillCreate(user: ReturnType<typeof userEvent.setup>, overrides: Record<string, string> = {}) {
  const v = {
    name: "Whole wheat atta 5 kg",
    sku: "atta-5",
    category: "Flour",
    description: "Stone ground.",
    unit: "pack",
    pack: "5 x 1 kg",
    hsn: "1101",
    gst: "5",
    moq: "10",
    step: "5",
    price: "₹1,234.50",
    mrp: "1,500",
    icon: "🌾",
    stock: "40",
    ...overrides,
  };
  await user.type(screen.getByLabelText(/^Name/), v.name);
  await user.type(screen.getByLabelText(/^SKU/), v.sku);
  await waitFor(() => expect(screen.getByRole("option", { name: "Flour" })).toBeInTheDocument());
  await user.selectOptions(screen.getByLabelText(/^Category/), v.category);
  if (v.description) await user.type(screen.getByLabelText(/^Description/), v.description);
  await user.type(screen.getByLabelText(/^Unit/), v.unit);
  if (v.pack) await user.type(screen.getByLabelText(/^Pack size/), v.pack);
  if (v.hsn) await user.type(screen.getByLabelText(/^HSN code/), v.hsn);
  await user.type(screen.getByLabelText(/^GST rate/), v.gst);
  const moq = screen.getByLabelText(/^Minimum order quantity/);
  await user.clear(moq);
  await user.type(moq, v.moq);
  const step = screen.getByLabelText(/^Order in multiples of/);
  await user.clear(step);
  await user.type(step, v.step);
  await user.type(screen.getByLabelText(/^Price ex-GST/), v.price);
  if (v.mrp) await user.type(screen.getByLabelText(/^MRP/), v.mrp);
  if (v.icon) await user.type(screen.getByLabelText(/^Icon/), v.icon);
  const stock = screen.getByLabelText(/^Opening stock/);
  await user.clear(stock);
  await user.type(stock, v.stock);
}

describe("Add product", () => {
  let posted: MockRequest[];

  function serve(create: (request: MockRequest) => Response | unknown) {
    posted = [];
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/categories": categories,
      "GET /admin/products": ONE_PAGE,
      "GET /admin/products/p9": detail(),
      "POST /admin/products": (request: MockRequest) => {
        posted.push(request);
        return create(request);
      },
    });
  }
  const created = () => jsonResponse(201, detail());

  it("shows the fields from the design with their hints", async () => {
    serve(created);
    renderRoutes("/products/new");

    expect(await screen.findByRole("heading", { level: 1, name: "Add product" })).toBeInTheDocument();
    expect(screen.getByText("* Required")).toBeInTheDocument();
    for (const hint of [
      "Your own product code. CSV imports match products by this code.",
      "How it is sold.",
      "For example: 24 x 1 kg",
      "Keep any leading zero.",
      "In percent, for example 5 or 18.",
      "The smallest quantity a retailer can order.",
      "Quantity goes up in steps of this. Use 1 for any quantity.",
      "Price per unit before GST.",
      "The printed maximum retail price. Optional.",
      "Shown instead of a photo until you add one.",
      "Hidden products cannot be found or ordered, but stay in old orders.",
      "How many you have right now. Later changes use Adjust stock so there is a record.",
    ]) {
      expect(screen.getByText(hint)).toBeInTheDocument();
    }
    expect(screen.getByLabelText(/^Opening stock/)).toHaveValue("0");
    expect(screen.getByLabelText(/^Minimum order quantity/)).toHaveValue("1");
    const units = document.querySelectorAll("datalist option");
    expect(Array.from(units).map((o) => o.getAttribute("value"))).toEqual([
      "kg", "g", "litre", "ml", "pcs", "pack", "box", "carton", "dozen",
    ]);
    expect(screen.getByRole("button", { name: "Add product" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to products" })).toHaveAttribute("href", "/products");
  });

  it("puts a sub-category under its parent and does not let a parent with sub-categories be chosen", async () => {
    serve(created);
    renderRoutes("/products/new");
    const select = await screen.findByLabelText(/^Category/);
    await waitFor(() => expect(select.querySelectorAll("optgroup")).toHaveLength(1));
    const group = select.querySelector("optgroup") as HTMLOptGroupElement;
    expect(group.label).toBe("Grains");
    expect(Array.from(group.querySelectorAll("option")).map((o) => o.textContent)).toEqual(["Flour"]);
    // Snacks has no sub-categories, so it is a plain choice.
    expect(within(select).getByRole("option", { name: "Snacks" })).toBeInTheDocument();
    expect(within(select).queryByRole("option", { name: "Grains" })).not.toBeInTheDocument();
  });

  it("sends money and GST as strings, the SKU upper-cased, and goes to the new product", async () => {
    serve(created);
    const user = userEvent.setup();
    const { router } = renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    await fillCreate(user);
    await user.click(screen.getByRole("button", { name: "Add product" }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].body).toEqual({
      sku: "ATTA-5",
      name: "Whole wheat atta 5 kg",
      category_id: FLOUR,
      description: "Stone ground.",
      unit: "pack",
      pack_size: "5 x 1 kg",
      hsn_code: "1101",
      icon: "🌾",
      moq: 10,
      qty_step: 5,
      price: "1234.50",
      mrp: "1500.00",
      gst_rate: "5.00",
      is_active: true,
      stock_qty: 40,
    });
    const body = posted[0].body as Record<string, unknown>;
    expect(typeof body.price).toBe("string");
    expect(typeof body.gst_rate).toBe("string");
    await waitFor(() => expect(router.state.location.pathname).toBe("/products/p9"));
    expect(await screen.findByText("Product added. You can now add photos.")).toBeInTheDocument();
  });

  it("sends blank optional fields as null", async () => {
    serve(created);
    const user = userEvent.setup();
    renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    await fillCreate(user, { description: "", pack: "", hsn: "", mrp: "", icon: "" });
    await user.click(screen.getByRole("button", { name: "Add product" }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].body).toMatchObject({
      description: null,
      pack_size: null,
      hsn_code: null,
      mrp: null,
      icon: null,
    });
  });

  it("shows the Photos card disabled and no Stock or History cards before the first save", async () => {
    serve(created);
    renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    const photos = screen.getByRole("heading", { name: "Photos" }).closest("section");
    expect(photos).toHaveAttribute("aria-disabled", "true");
    expect(within(photos as HTMLElement).getByText("Save the product first, then add photos.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Stock" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Stock history" })).not.toBeInTheDocument();
  });

  it("checks every field before anything is sent", async () => {
    serve(created);
    const user = userEvent.setup();
    renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    await user.click(screen.getByRole("button", { name: "Add product" }));
    expect(await screen.findByText("Enter name.")).toBeInTheDocument();
    expect(screen.getByText("Enter SKU.")).toBeInTheDocument();
    expect(screen.getByText("Choose category.")).toBeInTheDocument();
    expect(screen.getByText("Enter unit.")).toBeInTheDocument();
    expect(screen.getByText("Enter GST rate.")).toBeInTheDocument();
    expect(screen.getByText("Enter price.")).toBeInTheDocument();
    expect(posted).toHaveLength(0);
    expect(screen.getByLabelText(/^Name/)).toHaveFocus();
  });

  it("explains a price with three decimals, GST above 40, a minimum order of 0 and a bad HSN code", async () => {
    serve(created);
    const user = userEvent.setup();
    renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    await user.type(screen.getByLabelText(/^Price ex-GST/), "12.345");
    await user.type(screen.getByLabelText(/^GST rate/), "41");
    const moq = screen.getByLabelText(/^Minimum order quantity/);
    await user.clear(moq);
    await user.type(moq, "0");
    await user.type(screen.getByLabelText(/^HSN code/), "12");
    await user.type(screen.getByLabelText(/^MRP/), "abc");
    await user.click(screen.getByRole("button", { name: "Add product" }));

    expect(await screen.findAllByText("Enter an amount like 1234.50.")).toHaveLength(2); // price and MRP
    expect(screen.getByText("Enter a percent from 0 to 40.")).toBeInTheDocument();
    expect(screen.getByText("Enter a whole number of 1 or more.")).toBeInTheDocument();
    expect(screen.getByText("Enter 4, 6 or 8 digits.")).toBeInTheDocument();
    expect(posted).toHaveLength(0);
  });

  it("accepts a rupee sign and commas in the price", async () => {
    serve(created);
    const user = userEvent.setup();
    renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    await fillCreate(user, { price: "₹12,34,567.5", mrp: "" });
    await user.click(screen.getByRole("button", { name: "Add product" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].body).toMatchObject({ price: "1234567.50", mrp: null });
  });

  it("shows a counter for the description from 1,800 characters", async () => {
    serve(created);
    const user = userEvent.setup();
    renderRoutes("/products/new");
    const description = await screen.findByLabelText(/^Description/);
    expect(description).toHaveAttribute("maxlength", "2000");
    expect(screen.queryByText(/ \/ 2,000/)).not.toBeInTheDocument();

    await user.click(description);
    await user.paste("x".repeat(1800));
    expect(await screen.findByText("1,800 / 2,000")).toBeInTheDocument();
  });

  it("puts a taken SKU under the SKU field", async () => {
    serve(() => jsonResponse(409, { detail: "SKU in use", code: "sku_taken" }));
    const user = userEvent.setup();
    renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    await fillCreate(user);
    await user.click(screen.getByRole("button", { name: "Add product" }));

    const error = await screen.findByText("Another product already uses this SKU.");
    expect(screen.getByLabelText(/^SKU/)).toHaveAttribute("aria-describedby", expect.stringContaining(error.id));
    expect(screen.getByLabelText(/^SKU/)).toHaveFocus();
    expect(formCallout()).toBeNull();
  });

  it("puts a 422 on the field named in loc", async () => {
    serve(() =>
      jsonResponse(422, {
        detail: [{ loc: ["body", "price"], msg: "Input should be less than or equal to 99999999.99", type: "less_than_equal" }],
      }),
    );
    const user = userEvent.setup();
    renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    await fillCreate(user);
    await user.click(screen.getByRole("button", { name: "Add product" }));

    const error = await screen.findByText("Input should be less than or equal to 99999999.99");
    expect(screen.getByLabelText(/^Price ex-GST/)).toHaveAttribute("aria-describedby", expect.stringContaining(error.id));
    expect(formCallout()).toBeNull();
  });

  it("puts category_not_leaf under Category", async () => {
    serve(() => jsonResponse(422, { detail: "Category has sub-categories", code: "category_not_leaf" }));
    const user = userEvent.setup();
    renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    await fillCreate(user);
    await user.click(screen.getByRole("button", { name: "Add product" }));

    const error = await screen.findByText(/^Choose a sub-category\./);
    expect(screen.getByLabelText(/^Category/)).toHaveAttribute("aria-describedby", expect.stringContaining(error.id));
  });

  it("shows an unknown server failure in a red callout at the top and keeps the edits", async () => {
    serve(() => jsonResponse(500, { detail: "boom", code: "server_error" }));
    const user = userEvent.setup();
    const { router } = renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    await fillCreate(user);
    await user.click(screen.getByRole("button", { name: "Add product" }));

    await waitFor(() => expect(formCallout()).not.toBeNull());
    const alert = formCallout() as HTMLElement;
    expect(alert).toHaveTextContent("Something went wrong on our side. Nothing was changed. Try again in a moment.");
    expect(alert).toHaveAttribute("role", "alert");
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Whole wheat atta 5 kg");
    expect(router.state.location.pathname).toBe("/products/new");
  });

  it("goes back to the list straight away when nothing was edited", async () => {
    serve(created);
    const user = userEvent.setup();
    const { router } = renderRoutes("/products/new");
    await screen.findByLabelText(/^Name/);

    await user.click(screen.getByRole("link", { name: "Back to products" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/products"));
  });

  it("asks Leave without saving? when going back with edits, and keeps the page on Keep editing", async () => {
    serve(created);
    const user = userEvent.setup();
    const { router } = renderRoutes("/products/new");
    await user.type(await screen.findByLabelText(/^Name/), "Atta");

    await user.click(screen.getByRole("link", { name: "Back to products" }));
    const dialog = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await user.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(router.state.location.pathname).toBe("/products/new");
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Atta");

    await user.click(screen.getByRole("link", { name: "Back to products" }));
    const again = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await user.click(within(again).getByRole("button", { name: "Leave without saving" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/products"));
  });

  it("has a Show to retailers switch that is on by default and says On or Off", async () => {
    serve(created);
    const user = userEvent.setup();
    renderRoutes("/products/new");

    const toggle = await screen.findByRole("switch", { name: "Show to retailers" });
    expect(toggle).toBeChecked();
    expect(screen.getByText("On")).toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(screen.getByText("Off")).toBeInTheDocument();
  });
});

describe("Edit product", () => {
  let patched: MockRequest[];

  function serve(
    options: {
      patch?: (request: MockRequest) => Response | unknown;
      get?: () => unknown;
      adjust?: (request: MockRequest) => Response | unknown;
    } = {},
  ) {
    patched = [];
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/categories": categories,
      "GET /admin/products": ONE_PAGE,
      "GET /admin/products/p9/stock-movements": { items: [], page: 1, page_size: 10, total: 0 },
      "POST /admin/products/p9/stock-adjustments": options.adjust ?? (() => jsonResponse(500, { detail: "x" })),
      "GET /admin/products/p9": options.get ?? (() => detail()),
      "PATCH /admin/products/p9": (request: MockRequest) => {
        patched.push(request);
        return options.patch ? options.patch(request) : detail({ name: "Renamed", updated_at: "2026-12-09T12:00:00Z" });
      },
    });
  }

  it("loads the product into the form", async () => {
    serve();
    renderRoutes("/products/p9");

    expect(await screen.findByRole("heading", { level: 1, name: "Whole wheat atta 5 kg" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Whole wheat atta 5 kg");
    expect(screen.getByLabelText(/^SKU/)).toHaveValue("ATTA-5");
    await waitFor(() => expect(screen.getByLabelText(/^Category/)).toHaveValue(FLOUR));
    expect(screen.getByLabelText(/^Price ex-GST/)).toHaveValue("1234.50");
    expect(screen.getByLabelText(/^GST rate/)).toHaveValue(5);
    expect(screen.getByLabelText(/^Minimum order quantity/)).toHaveValue("10");
    expect(screen.getByRole("switch", { name: "Show to retailers" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Save product" })).toBeInTheDocument();
    // Stock is not edited here, and photos, stock and history arrive in Plan 02-13.
    expect(screen.queryByLabelText(/^Opening stock/)).not.toBeInTheDocument();
    expect(document.title).toContain("Whole wheat atta 5 kg");
  });

  it("sends expected_updated_at and never stock_qty, then says Product saved.", async () => {
    serve();
    const user = userEvent.setup();
    renderRoutes("/products/p9");
    const name = await screen.findByLabelText(/^Name/);

    await user.clear(name);
    await user.type(name, "Renamed");
    await user.click(screen.getByRole("button", { name: "Save product" }));

    await waitFor(() => expect(patched).toHaveLength(1));
    const body = patched[0].body as Record<string, unknown>;
    expect(body.expected_updated_at).toBe("2026-12-09T11:00:00Z");
    expect(body).not.toHaveProperty("stock_qty");
    expect(body).toMatchObject({ name: "Renamed", price: "1234.50", gst_rate: "5.00", moq: 10, qty_step: 5 });
    expect(await screen.findByText("Product saved.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Renamed" })).toBeInTheDocument();
  });

  it("uses the new version for the next save", async () => {
    serve();
    const user = userEvent.setup();
    renderRoutes("/products/p9");
    const name = await screen.findByLabelText(/^Name/);

    await user.clear(name);
    await user.type(name, "Renamed");
    await user.click(screen.getByRole("button", { name: "Save product" }));
    await screen.findByText("Product saved.");

    await user.type(screen.getByLabelText(/^Name/), " again");
    await user.click(screen.getByRole("button", { name: "Save product" }));
    await waitFor(() => expect(patched).toHaveLength(2));
    expect((patched[1].body as Record<string, unknown>).expected_updated_at).toBe("2026-12-09T12:00:00Z");
  });

  it("hides the product by turning the switch off and saving, with no extra confirmation", async () => {
    serve({ patch: () => detail({ is_active: false, updated_at: "2026-12-09T12:00:00Z" }) });
    const user = userEvent.setup();
    renderRoutes("/products/p9");
    const toggle = await screen.findByRole("switch", { name: "Show to retailers" });

    await user.click(toggle);
    expect(screen.getByText("Off")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save product" }));

    await waitFor(() => expect(patched).toHaveLength(1));
    expect(patched[0].body).toMatchObject({ is_active: false });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByText("Product saved.")).toBeInTheDocument();
  });

  /** Add 5 through the Adjust stock dialog on the Stock card and wait for it to close. */
  async function addStock(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Adjust stock" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Adjust stock" }));
    await user.type(dialog.getByLabelText(/^Number to add/), "5");
    await user.selectOptions(dialog.getByLabelText(/^Reason/), "New delivery received");
    await user.click(dialog.getByRole("button", { name: "Save stock change" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Adjust stock" })).not.toBeInTheDocument());
  }

  function adjusted(previous: string, next: string) {
    return {
      stock_qty: 45,
      stock_status: "in_stock",
      movement: {
        id: "m1",
        created_at: next,
        change: 5,
        stock_after: 45,
        reason: "new_delivery",
        note: null,
        actor_username: "owner",
      },
      previous_updated_at: previous,
      updated_at: next,
    };
  }

  it("moves its version on after its own stock change and keeps the typed edits", async () => {
    let reads = 0;
    serve({
      get: () => {
        reads += 1;
        return detail();
      },
      adjust: () => adjusted("2026-12-09T11:00:00Z", "2026-12-09T11:05:00Z"),
    });
    const user = userEvent.setup();
    renderRoutes("/products/p9");
    const name = await screen.findByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, "My edit");

    await addStock(user);
    const card = screen.getByRole("region", { name: "Stock" });
    await waitFor(() => expect(within(card).getByText("45")).toBeInTheDocument());
    expect(screen.getByLabelText(/^Name/)).toHaveValue("My edit");
    expect(formCallout()).toBeNull();
    expect(reads).toBe(1); // the product is not fetched again under the edits

    await user.click(screen.getByRole("button", { name: "Save product" }));
    await waitFor(() => expect(patched).toHaveLength(1));
    expect(patched[0].body).toMatchObject({ name: "My edit", expected_updated_at: "2026-12-09T11:05:00Z" });
  });

  it("blocks saving after a stock change when someone else saved the product in between", async () => {
    serve({
      // Another admin saved at 11:30, after this page loaded the 11:00 version.
      adjust: () => adjusted("2026-12-09T11:30:00Z", "2026-12-09T11:35:00Z"),
    });
    const user = userEvent.setup();
    renderRoutes("/products/p9");
    const name = await screen.findByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, "My edit");

    await addStock(user);
    await waitFor(() => expect(formCallout()).not.toBeNull());
    expect(formCallout()).toHaveTextContent("This product was changed by someone else. Reload to see their changes.");
    expect(screen.getByRole("button", { name: "Save product" })).toBeDisabled();
    expect(screen.getByLabelText(/^Name/)).toHaveValue("My edit");
    expect(patched).toHaveLength(0);
  });

  it("blocks saving after a 409 changed_elsewhere until the product is reloaded", async () => {
    let version = 1;
    serve({
      get: () =>
        version === 1
          ? detail()
          : detail({ name: "Edited by Meena", updated_at: "2026-12-09T12:30:00Z" }),
      patch: () => jsonResponse(409, { detail: "Changed", code: "changed_elsewhere" }),
    });
    const user = userEvent.setup();
    renderRoutes("/products/p9");
    const name = await screen.findByLabelText(/^Name/);

    await user.clear(name);
    await user.type(name, "My edit");
    await user.click(screen.getByRole("button", { name: "Save product" }));

    await waitFor(() => expect(formCallout()).not.toBeNull());
    expect(formCallout()).toHaveTextContent("This product was changed by someone else. Reload to see their changes.");
    expect(screen.getByRole("button", { name: "Save product" })).toBeDisabled();

    version = 2;
    await user.click(screen.getByRole("button", { name: "Reload product" }));
    await waitFor(() => expect(screen.getByLabelText(/^Name/)).toHaveValue("Edited by Meena"));
    expect(formCallout()).toBeNull();
    expect(screen.getByRole("button", { name: "Save product" })).toBeEnabled();
  });

  it("puts a taken SKU on the SKU field when editing", async () => {
    serve({ patch: () => jsonResponse(409, { detail: "SKU in use", code: "sku_taken" }) });
    const user = userEvent.setup();
    renderRoutes("/products/p9");
    const sku = await screen.findByLabelText(/^SKU/);

    await user.clear(sku);
    await user.type(sku, "rice-1");
    await user.click(screen.getByRole("button", { name: "Save product" }));
    expect(await screen.findByText("Another product already uses this SKU.")).toBeInTheDocument();
    expect(patched[0].body).toMatchObject({ sku: "RICE-1" });
  });

  it("says the product no longer exists on a 404", async () => {
    serve({ get: () => jsonResponse(404, { detail: "Not found", code: "not_found" }) });
    renderRoutes("/products/p9");

    expect(await screen.findByText("That product no longer exists.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to products" })).toHaveAttribute("href", "/products");
  });

  it("shows a retry when the product cannot be loaded", async () => {
    serve({ get: () => jsonResponse(500, { detail: "boom", code: "server_error" }) });
    renderRoutes("/products/p9");

    expect(await screen.findByText("We could not load this product.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try loading again" })).toBeInTheDocument();
  });
});
