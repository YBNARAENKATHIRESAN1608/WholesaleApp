import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminSession, jsonResponse, mockApi, renderRoutes, resetSupabase, type MockRequest } from "../../test/utils";
import { bannerPage as page, featured, productRow as product } from "../../test/promotionFixtures";
import type { FeaturedAdminOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const RESULTS = [product("p1", "Premium Tea 250 g", "TEA-250"), product("p2", "Green Tea Box", "TEA-GRN")];

const TEA = featured({
  id: "f1",
  product_id: "p1",
  product_name: "Premium Tea 250 g",
  product_sku: "TEA-250",
  kind: "featured",
  discount_label: "10% OFF",
  sort_order: 3,
  updated_at: "2026-12-09T10:00:00Z",
});

beforeEach(() => {
  resetSupabase(true);
});

/** The list is `rows`; every handler in `extra` replaces the default for its route. */
async function open(rows: FeaturedAdminOut[] = [], extra: Record<string, Parameters<typeof mockApi>[0][string]> = {}) {
  const writes: MockRequest[] = [];
  const record = (request: MockRequest) => {
    writes.push(request);
    return request;
  };
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/promotions/featured": () => page(rows),
    "GET /admin/products": { items: RESULTS, page: 1, page_size: 20, total: RESULTS.length },
    "POST /admin/promotions/featured": (request: MockRequest) => {
      record(request);
      return jsonResponse(201, TEA);
    },
    "PATCH /admin/promotions/featured/f1": (request: MockRequest) => {
      record(request);
      return { ...TEA, ...(request.body as object) };
    },
    "DELETE /admin/promotions/featured/f1": (request: MockRequest) => {
      record(request);
      return new Response(null, { status: 204 });
    },
    ...extra,
  });
  const user = userEvent.setup();
  const view = renderRoutes("/promotions?tab=featured");
  await screen.findByRole("heading", { level: 1, name: "Promotions" });
  return { user, ...view, writes };
}

type User = Awaited<ReturnType<typeof open>>["user"];

async function openAdd(user: User) {
  await user.click(await screen.findByRole("button", { name: "Add featured product" }));
  return screen.findByRole("dialog", { name: "Add featured product" });
}

async function pickTea(user: User, dialog: HTMLElement) {
  await user.type(within(dialog).getByRole("combobox", { name: /^Product/ }), "tea");
  await user.click(await within(dialog).findByRole("option", { name: /Premium Tea 250 g/ }));
}

