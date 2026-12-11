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
import type { Page } from "../members/api";
import type { ProductAdminOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const IMAGE_ID = "11111111-2222-3333-4444-555555555555";
const FLOUR_CATEGORY = "aaaaaaaa-0000-4000-8000-000000000001";
const GRAINS_CATEGORY = "aaaaaaaa-0000-4000-8000-000000000002";
const SNACKS_CATEGORY = "aaaaaaaa-0000-4000-8000-000000000003";

function product(overrides: Partial<ProductAdminOut> = {}): ProductAdminOut {
  return {
    id: "p1",
    sku: "ATTA-5",
    name: "Whole wheat atta 5 kg",
    category_id: FLOUR_CATEGORY,
    category_name: "Flour",
    parent_category_name: "Grains",
    unit: "pack",
    pack_size: null,
    icon: null,
    price: "1234.50",
    mrp: null,
    gst_rate: "18.00",
    moq: 10,
    qty_step: 1,
    stock_qty: 120000,
    stock_status: "in_stock",
    is_active: true,
    thumb_url: null,
    updated_at: "2026-12-09T11:00:00Z",
    ...overrides,
  };
}

function page(items: ProductAdminOut[], total = items.length, pageNumber = 1): Page<ProductAdminOut> {
  return { items, page: pageNumber, page_size: 25, total };
}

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
  category({ id: GRAINS_CATEGORY, name: "Grains", slug: "grains", has_children: true }),
  category({ id: FLOUR_CATEGORY, parent_id: GRAINS_CATEGORY, name: "Flour", slug: "flour" }),
  category({ id: SNACKS_CATEGORY, name: "Snacks", slug: "snacks", sort_order: 1 }),
];

const atta = product();
const lowRice = product({
  id: "p2",
  sku: "RICE-1",
  name: "Basmati rice 1 kg",
  price: "95.00",
  gst_rate: "5.50",
  stock_qty: 4,
  stock_status: "low_stock",
  icon: "🍚",
  parent_category_name: null,
  category_name: "Snacks",
});
const gone = product({
  id: "p3",
  sku: "OIL-1",
  name: "Sunflower oil",
  price: "150.00",
  gst_rate: "5.00",
  stock_qty: 0,
  stock_status: "out_of_stock",
  is_active: false,
});

let requests: MockRequest[];
let thresholdCalls: number;

function serve(handler: (request: MockRequest) => unknown, threshold = 10) {
  requests = [];
  thresholdCalls = 0;
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/categories": categories,
    "GET /admin/settings": () => {
      thresholdCalls += 1;
      return { low_stock_threshold: threshold, payment_timeout_minutes: 10, invoice_prefix: "INV" };
    },
    "GET /admin/products": (request: MockRequest) => {
      requests.push(request);
      return handler(request);
    },
  });
}

