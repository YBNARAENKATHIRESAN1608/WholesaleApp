import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
import { banner } from "../../test/promotionFixtures";
import type { CategoryOut } from "../categories/api";
import type { ProductAdminOut } from "../products/api";
import type { BannerAdminOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

type Handlers = Record<string, Parameters<typeof mockApi>[0][string]>;

function category(id: string, name: string, extra: Partial<CategoryOut> = {}): CategoryOut {
  return {
    id,
    parent_id: null,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    icon: null,
    sort_order: 1,
    is_active: true,
    has_children: false,
    updated_at: "2026-12-09T10:00:00Z",
    ...extra,
  };
}

const CATEGORIES = [
  category("c-tea", "Tea", { has_children: true, sort_order: 1 }),
  category("c-green", "Green tea", { parent_id: "c-tea" }),
  category("c-rice", "Rice", { sort_order: 2 }),
  category("c-old", "Old stock", { sort_order: 3, is_active: false }),
];

function product(id: string, name: string, sku: string): ProductAdminOut {
  return {
    id,
    sku,
    name,
    category_id: "c-tea",
    category_name: "Tea",
    parent_category_name: null,
    unit: "pack",
    pack_size: null,
    icon: null,
    price: "100.00",
    mrp: null,
    gst_rate: "5.00",
    moq: 1,
    qty_step: 1,
    stock_qty: 10,
    stock_status: "in_stock",
    is_active: true,
    thumb_url: null,
    updated_at: "2026-12-09T10:00:00Z",
  };
}

const RESULTS = [
  product("p1", "Premium Tea 250 g", "TEA-250"),
  product("p2", "Green Tea Box", "TEA-GRN"),
  product("p3", "Tea Bags 100", "TEA-100"),
];

const png = (name = "diwali.png") => new File(["png-bytes"], name, { type: "image/png" });

beforeEach(() => {
  resetSupabase(true);
  let counter = 0;
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: vi.fn(() => `blob:banner-${++counter}`),
      revokeObjectURL: vi.fn(),
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Server {
  fetchMock: ReturnType<typeof mockApi>;
  /** Every non-GET call to /admin/promotions, in order. */
  writes: MockRequest[];
  searches: URL[];
}

function serve(extra: Handlers = {}, results: ProductAdminOut[] = RESULTS): Server {
  const writes: MockRequest[] = [];
  const searches: URL[] = [];
  const record = (request: MockRequest, answer: unknown) => {
    writes.push(request);
    return answer;
  };
  const fetchMock = mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/categories": CATEGORIES,
    "GET /admin/promotions/banners": { items: [], page: 1, page_size: 25, total: 0 },
    "GET /admin/products": (request: MockRequest) => {
      searches.push(new URL(request.url));
      return { items: results, page: 1, page_size: 20, total: results.length };
    },
    "POST /admin/promotions/banners": (request: MockRequest) =>
      record(
        request,
        jsonResponse(201, banner({ id: "b9", title: (request.body as { title: string }).title })),
      ),
    "PUT /admin/promotions/banners/b9/image": (request: MockRequest) =>
      record(request, banner({ id: "b9", title: "x", updated_at: "2026-12-09T10:05:00Z" })),
    "PATCH /admin/promotions/banners/b9": (request: MockRequest) =>
      record(request, banner({ id: "b9", title: "x", updated_at: "2026-12-09T10:06:00Z" })),
    ...extra,
  });
  return { fetchMock, writes, searches };
}

/** Handlers for editing one banner. `patch` and `put` answer the writes. */
function serveEdit(saved: BannerAdminOut, extra: Handlers = {}) {
  const server = serve({
    "GET /admin/promotions/banners/b1": saved,
    ...extra,
  });
  return server;
}

const DIWALI = banner({
  id: "b1",
  title: "Diwali offer",
  subtitle: "Up to 20% off",
  sort_order: 3,
  starts_on: "2026-12-09",
  ends_on: "2026-12-20",
});

async function openNew() {
  const view = renderRoutes("/promotions/banners/new");
  await screen.findByRole("heading", { level: 1, name: "Add banner" });
  return view;
}

async function openEdit(id = "b1") {
  const view = renderRoutes(`/promotions/banners/${id}`);
  await screen.findByRole("heading", { level: 1, name: "Diwali offer" });
  return view;
}

const linkRadio = (name: RegExp) => screen.getByRole("radio", { name });
const productBox = () => screen.getByRole("combobox", { name: "Product" });
const posts = (server: Server) => server.writes.filter((write) => write.method === "POST");

describe("Banner form: the product picker", () => {
  it("sends one search 300 ms after typing, for active products only, 20 at most", async () => {
    const server = serve();
    const user = userEvent.setup();
    await openNew();
    await user.click(linkRadio(/^A product/));

    const box = productBox();
    expect(box).toHaveAttribute("placeholder", "Search by name or SKU");
    expect(screen.getByText("Only active products can be shown.")).toBeInTheDocument();
    await user.type(box, "tea");

    await screen.findByRole("option", { name: /Premium Tea 250 g/ });
    expect(server.searches).toHaveLength(1);
    const search = server.searches[0].searchParams;
    expect(search.get("q")).toBe("tea");
    expect(search.get("is_active")).toBe("true");
    expect(search.get("page_size")).toBe("20");
  });

  it("is an accessible combobox: expanded, active option, thumbnail rows with name and SKU", async () => {
    serve();
    const user = userEvent.setup();
    await openNew();
    await user.click(linkRadio(/^A product/));
    const box = productBox();
    expect(box).toHaveAttribute("aria-expanded", "false");

    await user.type(box, "tea");
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(3);
    expect(box).toHaveAttribute("aria-expanded", "true");
    expect(within(options[0]).getByText("Premium Tea 250 g")).toBeInTheDocument();
    expect(within(options[0]).getByText("TEA-250")).toBeInTheDocument();

    await user.keyboard("{ArrowDown}");
    expect(box).toHaveAttribute("aria-activedescendant", options[0].id);
    await user.keyboard("{ArrowDown}");
    expect(box).toHaveAttribute("aria-activedescendant", options[1].id);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
  });

  it("picks the second result with ArrowDown twice and Enter, and saves that product as the link", async () => {
    const server = serve();
    const user = userEvent.setup();
    await openNew();
    await user.upload(screen.getByLabelText("Add photo"), png());
    await user.type(screen.getByLabelText(/^Title/), "Tea sale");
    await user.click(linkRadio(/^A product/));
    await user.type(productBox(), "tea");
    await screen.findAllByRole("option");
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

    expect(productBox()).toHaveValue("Green Tea Box");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save banner" }));
    await waitFor(() => expect(posts(server)).toHaveLength(1));
    expect(posts(server)[0].body).toMatchObject({ link_type: "product", link_id: "p2" });
  });

  it("closes the list on Esc and says No products found. when nothing matches", async () => {
    serve({}, []);
    const user = userEvent.setup();
    await openNew();
    await user.click(linkRadio(/^A product/));
    await user.type(productBox(), "zzz");
    expect(await screen.findByText("No products found.")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByText("No products found.")).not.toBeInTheDocument();
    expect(productBox()).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the list on Esc after a search with results", async () => {
    serve();
    const user = userEvent.setup();
    await openNew();
    await user.click(linkRadio(/^A product/));
    await user.type(productBox(), "tea");
    await screen.findAllByRole("option");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});

describe("Banner form: links, dates and validation", () => {
  it("shows active categories as Category or Category / Sub-category", async () => {
    serve();
    const user = userEvent.setup();
    await openNew();
    await user.click(linkRadio(/^A category/));

    const select = await screen.findByRole("combobox", { name: "Category" });
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBeGreaterThan(1));
    const labels = within(select)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(labels).toEqual(["Choose category", "Tea", "Tea / Green tea", "Rice"]);
  });

  it("saves a category link", async () => {
    const server = serve();
    const user = userEvent.setup();
    await openNew();
    await user.upload(screen.getByLabelText("Add photo"), png());
    await user.type(screen.getByLabelText(/^Title/), "Tea sale");
    await user.click(linkRadio(/^A category/));
    const select = await screen.findByRole("combobox", { name: "Category" });
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBeGreaterThan(1));
    await user.selectOptions(select, "c-green");
    await user.click(screen.getByRole("button", { name: "Save banner" }));

    await waitFor(() => expect(posts(server)).toHaveLength(1));
    expect(posts(server)[0].body).toMatchObject({ link_type: "category", link_id: "c-green" });
  });

  it("refuses a product link with no product, and a category link with no category, without a request", async () => {
    const server = serve();
    const user = userEvent.setup();
    await openNew();
    await user.upload(screen.getByLabelText("Add photo"), png());
    await user.type(screen.getByLabelText(/^Title/), "Tea sale");

    await user.click(linkRadio(/^A product/));
    await user.click(screen.getByRole("button", { name: "Save banner" }));
    expect(await screen.findByText("Choose a product.")).toBeInTheDocument();

    await user.click(linkRadio(/^A category/));
    await user.click(screen.getByRole("button", { name: "Save banner" }));
    expect(await screen.findByText("Choose a category.")).toBeInTheDocument();
    expect(screen.queryByText("Choose a product.")).not.toBeInTheDocument();
    expect(server.writes).toHaveLength(0);
  });

  it("asks for a picture, a title and sensible dates without sending anything", async () => {
    const server = serve();
    const user = userEvent.setup();
    await openNew();

    await user.click(screen.getByRole("button", { name: "Save banner" }));
    expect(await screen.findByText("Add a banner image.")).toBeInTheDocument();
    expect(screen.getByText("Enter a title for the banner.")).toBeInTheDocument();

    await user.upload(screen.getByLabelText("Add photo"), png());
    await waitFor(() => expect(screen.queryByText("Add a banner image.")).not.toBeInTheDocument());
    await user.type(screen.getByLabelText(/^Title/), "Tea sale");
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-12-09" } });
    await user.click(screen.getByRole("button", { name: "Save banner" }));

    expect(await screen.findByText("The end date is before the start date.")).toBeInTheDocument();
    expect(server.writes).toHaveLength(0);
  });

  it("shows the title counter from 48 characters and cannot take a 61st", async () => {
    serve();
    const user = userEvent.setup();
    await openNew();
    const title = screen.getByLabelText(/^Title/);

    await user.type(title, "a".repeat(47));
    expect(screen.queryByText("47 / 60")).not.toBeInTheDocument();
    await user.type(title, "b");
    expect(screen.getByText("48 / 60")).toBeInTheDocument();

    await user.type(title, "c".repeat(20));
    expect((title as HTMLInputElement).value).toHaveLength(60);
    expect(screen.getByText("60 / 60")).toBeInTheDocument();
  });

  it("shows the subtitle counter from 80 characters", async () => {
    serve();
    const user = userEvent.setup();
    await openNew();
    const subtitle = screen.getByLabelText("Subtitle");
    await user.type(subtitle, "a".repeat(79));
    expect(screen.queryByText("79 / 100")).not.toBeInTheDocument();
    await user.type(subtitle, "b");
    expect(screen.getByText("80 / 100")).toBeInTheDocument();
  });

  it("puts a server link_invalid on the link field", async () => {
    serve({
      "POST /admin/promotions/banners": jsonResponse(422, {
        detail: "That product cannot be shown",
        code: "link_invalid",
      }),
    });
    const user = userEvent.setup();
    await openNew();
    await user.upload(screen.getByLabelText("Add photo"), png());
    await user.type(screen.getByLabelText(/^Title/), "Tea sale");
    await user.click(linkRadio(/^A product/));
    await user.type(productBox(), "tea");
    await screen.findAllByRole("option");
    await user.keyboard("{ArrowDown}{Enter}");
    await user.click(screen.getByRole("button", { name: "Save banner" }));

    expect(await screen.findByText("That product cannot be shown")).toBeInTheDocument();
  });

  it.each([
    [413, "image_too_large", "diwali.png is larger than 8 MB. Choose a smaller photo."],
    [415, "unsupported_media_type", "diwali.png is not a JPEG, PNG or WebP photo."],
    [422, "image_unreadable", "diwali.png is not a JPEG, PNG or WebP photo."],
  ])("explains a %s picture refusal in the Phase 2 words and keeps the form", async (status, code, message) => {
    serve({ "PUT /admin/promotions/banners/b9/image": jsonResponse(status, { detail: "no", code }) });
    const user = userEvent.setup();
    const { router } = await openNew();
    await user.upload(screen.getByLabelText("Add photo"), png());
    await user.type(screen.getByLabelText(/^Title/), "Tea sale");
    await user.click(screen.getByRole("button", { name: "Save banner" }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/promotions/banners/new");
  });

  it("does not create the banner twice when the picture is sent again after a failure", async () => {
    let attempt = 0;
    const server = serve({
      "PUT /admin/promotions/banners/b9/image": (request: MockRequest) => {
        server.writes.push(request);
        attempt += 1;
        return attempt === 1 ? jsonResponse(413, { detail: "big", code: "image_too_large" }) : banner({ id: "b9", title: "x" });
      },
    });
    const user = userEvent.setup();
    const { router } = await openNew();
    await user.upload(screen.getByLabelText("Add photo"), png());
    await user.type(screen.getByLabelText(/^Title/), "Tea sale");
    await user.click(screen.getByRole("button", { name: "Save banner" }));
    await screen.findByText("diwali.png is larger than 8 MB. Choose a smaller photo.");

    await user.click(screen.getByRole("button", { name: "Save banner" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
    expect(posts(server)).toHaveLength(1);
    expect(server.writes.filter((write) => write.method === "PUT")).toHaveLength(2);
  });
});

describe("Banner form: a new banner goes live only with its picture (FE-WR-05)", () => {
  const writesOf = (server: Server, method: string) => server.writes.filter((write) => write.method === method);

  async function fillAndSave(user: ReturnType<typeof userEvent.setup>) {
    await user.upload(screen.getByLabelText("Add photo"), png());
    await user.type(screen.getByLabelText(/^Title/), "Tea sale");
    await user.click(screen.getByRole("button", { name: "Save banner" }));
  }

  it("creates it switched off, uploads the picture, then switches it on with the version the upload returned", async () => {
    const server = serve();
    const user = userEvent.setup();
    const { router } = await openNew();
    await fillAndSave(user);

    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
    expect(server.writes.map((write) => write.method)).toEqual(["POST", "PUT", "PATCH"]);
    expect(server.writes[0].body).toMatchObject({ title: "Tea sale", is_active: false });
    expect(server.writes[2].body).toEqual({ is_active: true, expected_updated_at: "2026-12-09T10:05:00Z" });
  });

  it("leaves it off, with no switch-on call, when the owner chose to keep it hidden", async () => {
    const server = serve();
    const user = userEvent.setup();
    const { router } = await openNew();
    await user.click(screen.getByRole("switch", { name: "Show this banner" }));
    await fillAndSave(user);

    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
    expect(server.writes.map((write) => write.method)).toEqual(["POST", "PUT"]);
    expect(server.writes[0].body).toMatchObject({ is_active: false });
  });

  it("keeps it off and says so when the picture upload fails, then switches it on after a good retry", async () => {
    let attempt = 0;
    const server = serve({
      "PUT /admin/promotions/banners/b9/image": (request: MockRequest) => {
        server.writes.push(request);
        attempt += 1;
        return attempt === 1
          ? jsonResponse(413, { detail: "big", code: "image_too_large" })
          : banner({ id: "b9", title: "x", updated_at: "2026-12-09T10:05:00Z" });
      },
    });
    const user = userEvent.setup();
    const { router } = await openNew();
    await fillAndSave(user);

    expect(await screen.findByText("diwali.png is larger than 8 MB. Choose a smaller photo.")).toBeInTheDocument();
    expect(
      screen.getByText("The banner is saved but switched off. Add the picture and save again to show it."),
    ).toBeInTheDocument();
    expect(server.writes.map((write) => write.method)).toEqual(["POST", "PUT"]);
    expect(server.writes[0].body).toMatchObject({ is_active: false });
    expect(router.state.location.pathname).toBe("/promotions/banners/new");

    await user.click(screen.getByRole("button", { name: "Save banner" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
    expect(server.writes.map((write) => write.method)).toEqual(["POST", "PUT", "PUT", "PATCH"]);
    expect(server.writes[3].body).toMatchObject({ is_active: true });
  });

  it("does not switch it on while the picture is still missing, even if other fields are edited on a retry", async () => {
    let attempt = 0;
    const server = serve({
      "PUT /admin/promotions/banners/b9/image": (request: MockRequest) => {
        server.writes.push(request);
        attempt += 1;
        return attempt === 1 ? jsonResponse(415, { detail: "no", code: "unsupported_media_type" }) : banner({ id: "b9", title: "x" });
      },
    });
    const user = userEvent.setup();
    await openNew();
    await fillAndSave(user);
    await screen.findByText("diwali.png is not a JPEG, PNG or WebP photo.");

    await user.type(screen.getByLabelText("Subtitle"), "Fresh");
    await user.click(screen.getByRole("button", { name: "Save banner" }));
    await waitFor(() => expect(writesOf(server, "PUT")).toHaveLength(2));

    const patches = writesOf(server, "PATCH");
    expect(patches).toHaveLength(2);
    // The edit made before the picture was in is still sent with is_active false.
    expect(patches[0].body).toMatchObject({ subtitle: "Fresh", is_active: false });
    expect(patches[1].body).toMatchObject({ is_active: true });
  });

  it("tells the owner it is still off when the switch-on call fails, and does not send the picture again on retry", async () => {
    let patches = 0;
    const server = serve({
      "PATCH /admin/promotions/banners/b9": (request: MockRequest) => {
        server.writes.push(request);
        patches += 1;
        return patches === 1
          ? jsonResponse(500, { detail: "boom", code: "server_error" })
          : banner({ id: "b9", title: "x", updated_at: "2026-12-09T10:06:00Z" });
      },
    });
    const user = userEvent.setup();
    const { router } = await openNew();
    await fillAndSave(user);

    expect(
      await screen.findByText(/The banner and its picture are saved, but it is still switched off/),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/promotions/banners/new");

    await user.click(screen.getByRole("button", { name: "Save banner" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
    expect(server.writes.map((write) => write.method)).toEqual(["POST", "PUT", "PATCH", "PATCH"]);
  });
});

describe("Banner form: editing", () => {
  it("loads the banner into the form", async () => {
    serveEdit(DIWALI);
    await openEdit();
    expect(screen.getByLabelText(/^Title/)).toHaveValue("Diwali offer");
    expect(screen.getByLabelText("Subtitle")).toHaveValue("Up to 20% off");
    expect(screen.getByLabelText("Start date")).toHaveValue("2026-12-09");
    expect(screen.getByLabelText("End date")).toHaveValue("2026-12-20");
    expect(screen.getByLabelText("Order")).toHaveValue(3);
    expect(linkRadio(/^Nothing/)).toBeChecked();
    expect(screen.getByRole("button", { name: "Delete banner" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Show this banner" })).toBeChecked();
  });

  it("shows the saved picture, fetched with the sign-in, in the preview", async () => {
    const fetchMock = serveEdit(DIWALI, {
      "GET /media/banners/b1/full": () =>
        new Response(new Blob(["webp"], { type: "image/webp" }), { status: 200, headers: { "Content-Type": "image/webp" } }),
    }).fetchMock;
    await openEdit();
    await waitFor(() => expect(document.querySelector(".banner-preview img")).not.toBeNull());
    expect(document.querySelector(".banner-preview img")).toHaveAttribute("src", expect.stringMatching(/^blob:/));
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/media/banners/b1/full"));
    expect(new Headers(call?.[1]?.headers).get("Authorization")).toBe("Bearer tok");
  });

  it("shows a product link by name", async () => {
    serveEdit(
      banner({ id: "b1", title: "Diwali offer", link_type: "product", link_id: "p1", link_label: "Product: Premium Tea 250 g" }),
    );
    await openEdit();
    expect(linkRadio(/^A product/)).toBeChecked();
    expect(productBox()).toHaveValue("Premium Tea 250 g");
  });

  it("sends a PATCH with expected_updated_at when the title changes, and no picture", async () => {
    const server = serveEdit(DIWALI, {
      "PATCH /admin/promotions/banners/b1": (request: MockRequest) => {
        server.writes.push(request);
        return { ...DIWALI, title: "Diwali sale", updated_at: "2026-12-09T11:00:00Z" };
      },
    });
    const user = userEvent.setup();
    const { router } = await openEdit();
    const title = screen.getByLabelText(/^Title/);
    await user.clear(title);
    await user.type(title, "Diwali sale");
    await user.click(screen.getByRole("button", { name: "Save banner" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
    expect(server.writes.map((write) => write.method)).toEqual(["PATCH"]);
    expect(server.writes[0].body).toMatchObject({
      title: "Diwali sale",
      expected_updated_at: "2026-12-09T10:00:00Z",
      starts_on: "2026-12-09",
      ends_on: "2026-12-20",
      sort_order: 3,
    });
    expect(await screen.findByText("Banner saved.")).toBeInTheDocument();
  });

  it("clears a date by sending null", async () => {
    const server = serveEdit(DIWALI, {
      "PATCH /admin/promotions/banners/b1": (request: MockRequest) => {
        server.writes.push(request);
        return DIWALI;
      },
    });
    const user = userEvent.setup();
    await openEdit();
    await user.clear(screen.getByLabelText("End date"));
    await user.click(screen.getByRole("button", { name: "Save banner" }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0].body).toMatchObject({ ends_on: null, starts_on: "2026-12-09" });
  });

  it("shows the changed-elsewhere message on a 409 and blocks saving until reload", async () => {
    serveEdit(DIWALI, {
      "PATCH /admin/promotions/banners/b1": jsonResponse(409, { detail: "changed", code: "changed_elsewhere" }),
    });
    const user = userEvent.setup();
    await openEdit();
    await user.type(screen.getByLabelText("Subtitle"), "!");
    await user.click(screen.getByRole("button", { name: "Save banner" }));

    expect(
      await screen.findByText("This banner was changed by someone else. Reload to see their changes."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save banner" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reload banner" })).toBeInTheDocument();
  });

  it("replaces only the picture with a PUT, no PATCH", async () => {
    const server = serveEdit(DIWALI, {
      "PUT /admin/promotions/banners/b1/image": (request: MockRequest) => {
        server.writes.push(request);
        return DIWALI;
      },
    });
    const user = userEvent.setup();
    const { router } = await openEdit();
    await user.upload(screen.getByLabelText("Add photo"), png("new.png"));
    await user.click(screen.getByRole("button", { name: "Save banner" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
    expect(server.writes.map((write) => write.method)).toEqual(["PUT"]);
    expect(server.writes[0].headers.get("Content-Type")).toBe("image/png");
  });

  it("does not ask for a picture again when the banner already has one", async () => {
    const server = serveEdit(DIWALI, {
      "PATCH /admin/promotions/banners/b1": (request: MockRequest) => {
        server.writes.push(request);
        return DIWALI;
      },
    });
    const user = userEvent.setup();
    await openEdit();
    await user.type(screen.getByLabelText("Subtitle"), "!");
    await user.click(screen.getByRole("button", { name: "Save banner" }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(screen.queryByText("Add a banner image.")).not.toBeInTheDocument();
  });

  it("asks for a picture when an existing banner has none", async () => {
    const server = serveEdit(banner({ id: "b1", title: "Diwali offer", image_url: null, thumb_url: null }));
    const user = userEvent.setup();
    await openEdit();
    await user.type(screen.getByLabelText("Subtitle"), "!");
    await user.click(screen.getByRole("button", { name: "Save banner" }));
    expect(await screen.findByText("Add a banner image.")).toBeInTheDocument();
    expect(server.writes).toHaveLength(0);
  });

  it("says the banner no longer exists on a 404", async () => {
    serve({ "GET /admin/promotions/banners/gone": jsonResponse(404, { detail: "no", code: "not_found" }) });
    renderRoutes("/promotions/banners/gone");
    expect(await screen.findByText("That banner no longer exists.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to promotions" })).toHaveAttribute("href", "/promotions");
  });
});

describe("Banner form: delete and leaving", () => {
  it("confirms with Keep banner focused first, deletes, and returns with Banner deleted.", async () => {
    const server = serveEdit(DIWALI, {
      "DELETE /admin/promotions/banners/b1": (request: MockRequest) => {
        server.writes.push(request);
        return new Response(null, { status: 204 });
      },
    });
    const user = userEvent.setup();
    const { router } = await openEdit();
    await user.click(screen.getByRole("button", { name: "Delete banner" }));

    const dialog = await screen.findByRole("dialog", { name: 'Delete banner "Diwali offer"?' });
    expect(
      within(dialog).getByText("It disappears from the app home screen straight away. This cannot be undone."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Keep banner" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Delete banner" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
    expect(server.writes.map((write) => write.method)).toEqual(["DELETE"]);
    expect(await screen.findByText("Banner deleted.")).toBeInTheDocument();
  });

  it("keeps the banner when Keep banner is chosen", async () => {
    const server = serveEdit(DIWALI);
    const user = userEvent.setup();
    const { router } = await openEdit();
    await user.click(screen.getByRole("button", { name: "Delete banner" }));
    const dialog = await screen.findByRole("dialog", { name: 'Delete banner "Diwali offer"?' });
    await user.click(within(dialog).getByRole("button", { name: "Keep banner" }));

    expect(router.state.location.pathname).toBe("/promotions/banners/b1");
    expect(server.writes).toHaveLength(0);
  });

  it("goes back straight away when nothing was edited", async () => {
    serveEdit(DIWALI);
    const user = userEvent.setup();
    const { router } = await openEdit();
    await user.click(screen.getByRole("link", { name: "Back to promotions" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
  });

  it("asks Leave without saving? after an edit, and stays on Keep editing", async () => {
    serveEdit(DIWALI);
    const user = userEvent.setup();
    const { router } = await openEdit();
    await user.type(screen.getByLabelText("Subtitle"), "!");

    await user.click(screen.getByRole("link", { name: "Back to promotions" }));
    const dialog = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await user.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(router.state.location.pathname).toBe("/promotions/banners/b1");

    await user.click(screen.getByRole("link", { name: "Back to promotions" }));
    const again = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await user.click(within(again).getByRole("button", { name: "Leave without saving" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
  });

  it("asks Leave without saving? on a new form once a picture is chosen", async () => {
    serve();
    const user = userEvent.setup();
    await openNew();
    await user.upload(screen.getByLabelText("Add photo"), png());
    await user.click(screen.getByRole("link", { name: "Back to promotions" }));
    expect(await screen.findByRole("dialog", { name: "Leave without saving?" })).toBeInTheDocument();
  });
});
