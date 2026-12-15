import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminSession,
  mockApi,
  renderRoutes,
  resetSupabase,
  type MockRequest,
} from "../../test/utils";
import { banner, bannerPage as page } from "../../test/promotionFixtures";
import type { BannerAdminOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

const png = () => new File(["png-bytes"], "diwali.png", { type: "image/png" });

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

describe("Promotions: add a banner (tracer)", () => {
  it("opens Promotions, adds a banner with a picture and a title, and sees it Live in the table", async () => {
    const rows: BannerAdminOut[] = [];
    const calls: string[] = [];
    const requests: MockRequest[] = [];
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/promotions/banners": () => page(rows),
      "POST /admin/promotions/banners": (request: MockRequest) => {
        calls.push("POST");
        requests.push(request);
        const created = banner({
          id: "b1",
          title: (request.body as { title: string }).title,
          image_url: null,
          thumb_url: null,
          status: "live",
        });
        rows.push(created);
        return new Response(JSON.stringify(created), { status: 201, headers: { "Content-Type": "application/json" } });
      },
      "PUT /admin/promotions/banners/b1/image": (request: MockRequest) => {
        calls.push("PUT");
        requests.push(request);
        rows[0] = banner({ id: "b1", title: rows[0].title, updated_at: "2026-12-09T10:05:00Z", is_active: false, status: "off" });
        return rows[0];
      },
      // FE-WR-05: the banner is created switched off and switched on only after its picture is in.
      "PATCH /admin/promotions/banners/b1": (request: MockRequest) => {
        calls.push("PATCH");
        requests.push(request);
        rows[0] = banner({ id: "b1", title: rows[0].title, updated_at: "2026-12-09T10:06:00Z", status: "live" });
        return rows[0];
      },
    });
    const user = userEvent.setup();
    const { router } = renderRoutes("/");

    // The sidebar has Promotions after Requests.
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await user.click(within(nav).getByRole("link", { name: "Promotions" }));

    await screen.findByRole("heading", { level: 1, name: "Promotions" });
    expect(screen.getByText("Banners and featured products shown on the home screen of the app.")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "No banners yet" })).toBeInTheDocument();
    expect(
      screen.getByText("Banners appear at the top of the app home screen. Add one to announce an offer."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Banners", current: "page" })).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Add banner" }));
    await screen.findByRole("heading", { level: 1, name: "Add banner" });
    await user.upload(screen.getByLabelText("Add photo"), png());
    await user.type(screen.getByLabelText(/^Title/), "Diwali offer");
    await user.click(screen.getByRole("button", { name: "Save banner" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/promotions"));
    expect(calls).toEqual(["POST", "PUT", "PATCH"]);
    expect(requests[0].body).toMatchObject({ title: "Diwali offer", link_type: "none", is_active: false });
    expect(requests[1].headers.get("Content-Type")).toBe("image/png");
    expect(requests[2].body).toMatchObject({ is_active: true });
    expect(await screen.findByText("Banner saved.")).toBeInTheDocument();

    const table = await screen.findByRole("region", { name: "Banners table" });
    const row = (await within(table).findByRole("link", { name: "Diwali offer" })).closest("tr")!;
    expect(within(row).getByText("Live")).toBeInTheDocument();
  });
});

const ROWS = [
  banner({
    id: "b1",
    title: "Diwali offer",
    subtitle: "Up to 20% off",
    sort_order: 1,
    starts_on: "2026-12-09",
    ends_on: "2026-12-20",
    status: "live",
    link_type: "product",
    link_id: "p1",
    link_label: "Product: Premium Tea 250 g",
  }),
  banner({
    id: "b2",
    title: "New year",
    sort_order: 2,
    starts_on: "2027-01-01",
    status: "scheduled",
    link_type: "category",
    link_id: "c1",
    link_label: "Category: Tea",
  }),
  banner({ id: "b3", title: "Winter sale", sort_order: 3, ends_on: "2026-11-30", status: "ended" }),
  banner({ id: "b4", title: "Hidden promo", sort_order: 4, is_active: false, status: "off" }),
];

async function openList(extra: Record<string, Parameters<typeof mockApi>[0][string]> = {}, path = "/promotions") {
  const fetchMock = mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/promotions/banners": page(ROWS),
    ...extra,
  });
  const view = renderRoutes(path);
  await screen.findByRole("heading", { level: 1, name: "Promotions" });
  const table = await screen.findByRole("region", { name: "Banners table" });
  return { ...view, fetchMock, table };
}