const lastQuery = () => new URL(requests[requests.length - 1].url).searchParams;
const plain = (text: string | null) => (text ?? "").replace(/[  ]/g, " ");

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Products list", () => {
  it("lists products with price, GST, stock quantity and the three stock badges", async () => {
    serve(() => page([atta, lowRice, gone]));
    renderRoutes("/products");

    await screen.findByRole("link", { name: "Whole wheat atta 5 kg" });
    const table = screen.getByRole("table", { name: "Products" });

    const attaRow = within(table).getByRole("row", { name: /Whole wheat atta/ });
    expect(plain(attaRow.textContent)).toContain("₹1,234.50");
    expect(attaRow).toHaveTextContent("18%");
    expect(attaRow).toHaveTextContent("1,20,000");
    expect(attaRow).toHaveTextContent("In stock");
    expect(attaRow).toHaveTextContent("Grains › Flour");
    expect(attaRow).toHaveTextContent("Active");
    expect(within(attaRow).getByRole("link", { name: "Whole wheat atta 5 kg" })).toHaveAttribute(
      "href",
      "/products/p1",
    );

    const riceRow = within(table).getByRole("row", { name: /Basmati rice/ });
    expect(riceRow).toHaveTextContent("5.5%");
    expect(plain(riceRow.textContent)).toContain("₹95.00");
    expect(riceRow).toHaveTextContent("Low stock");
    expect(riceRow).toHaveTextContent("🍚"); // the emoji placeholder, no photo
    expect(riceRow).toHaveTextContent("Snacks");

    const goneRow = within(table).getByRole("row", { name: /Sunflower oil/ });
    expect(goneRow).toHaveTextContent("Out of stock");
    expect(goneRow).toHaveTextContent("Hidden");

    expect(screen.getByRole("heading", { level: 1, name: "Products" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add product" })).toHaveAttribute("href", "/products/new");
  });

  it("fetches the 48px photo by the image id in thumb_url, with the Bearer token", async () => {
    const createObjectURL = vi.fn(() => "blob:thumb");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    let mediaAuth: string | null = null;
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/categories": categories,
      "GET /admin/products": page([product({ thumb_url: `/media/${IMAGE_ID}/thumb` })]),
      [`GET /media/${IMAGE_ID}/thumb`]: (request: MockRequest) => {
        mediaAuth = request.headers.get("Authorization");
        return new Response(new Blob(["webp"], { type: "image/webp" }), { status: 200 });
      },
    });
    const { container } = renderRoutes("/products");

    await waitFor(() => expect(container.querySelector("table img.auth-image")).toHaveAttribute("src", "blob:thumb"));
    expect(mediaAuth).toBe("Bearer tok");
    expect(container.querySelector("table img.auth-image")).toHaveStyle({ width: "48px", height: "48px" });
  });

  it("is no longer the landing page: '/' is the Dashboard and stays there (Plan 04-13)", async () => {
    serve(() => page([atta]));
    const { router } = renderRoutes("/");

    expect(await screen.findByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
    expect(screen.queryByRole("link", { name: "Whole wheat atta 5 kg" })).not.toBeInTheDocument();
  });

  it("asks for 25 per page, name A to Z first", async () => {
    serve(() => page([atta]));
    renderRoutes("/products");

    await screen.findByRole("link", { name: "Whole wheat atta 5 kg" });
    expect(lastQuery().get("page_size")).toBe("25");
    expect(lastQuery().get("sort")).toBe("name");
    expect(lastQuery().get("page")).toBe("1");
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
  });

  it("shows five skeleton rows while the first load runs", async () => {
    serve(() => new Promise(() => {}));
    renderRoutes("/products");

    const table = await screen.findByRole("table", { name: "Products" });
    expect(table).toHaveAttribute("aria-busy", "true");
    expect(table.querySelectorAll(".skeleton-row")).toHaveLength(5);
  });

  it("keeps the old rows while the next page loads", async () => {
    let release: (() => void) | undefined;
    serve((request) => {
      if (new URL(request.url).searchParams.get("page") === "2") {
        return new Promise((resolve) => {
          release = () => resolve(page([gone], 26, 2));
        });
      }
      return page([atta], 26, 1);
    });
    const { router } = renderRoutes("/products");
    const user = userEvent.setup();

    expect(await screen.findByText("Showing 1–25 of 26 products")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));

    expect(router.state.location.search).toBe("?page=2");
    expect(await screen.findByRole("table", { name: "Products" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("link", { name: "Whole wheat atta 5 kg" })).toBeInTheDocument();
    release?.();
    expect(await screen.findByRole("link", { name: "Sunflower oil" })).toBeInTheDocument();
    expect(lastQuery().get("page")).toBe("2");
  });

  it("puts the SKU under the name for narrow screens and keeps the table in a keyboard region", async () => {
    serve(() => page([atta]));
    renderRoutes("/products");

    await screen.findByRole("link", { name: "Whole wheat atta 5 kg" });
    const region = screen.getByRole("region", { name: "Products table" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region.querySelector(".cell-sku-line")).toHaveTextContent("ATTA-5");
    expect(screen.getByRole("columnheader", { name: /SKU/ })).toHaveClass("hide-below-768");
    expect(screen.getByRole("columnheader", { name: "GST" })).toHaveClass("hide-below-768");
    expect(screen.getByRole("columnheader", { name: "Category" })).toHaveClass("hide-below-1024");
    expect(screen.getByRole("columnheader", { name: "Visibility" })).toHaveClass("hide-below-1024");
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveClass("col-sticky");
  });

  it("truncates a long name with the full text in a title", async () => {
    const longName = "N".repeat(150);
    serve(() => page([product({ name: longName })]));
    renderRoutes("/products");

    expect(await screen.findByRole("link", { name: longName })).toHaveAttribute("title", longName);
  });
});

describe("Products list filters", () => {
  it("has the search hint and the Category, Status and Stock choices", async () => {
    serve(() => page([atta]));
    renderRoutes("/products");
    await screen.findByRole("link", { name: "Whole wheat atta 5 kg" });

    expect(screen.getByPlaceholderText("Search by name or SKU")).toBeInTheDocument();
    const status = screen.getByRole("combobox", { name: "Status" });
    expect(within(status).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "All",
      "Active",
      "Hidden",
    ]);
    const stock = screen.getByRole("combobox", { name: "Stock" });
    expect(within(stock).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "All",
      "Low stock",
      "Out of stock",
    ]);
  });

  it("groups sub-categories under their parent with an optgroup", async () => {
    serve(() => page([atta]));
    renderRoutes("/products");
    await screen.findByRole("link", { name: "Whole wheat atta 5 kg" });

    const select = await screen.findByRole("combobox", { name: "Category" });
    await waitFor(() => expect(select.querySelectorAll("optgroup")).toHaveLength(1));
    const group = select.querySelector("optgroup") as HTMLOptGroupElement;
    expect(group.label).toBe("Grains");
    expect(Array.from(group.querySelectorAll("option")).map((o) => o.textContent)).toEqual([
      "All of Grains",
      "Flour",
    ]);
    // A top-level category without sub-categories is a plain choice.
    expect(within(select).getByRole("option", { name: "Snacks" }).parentElement).toBe(select);
    expect(within(select).getByRole("option", { name: "All categories" })).toBeInTheDocument();
  });

  it("sends the search, category, status and stock to the server and keeps them in the address", async () => {
    serve(() => page([atta], 60, 2));
    const { router } = renderRoutes("/products?page=2");
    const user = userEvent.setup();
    await screen.findByRole("link", { name: "Whole wheat atta 5 kg" });
    const before = requests.length;

    await user.type(screen.getByRole("searchbox", { name: "Search" }), "atta");
    expect(requests).toHaveLength(before); // nothing is sent while typing
    await waitFor(() => expect(lastQuery().get("q")).toBe("atta"));
    expect(lastQuery().get("page")).toBe("1");

    const category = screen.getByRole("combobox", { name: "Category" });
    await waitFor(() => expect(within(category).getByRole("option", { name: "Flour" })).toBeInTheDocument());
    await user.selectOptions(category, "Flour");
    await waitFor(() => expect(lastQuery().get("category_id")).toBe(FLOUR_CATEGORY));

    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "Hidden");
    await waitFor(() => expect(lastQuery().get("is_active")).toBe("false"));

    await user.selectOptions(screen.getByRole("combobox", { name: "Stock" }), "Out of stock");
    await waitFor(() => expect(lastQuery().get("stock")).toBe("out"));
    expect(lastQuery().get("q")).toBe("atta");
    expect(lastQuery().get("category_id")).toBe(FLOUR_CATEGORY);

    const search = new URLSearchParams(router.state.location.search);
    expect(search.get("q")).toBe("atta");
    expect(search.get("category")).toBe(FLOUR_CATEGORY);
    expect(search.get("status")).toBe("hidden");
    expect(search.get("stock")).toBe("out");
    expect(search.get("page")).toBeNull();
  });

  it("reads the filters from the address and ignores values it does not know", async () => {
    serve(() => page([atta]));
    renderRoutes(`/products?q=rice&category=${GRAINS_CATEGORY}&status=active&stock=low&sort=price&page=3`);
    await screen.findByRole("link", { name: "Whole wheat atta 5 kg" });

    expect(lastQuery().get("q")).toBe("rice");
    expect(lastQuery().get("category_id")).toBe(GRAINS_CATEGORY);
    expect(lastQuery().get("is_active")).toBe("true");
    expect(lastQuery().get("stock")).toBe("low");
    expect(lastQuery().get("sort")).toBe("price");
    expect(lastQuery().get("page")).toBe("3");
    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("rice");
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveValue("active");

    requests.length = 0;
    renderRoutes("/products?category=not-a-uuid&stock=lots&status=maybe&sort=cost&page=-1");
    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    expect(lastQuery().get("category_id")).toBeNull();
    expect(lastQuery().get("stock")).toBeNull();
    expect(lastQuery().get("is_active")).toBeNull();
    expect(lastQuery().get("sort")).toBe("name");
    expect(lastQuery().get("page")).toBe("1");
  });

  it("sorts by name, SKU, price, stock and last updated, and keeps the sort in the address", async () => {
    serve(() => page([atta]));
    const { router } = renderRoutes("/products");
    const user = userEvent.setup();
    await screen.findByRole("link", { name: "Whole wheat atta 5 kg" });
    const header = (name: RegExp | string) => screen.getByRole("columnheader", { name });

    await user.click(within(header(/^SKU/)).getByRole("button"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("sku"));
    expect(router.state.location.search).toBe("?sort=sku");

    await user.click(within(header(/^Price ex-GST/)).getByRole("button"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("price"));
    await user.click(within(header(/^Price ex-GST/)).getByRole("button"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("-price"));

    await user.click(within(header(/^Stock/)).getByRole("button"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("stock_qty"));

    await user.click(within(header(/^Updated/)).getByRole("button"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("updated_at"));

    await user.click(within(header(/^Name/)).getByRole("button"));
    await waitFor(() => expect(lastQuery().get("sort")).toBe("name"));
    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("explains Low stock with the saved threshold", async () => {
    serve(() => page([lowRice]), 10);
    renderRoutes("/products?stock=low");

    expect(
      await screen.findByText("Low stock means 10 or fewer. You can change this in Settings."),
    ).toBeInTheDocument();
  });

  it("explains Out of stock as fewer left than the minimum order quantity", async () => {
    serve(() => page([gone]));
    renderRoutes("/products?stock=out");

    expect(
      await screen.findByText(
        "Out of stock means fewer left than the minimum order quantity. For example, 5 in stock with a minimum order of 10.",
      ),
    ).toBeInTheDocument();
    expect(thresholdCalls).toBe(0);
  });

  it("shows no stock helper when the stock filter is off", async () => {
    serve(() => page([atta]));
    renderRoutes("/products");
    await screen.findByRole("link", { name: "Whole wheat atta 5 kg" });

    expect(screen.queryByText(/Low stock means/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Out of stock means/)).not.toBeInTheDocument();
  });
});

describe("Products list empty and error states", () => {
  it("says No products yet with Add product and Import from CSV when nothing exists", async () => {
    serve(() => page([]));
    renderRoutes("/products");

    expect(await screen.findByText("No products yet")).toBeInTheDocument();
    expect(
      screen.getByText("Add your first product, or bring many in at once from a CSV file."),
    ).toBeInTheDocument();
    const add = screen.getAllByRole("link", { name: "Add product" });
    expect(add).toHaveLength(2); // the header action and the empty state
    expect(add[1]).toHaveAttribute("href", "/products/new");
    expect(screen.getByRole("link", { name: "Import from CSV" })).toHaveAttribute("href", "/import-export");
    expect(screen.queryByRole("navigation", { name: "Pagination" })).not.toBeInTheDocument();
  });

  it("says No products match your search with Clear filters when the filters match nothing", async () => {
    serve(() => page([]));
    const { router } = renderRoutes("/products?q=zzz");
    const user = userEvent.setup();

    expect(await screen.findByText("No products match your search")).toBeInTheDocument();
    expect(screen.getByText("Try a different word, or clear the filters.")).toBeInTheDocument();
    expect(screen.queryByText("No products yet")).not.toBeInTheDocument();

    const clear = screen.getAllByRole("button", { name: "Clear filters" });
    await user.click(clear[clear.length - 1]);
    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("shows the error with Try loading again and recovers on retry", async () => {
    let fail = true;
    serve(() => (fail ? jsonResponse(500, { detail: "boom", code: "server_error" }) : page([atta])));
    renderRoutes("/products");
    const user = userEvent.setup();

    expect(await screen.findByText("We could not load products.")).toBeInTheDocument();
    expect(screen.getByText("Check your internet connection and try again.")).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try loading again" }));
    expect(await screen.findByRole("link", { name: "Whole wheat atta 5 kg" })).toBeInTheDocument();
  });
});
