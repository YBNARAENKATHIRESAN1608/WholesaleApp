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
        rows[0] = banner({ id: "b1", title: rows[0].title, updated_at: "2026-12-09T10:05:00Z" });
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
    expect(calls).toEqual(["POST", "PUT"]);
    expect(requests[0].body).toMatchObject({ title: "Diwali offer", link_type: "none", is_active: true });
    expect(requests[1].headers.get("Content-Type")).toBe("image/png");
    expect(await screen.findByText("Banner saved.")).toBeInTheDocument();

    const table = await screen.findByRole("region", { name: "Banners table" });
    const row = (await within(table).findByRole("link", { name: "Diwali offer" })).closest("tr")!;
    expect(within(row).getByText("Live")).toBeInTheDocument();
  });
});
