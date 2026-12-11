import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminSession, jsonResponse, mockApi, renderRoutes, resetSupabase, type MockRequest } from "../../test/utils";
import { bannerPage as page, featured, productRow as product } from "../../test/promotionFixtures";
import type { FeaturedAdminOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const RESULTS = [product("p1", "Premium Tea 250 g", "TEA-250"), product("p2", "Green Tea Box", "TEA-GRN")];

beforeEach(() => {
  resetSupabase(true);
});

describe("Promotions: set a product of the day (tracer)", () => {
  it("picks Premium Tea as product of the day with 10% OFF and sees it Live in the Featured tab", async () => {
    const rows: FeaturedAdminOut[] = [];
    const requests: MockRequest[] = [];
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/promotions/featured": () => page(rows),
      "GET /admin/products": { items: RESULTS, page: 1, page_size: 20, total: RESULTS.length },
      "POST /admin/promotions/featured": (request: MockRequest) => {
        requests.push(request);
        const body = request.body as { product_id: string; kind: FeaturedAdminOut["kind"]; discount_label: string };
        const created = featured({
          id: "f1",
          product_id: body.product_id,
          product_name: "Premium Tea 250 g",
          product_sku: "TEA-250",
          kind: body.kind,
          discount_label: body.discount_label,
        });
        rows.push(created);
        return jsonResponse(201, created);
      },
    });
    const user = userEvent.setup();
    renderRoutes("/promotions?tab=featured");

    await screen.findByRole("heading", { level: 1, name: "Promotions" });
    expect(screen.getByRole("link", { name: "Featured products", current: "page" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Nothing featured yet" })).toBeInTheDocument();
    expect(
      screen.getByText("Pick a product of the day or featured products to show on the home screen."),
    ).toBeInTheDocument();
    expect(screen.getByText("The label is only a tag. It does not change the price the retailer pays.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add banner" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add featured product" }));
    const dialog = await screen.findByRole("dialog", { name: "Add featured product" });

    await user.type(within(dialog).getByRole("combobox", { name: /^Product/ }), "tea");
    await user.click(await within(dialog).findByRole("option", { name: /Premium Tea 250 g/ }));
    await user.click(within(dialog).getByRole("radio", { name: /Product of the day/ }));
    await user.type(within(dialog).getByLabelText("Label"), "10% OFF");
    await user.click(within(dialog).getByRole("button", { name: "Save featured product" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].body).toEqual({
      product_id: "p1",
      kind: "product_of_day",
      discount_label: "10% OFF",
      starts_on: null,
      ends_on: null,
      sort_order: 0,
      is_active: true,
    });
    expect(await screen.findByText("Featured product saved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add featured product" })).not.toBeInTheDocument());

    const table = await screen.findByRole("region", { name: "Featured products table" });
    const row = (await within(table).findByText("Premium Tea 250 g")).closest("tr")!;
    expect(within(row).getByText("Product of the day")).toBeInTheDocument();
    expect(within(row).getByText("10% OFF")).toBeInTheDocument();
    expect(row.querySelector(".badge-success")).toHaveTextContent("Live");
  });
});

const ROWS = [
  featured({
    id: "f1",
    product_name: "Premium Tea 250 g",
    product_sku: "TEA-250",
    kind: "product_of_day",
    discount_label: "10% OFF",
    starts_on: "2026-12-09",
    ends_on: "2026-12-20",
  }),
  featured({ id: "f2", product_name: "Green Tea Box", product_sku: "TEA-GRN", kind: "featured" }),
  featured({
    id: "f3",
    product_name: "Old Salt 1 kg",
    product_sku: "SALT-1",
    product_active: false,
    status: "product_hidden",
  }),
  featured({ id: "f4", product_name: "Sugar 5 kg", product_sku: "SUG-5", is_active: false, status: "off" }),
];

async function openTab(extra: Record<string, Parameters<typeof mockApi>[0][string]> = {}) {
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/promotions/featured": page(ROWS),
    ...extra,
  });
  renderRoutes("/promotions?tab=featured");
  const table = await screen.findByRole("region", { name: "Featured products table" });
  // The table is there while it loads: wait for the rows.
  await within(table).findByText("Premium Tea 250 g");
  return table;
}

const rowOf = (table: HTMLElement, name: string) => within(table).getByText(name).closest("tr")!;

describe("Featured table", () => {
  it("shows the type, the label or None, the dates, the SKU and the status of every row", async () => {
    const table = await openTab();
    const tea = rowOf(table, "Premium Tea 250 g");
    expect(tea.querySelector(".badge-accent")).toHaveTextContent("Product of the day");
    expect(within(tea).getByText("9 Dec – 20 Dec 2026")).toBeInTheDocument();
    expect(within(tea).getByText("TEA-250")).toBeInTheDocument();

    const green = rowOf(table, "Green Tea Box");
    expect(green.querySelector(".badge-neutral")).toHaveTextContent("Featured");
    expect(within(green).getByText("None")).toBeInTheDocument();
    expect(within(green).getByText("Always")).toBeInTheDocument();
    expect(within(green).getByText("Live")).toBeInTheDocument();
  });

  it("shows a warning badge Product hidden when the product is inactive", async () => {
    const table = await openTab();
    const row = rowOf(table, "Old Salt 1 kg");
    const badge = row.querySelector(".badge-warning");
    expect(badge).toHaveTextContent("Product hidden");
    expect(badge?.querySelector("svg")).not.toBeNull();
  });

  it("keeps the label note under the table while rows are shown", async () => {
    await openTab();
    expect(screen.getByText("The label is only a tag. It does not change the price the retailer pays.")).toBeInTheDocument();
  });

  it("explains a failed load and loads again on Try loading again", async () => {
    const user = userEvent.setup();
    let attempt = 0;
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/promotions/featured": () => {
        attempt += 1;
        return attempt === 1 ? jsonResponse(500, { detail: "boom" }) : page(ROWS);
      },
    });
    renderRoutes("/promotions?tab=featured");
    expect(await screen.findByText(/We could not load featured products/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try loading again" }));
    expect(await screen.findByRole("region", { name: "Featured products table" })).toBeInTheDocument();
  });
});