const rowOf = (table: HTMLElement, title: string) => within(table).getByRole("link", { name: title }).closest("tr")!;

describe("Banners table", () => {
  it("shows every status as a word with an icon", async () => {
    const { table } = await openList();
    for (const [title, word] of [
      ["Diwali offer", "Live"],
      ["New year", "Scheduled"],
      ["Winter sale", "Ended"],
      ["Hidden promo", "Off"],
    ] as const) {
      // The switch in the same row also says "On" or "Off", so the badge is found by its own class.
      const badge = rowOf(table, title).querySelector(".badge");
      expect(badge).toHaveTextContent(new RegExp(`^${word}$`));
      expect(badge?.querySelector("svg")).not.toBeNull();
    }
  });

  it("writes the dates as a range, from, until or always", async () => {
    const { table } = await openList();
    expect(within(rowOf(table, "Diwali offer")).getByText("9 Dec – 20 Dec 2026")).toBeInTheDocument();
    expect(within(rowOf(table, "New year")).getByText("From 1 Jan 2027")).toBeInTheDocument();
    expect(within(rowOf(table, "Winter sale")).getByText("Until 30 Nov 2026")).toBeInTheDocument();
    expect(within(rowOf(table, "Hidden promo")).getByText("Always")).toBeInTheDocument();
  });

  it("says what each banner opens", async () => {
    const { table } = await openList();
    expect(within(rowOf(table, "Diwali offer")).getByText("Product: Premium Tea 250 g")).toBeInTheDocument();
    expect(within(rowOf(table, "New year")).getByText("Category: Tea")).toBeInTheDocument();
    expect(within(rowOf(table, "Winter sale")).getByText("Nothing")).toBeInTheDocument();
  });

  it("shows the subtitle on one line and gives long titles a title attribute", async () => {
    const long = "A very long banner title that would not fit in the table column without being cut off";
    const { table } = await openList({
      "GET /admin/promotions/banners": page([banner({ id: "b5", title: long, subtitle: "Up to 20% off" })]),
    });
    const link = within(table).getByRole("link", { name: long });
    expect(link).toHaveAttribute("title", long);
    expect(link).toHaveAttribute("href", "/promotions/banners/b5");
    expect(within(table).getByText("Up to 20% off")).toHaveAttribute("title", "Up to 20% off");
  });

  it("sorts by Order and by start date through the address bar and the request", async () => {
    const user = userEvent.setup();
    const { router, fetchMock, table } = await openList();
    expect(table.querySelector('th[aria-sort="ascending"]')).toHaveTextContent("Order");

    await user.click(within(table).getByRole("button", { name: "Order" }));
    await waitFor(() => expect(router.state.location.search).toBe("?sort=-sort_order"));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("sort=-sort_order"))).toBe(true),
    );

    await user.click(within(await screen.findByRole("region", { name: "Banners table" })).getByRole("button", { name: "Dates" }));
    await waitFor(() => expect(router.state.location.search).toBe("?sort=starts_at"));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("sort=starts_at"))).toBe(true),
    );
  });

  it("pages through 25 a page", async () => {
    const user = userEvent.setup();
    const first = Array.from({ length: 25 }, (_, index) => banner({ id: `x${index}`, title: `Banner ${index}` }));
    const { router } = await openList({
      "GET /admin/promotions/banners": (request: MockRequest) =>
        new URL(request.url).searchParams.get("page") === "2"
          ? { items: [banner({ id: "y1", title: "Last banner" })], page: 2, page_size: 25, total: 26 }
          : { items: first, page: 1, page_size: 25, total: 26 },
    });
    expect(await screen.findByText("Showing 1–25 of 26 banners")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(router.state.location.search).toBe("?page=2"));
    expect(await screen.findByRole("link", { name: "Last banner" })).toBeInTheDocument();
  });

  it("keeps the tab in the address and marks it current", async () => {
    await openList({}, "/promotions?tab=banners");
    expect(screen.getByRole("link", { name: "Banners" })).toHaveAttribute("aria-current", "page");
  });

  it("hides Opens, Dates and Order on a narrow screen and keeps the Banner column sticky", async () => {
    const { table } = await openList();
    const head = (name: string) => within(table).getByRole("columnheader", { name: new RegExp(`^${name}`) });
    expect(head("Opens")).toHaveClass("hide-below-768");
    expect(head("Dates")).toHaveClass("hide-below-1024");
    expect(head("Order")).toHaveClass("hide-below-768");
    expect(head("Banner")).toHaveClass("col-sticky");
    expect(head("Status")).not.toHaveClass("hide-below-768");
    expect(head("Show")).not.toHaveClass("hide-below-768");
  });
});