describe("Featured dialog: add", () => {
  it("shows the fields in the specified order with their help text, and Order only for Featured", async () => {
    const { user } = await open();
    const dialog = await openAdd(user);

    expect(within(dialog).getByRole("combobox", { name: /^Product/ })).toBeInTheDocument();
    expect(within(dialog).getByText("Only active products can be shown.")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Shown in its own box near the top of the home screen. Only one is shown at a time."),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Shown in the Featured products list on the home screen.")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Shown as a tag, for example 10% OFF. It does not change the price."),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Leave blank to start now.")).toBeInTheDocument();
    expect(within(dialog).getByText("Leave blank to keep showing it.")).toBeInTheDocument();
    expect(within(dialog).getByRole("switch", { name: "Show on the home screen" })).toBeChecked();
    expect(within(dialog).queryByRole("button", { name: "Remove from featured" })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("radio", { name: /Product of the day/ }));
    expect(within(dialog).queryByLabelText("Order")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: /^Featured/ }));
    expect(within(dialog).getByLabelText("Order")).toHaveValue("0");
    expect(within(dialog).getByText("Smaller numbers come first.")).toBeInTheDocument();
  });

  it("asks for a product, and sends nothing, when none was chosen", async () => {
    const { user, writes } = await open();
    const dialog = await openAdd(user);
    await user.click(within(dialog).getByRole("button", { name: "Save featured product" }));

    expect(await within(dialog).findByText("Choose a product.")).toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: /^Product/ })).toHaveFocus();
    expect(writes).toHaveLength(0);
  });

  it("refuses a label over 20 characters and an end date before the start date, with no request", async () => {
    const { user, writes } = await open();
    const dialog = await openAdd(user);
    await pickTea(user, dialog);
    await user.type(within(dialog).getByLabelText("Label"), "x".repeat(21));
    await user.type(within(dialog).getByLabelText("Start date"), "2026-12-20");
    await user.type(within(dialog).getByLabelText("End date"), "2026-12-10");
    await user.click(within(dialog).getByRole("button", { name: "Save featured product" }));

    expect(await within(dialog).findByText("Use 20 characters or fewer.")).toBeInTheDocument();
    expect(within(dialog).getByText("The end date is before the start date.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Label")).toHaveAttribute("aria-invalid", "true");
    expect(writes).toHaveLength(0);
  });

  it("refuses an Order that is not a whole number from 0 to 999", async () => {
    const { user, writes } = await open();
    const dialog = await openAdd(user);
    await pickTea(user, dialog);
    const order = within(dialog).getByLabelText("Order");
    await user.clear(order);
    await user.type(order, "1000");
    await user.click(within(dialog).getByRole("button", { name: "Save featured product" }));

    expect(await within(dialog).findByText("Enter a whole number from 0 to 999.")).toBeInTheDocument();
    expect(writes).toHaveLength(0);
  });

  it("sends Featured with its order, dates and the switch as chosen", async () => {
    const { user, writes } = await open();
    const dialog = await openAdd(user);
    await pickTea(user, dialog);
    await user.click(within(dialog).getByRole("radio", { name: /^Featured/ }));
    const order = within(dialog).getByLabelText("Order");
    await user.clear(order);
    await user.type(order, "7");
    await user.type(within(dialog).getByLabelText("Start date"), "2026-12-10");
    await user.type(within(dialog).getByLabelText("End date"), "2026-12-20");
    await user.click(within(dialog).getByRole("switch", { name: "Show on the home screen" }));
    await user.click(within(dialog).getByRole("button", { name: "Save featured product" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual({
      product_id: "p1",
      kind: "featured",
      discount_label: null,
      starts_on: "2026-12-10",
      ends_on: "2026-12-20",
      sort_order: 7,
      is_active: false,
    });
  });

  it("shows the overlap refusal at the top of the dialog and keeps the dialog open", async () => {
    const { user } = await open([], {
      "POST /admin/promotions/featured": jsonResponse(409, {
        detail: "Basmati Rice 1 kg is already the product of the day for these dates",
        code: "overlap",
        product_name: "Basmati Rice 1 kg",
        featured_id: "f9",
      }),
    });
    const dialog = await openAdd(user);
    await pickTea(user, dialog);
    await user.click(within(dialog).getByRole("radio", { name: /Product of the day/ }));
    await user.click(within(dialog).getByRole("button", { name: "Save featured product" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(
      "Another product of the day is already set for these dates (Basmati Rice 1 kg). Change the dates or switch that one off.",
    );
    expect(dialog).toHaveAttribute("open");
    expect(within(dialog).getByRole("button", { name: "Save featured product" })).toBeEnabled();
  });

  it("shows a hidden-product refusal on the product field", async () => {
    const { user } = await open([], {
      "POST /admin/promotions/featured": jsonResponse(422, { detail: "Product is hidden", code: "product_inactive" }),
    });
    const dialog = await openAdd(user);
    await pickTea(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Save featured product" }));

    expect(await within(dialog).findByText("This product is hidden. Choose an active product.")).toBeInTheDocument();
  });
});

describe("Featured dialog: edit and remove", () => {
  it("opens from the product name with the saved values and saves with expected_updated_at", async () => {
    const { user, writes } = await open([TEA]);
    await user.click(await screen.findByRole("button", { name: "Premium Tea 250 g" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit featured product" });

    expect(within(dialog).getByRole("combobox", { name: /^Product/ })).toHaveValue("Premium Tea 250 g");
    expect(within(dialog).getByRole("radio", { name: /^Featured/ })).toBeChecked();
    expect(within(dialog).getByLabelText("Label")).toHaveValue("10% OFF");
    expect(within(dialog).getByLabelText("Order")).toHaveValue("3");

    const label = within(dialog).getByLabelText("Label");
    await user.clear(label);
    await user.type(label, "15% OFF");
    await user.click(within(dialog).getByRole("button", { name: "Save featured product" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].method).toBe("PATCH");
    expect(writes[0].body).toMatchObject({
      product_id: "p1",
      kind: "featured",
      discount_label: "15% OFF",
      sort_order: 3,
      is_active: true,
      expected_updated_at: "2026-12-09T10:00:00Z",
    });
    expect(await screen.findByText("Featured product saved.")).toBeInTheDocument();
  });

  it("removes after a confirm that focuses Keep featured first", async () => {
    const { user, writes } = await open([TEA]);
    await user.click(await screen.findByRole("button", { name: "Premium Tea 250 g" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit featured product" });
    await user.click(within(dialog).getByRole("button", { name: "Remove from featured" }));

    const ask = await screen.findByRole("dialog", { name: "Remove Premium Tea 250 g from featured?" });
    expect(
      within(ask).getByText("It disappears from the app home screen straight away. The product itself is not changed."),
    ).toBeInTheDocument();
    expect(within(ask).getByRole("button", { name: "Keep featured" })).toHaveFocus();

    // Keep featured: nothing is sent.
    await user.click(within(ask).getByRole("button", { name: "Keep featured" }));
    expect(writes).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Remove from featured" }));
    const again = await screen.findByRole("dialog", { name: "Remove Premium Tea 250 g from featured?" });
    await user.click(within(again).getByRole("button", { name: "Remove from featured" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].method).toBe("DELETE");
    expect(await screen.findByText("Featured product removed.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit featured product" })).not.toBeInTheDocument());
  });

  it("tells the admin when someone else changed the entry, and reloads on request", async () => {
    const { user } = await open([TEA], {
      "PATCH /admin/promotions/featured/f1": jsonResponse(409, { detail: "changed", code: "changed_elsewhere" }),
    });
    await user.click(await screen.findByRole("button", { name: "Premium Tea 250 g" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit featured product" });
    await user.click(within(dialog).getByRole("button", { name: "Save featured product" }));

    expect(
      await within(dialog).findByText("This featured product was changed by someone else. Reload to see their changes."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save featured product" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Reload featured products" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit featured product" })).not.toBeInTheDocument());
  });
});

describe("Featured dialog: leaving", () => {
  it("closes on Esc when nothing was changed, and gives focus back to the opener", async () => {
    const { user } = await open();
    const opener = await screen.findByRole("button", { name: "Add featured product" });
    await user.click(opener);
    await screen.findByRole("dialog", { name: "Add featured product" });
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add featured product" })).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });

  it("asks Leave without saving? on Esc after an edit, keeps the dialog on Keep editing, closes on Leave", async () => {
    const { user } = await open();
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText("Label"), "10% OFF");
    await user.keyboard("{Escape}");

    const ask = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await user.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect(dialog).toHaveAttribute("open");
    expect(within(dialog).getByLabelText("Label")).toHaveValue("10% OFF");

    await user.keyboard("{Escape}");
    const again = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await user.click(within(again).getByRole("button", { name: "Leave without saving" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add featured product" })).not.toBeInTheDocument());
  });

  it("treats a click on the scrim like Esc", async () => {
    const { user } = await open();
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText("Label"), "x");
    await user.click(dialog);
    expect(await screen.findByRole("dialog", { name: "Leave without saving?" })).toBeInTheDocument();
  });

  it("Back to featured products closes an unedited dialog", async () => {
    const { user } = await open();
    const dialog = await openAdd(user);
    await user.click(within(dialog).getByRole("button", { name: "Back to featured products" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add featured product" })).not.toBeInTheDocument());
  });
});