describe("Featured table: the Show switch", () => {
  const switchOf = (name: string) => screen.getByRole("switch", { name: `Show ${name} on the home screen` });

  it("hides an entry, saves {is_active: false} and says so", async () => {
    const user = userEvent.setup();
    const writes: MockRequest[] = [];
    await openTab({
      "PATCH /admin/promotions/featured/f2": (request: MockRequest) => {
        writes.push(request);
        return { ...ROWS[1], is_active: false, status: "off" as const };
      },
    });
    expect(switchOf("Green Tea Box")).toBeChecked();
    await user.click(switchOf("Green Tea Box"));

    expect(await screen.findByText("Featured product hidden.")).toBeInTheDocument();
    expect(writes[0].body).toEqual({ is_active: false });
  });

  it("shows an entry again and says so", async () => {
    const user = userEvent.setup();
    await openTab({
      "PATCH /admin/promotions/featured/f4": { ...ROWS[3], is_active: true, status: "live" },
    });
    expect(switchOf("Sugar 5 kg")).not.toBeChecked();
    await user.click(switchOf("Sugar 5 kg"));
    expect(await screen.findByText("Featured product shown.")).toBeInTheDocument();
  });

  it("rolls the switch back and shows an error toast when the save fails", async () => {
    const user = userEvent.setup();
    await openTab({ "PATCH /admin/promotions/featured/f2": jsonResponse(500, { detail: "boom" }) });
    await user.click(switchOf("Green Tea Box"));

    expect(
      await screen.findByText("We could not change the featured product. Nothing was changed. Try again in a moment."),
    ).toBeInTheDocument();
    await waitFor(() => expect(switchOf("Green Tea Box")).toBeChecked());
  });

  it("names the other product when showing a second product of the day is refused", async () => {
    const user = userEvent.setup();
    await openTab({
      "PATCH /admin/promotions/featured/f4": jsonResponse(409, {
        detail: "x",
        code: "overlap",
        product_name: "Basmati Rice 1 kg",
      }),
    });
    await user.click(switchOf("Sugar 5 kg"));
    expect(
      await screen.findByText(
        "Another product of the day is already set for these dates (Basmati Rice 1 kg). Change the dates or switch that one off.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(switchOf("Sugar 5 kg")).not.toBeChecked());
  });
});