describe("Banners table: the Show switch", () => {
  const switchOf = (title: string) => screen.getByRole("switch", { name: `Show ${title} on the home screen` });

  it("hides a banner at once, saves {is_active: false} and says so", async () => {
    const user = userEvent.setup();
    const writes: MockRequest[] = [];
    // The list answers from the same rows the PATCH changes, like the real server.
    let rows = ROWS;
    await openList({
      "GET /admin/promotions/banners": () => page(rows),
      "PATCH /admin/promotions/banners/b1": (request: MockRequest) => {
        writes.push(request);
        const saved = { ...ROWS[0], is_active: false, status: "off" as const };
        rows = [saved, ...ROWS.slice(1)];
        return saved;
      },
    });
    expect(switchOf("Diwali offer")).toBeChecked();
    await user.click(switchOf("Diwali offer"));

    expect(await screen.findByText("Banner hidden from the home screen.")).toBeInTheDocument();
    expect(writes).toHaveLength(1);
    expect(writes[0].body).toEqual({ is_active: false });
    await waitFor(() => expect(switchOf("Diwali offer")).not.toBeChecked());
    const table = await screen.findByRole("region", { name: "Banners table" });
    expect(rowOf(table, "Diwali offer").querySelector(".badge")).toHaveTextContent("Off");
  });

  it("shows a hidden banner again and says so", async () => {
    const user = userEvent.setup();
    const writes: MockRequest[] = [];
    await openList({
      "PATCH /admin/promotions/banners/b4": (request: MockRequest) => {
        writes.push(request);
        return { ...ROWS[3], is_active: true, status: "live" };
      },
    });
    expect(switchOf("Hidden promo")).not.toBeChecked();
    await user.click(switchOf("Hidden promo"));
    expect(await screen.findByText("Banner shown on the home screen.")).toBeInTheDocument();
    expect(writes[0].body).toEqual({ is_active: true });
  });

  it("rolls the switch back and shows an error toast when the save fails", async () => {
    const user = userEvent.setup();
    await openList({
      "PATCH /admin/promotions/banners/b1": new Response(JSON.stringify({ detail: "boom" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    });
    await user.click(switchOf("Diwali offer"));

    expect(
      await screen.findByText("We could not change the banner. Nothing was changed. Try again in a moment."),
    ).toBeInTheDocument();
    await waitFor(() => expect(switchOf("Diwali offer")).toBeChecked());
    expect(screen.queryByText("Banner hidden from the home screen.")).not.toBeInTheDocument();
  });
});

describe("Banners table: states", () => {
  it("shows the empty state with no second Add banner button", async () => {
    mockApi({ "GET /admin/session": adminSession, "GET /admin/promotions/banners": page([]) });
    renderRoutes("/promotions");
    expect(await screen.findByRole("heading", { name: "No banners yet" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Add banner" })).toHaveLength(1);
  });

  it("explains a failed load and loads again on Try loading again", async () => {
    const user = userEvent.setup();
    let attempt = 0;
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/promotions/banners": () => {
        attempt += 1;
        return attempt === 1
          ? new Response(JSON.stringify({ detail: "down" }), { status: 500, headers: { "Content-Type": "application/json" } })
          : page(ROWS);
      },
    });
    renderRoutes("/promotions");
    expect(await screen.findByRole("heading", { name: "We could not load banners." })).toBeInTheDocument();
    expect(screen.getByText("Check your internet connection and try again.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try loading again" }));
    expect(await screen.findByRole("link", { name: "Diwali offer" })).toBeInTheDocument();
  });

  it("falls back to the Banners tab for an unknown tab in the address", async () => {
    await openList({}, "/promotions?tab=nonsense");
    expect(screen.getByRole("link", { name: "Banners" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Add banner" })).toBeInTheDocument();
  });
});
