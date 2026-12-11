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
