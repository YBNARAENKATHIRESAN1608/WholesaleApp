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
import type { ProductDetailAdminOut, ProductImageOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

function image(n: number): ProductImageOut {
  return { id: `i${n}`, thumb_url: `/media/i${n}/thumb`, full_url: `/media/i${n}/full`, sort_order: n - 1 };
}

function product(count: number): ProductDetailAdminOut {
  return {
    id: "p9",
    sku: "ATTA-5",
    name: "Whole wheat atta 5 kg",
    category_id: "c1",
    category_name: "Flour",
    parent_category_name: "Grains",
    unit: "pack",
    pack_size: null,
    icon: "🌾",
    price: "1234.50",
    mrp: null,
    gst_rate: "5.00",
    moq: 10,
    qty_step: 5,
    stock_qty: 40,
    stock_status: "in_stock",
    is_active: true,
    thumb_url: count > 0 ? "/media/i1/thumb" : null,
    updated_at: "2026-12-09T11:00:00Z",
    description: null,
    hsn_code: null,
    images: Array.from({ length: count }, (_, index) => image(index + 1)),
  };
}

const jpeg = (name: string) => new File(["x"], name, { type: "image/jpeg" });

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

type Handlers = Record<string, Parameters<typeof mockApi>[0][string]>;

/** The API for /products/p9 with `count` photos. Extra handlers replace or add routes. */
function serve(count: number, extra: Handlers = {}) {
  return mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/categories": [],
    "GET /admin/settings": { low_stock_threshold: 10 },
    "GET /admin/products": { items: [], page: 1, page_size: 25, total: 0 },
    "GET /admin/products/p9": product(count),
    "GET /admin/products/p9/stock-movements": { items: [], page: 1, page_size: 10, total: 0 },
    ...extra,
  });
}

const card = async () => within(await screen.findByRole("region", { name: "Photos" }));

/** Photo ids in the order the tiles are shown. */
const order = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-action="earlier"]')).map((button) => button.dataset.photoId);

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe("Photos card", () => {
  it("with no photos shows a placeholder tile, the way to add one, and 0 of 5", async () => {
    serve(0);
    renderRoutes("/products/p9");
    const photos = await card();

    expect(await photos.findByText("No photos yet. Retailers see a placeholder until you add one.")).toBeInTheDocument();
    expect(photos.getByText("0 of 5 photos")).toBeInTheDocument();
    expect(photos.getByLabelText("Add photo")).toBeInTheDocument();
    expect(photos.queryByText("Main photo")).not.toBeInTheDocument();
    expect(photos.getByText("🌾")).toBeInTheDocument();
    expect(
      photos.getByText("JPEG, PNG or WebP, up to 8 MB each. The first photo is the main one retailers see."),
    ).toBeInTheDocument();
  });

  it("with three photos marks the first as the main one and disables the moves at the ends", async () => {
    serve(3);
    renderRoutes("/products/p9");
    const photos = await card();

    await photos.findByRole("button", { name: "Remove photo 3" });
    expect(photos.getAllByText("Main photo")).toHaveLength(1);
    expect(photos.getByText("3 of 5 photos")).toBeInTheDocument();
    expect(photos.getByRole("button", { name: "Move photo 1 earlier" })).toBeDisabled();
    expect(photos.getByRole("button", { name: "Move photo 1 later" })).toBeEnabled();
    expect(photos.getByRole("button", { name: "Move photo 2 earlier" })).toBeEnabled();
    expect(photos.getByRole("button", { name: "Move photo 3 later" })).toBeDisabled();
    expect(photos.getByLabelText("Add photo")).toBeInTheDocument();
  });

  it("with five photos replaces the Add tile with a note", async () => {
    serve(5);
    renderRoutes("/products/p9");
    const photos = await card();

    expect(await photos.findByText("You have added the maximum of 5 photos.")).toBeInTheDocument();
    expect(photos.getByText("5 of 5 photos")).toBeInTheDocument();
    expect(photos.queryByLabelText("Add photo")).not.toBeInTheDocument();
  });

  it("shows the placeholder with a spinner while a photo loads, and keeps it if the photo fails", async () => {
    serve(2, { "GET /media/i1/thumb": () => new Promise(() => undefined) });
    renderRoutes("/products/p9");
    const photos = await card();

    const loading = await photos.findByRole("img", { name: "Photo 1" });
    expect(loading).toHaveClass("auth-image-placeholder");
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(loading.querySelector(".spinner")).not.toBeNull();

    // i2 answers 404: no photo to show, so the placeholder stays, without a spinner.
    const failed = photos.getByRole("img", { name: "Photo 2" });
    await waitFor(() => expect(failed).not.toHaveAttribute("aria-busy"));
    expect(failed).toHaveClass("auth-image-placeholder");
    expect(failed.querySelector(".spinner")).toBeNull();
  });

  describe("adding photos", () => {
    function uploads() {
      const posts: MockRequest[] = [];
      let active = 0;
      let overlapped = false;
      let id = 0;
      const handler = async (request: MockRequest) => {
        active += 1;
        if (active > 1) overlapped = true;
        posts.push(request);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        id += 1;
        return jsonResponse(201, image(id));
      };
      return { posts, handler, overlapped: () => overlapped };
    }

    it("uploads three chosen photos one at a time, each with its own type, showing Uploading… on the active tile", async () => {
      const gate = deferred();
      const posts: MockRequest[] = [];
      let n = 0;
      serve(0, {
        "POST /admin/products/p9/images": async (request: MockRequest) => {
          posts.push(request);
          if (posts.length === 1) await gate.promise;
          n += 1;
          return jsonResponse(201, image(n));
        },
      });
      const user = userEvent.setup();
      renderRoutes("/products/p9");
      const photos = await card();

      const files = [
        new File(["a"], "a.jpg", { type: "image/jpeg" }),
        new File(["b"], "b.png", { type: "image/png" }),
        new File(["c"], "c.webp", { type: "image/webp" }),
      ];
      await user.upload(await photos.findByLabelText("Add photo"), files);

      expect(await photos.findByText("Uploading…")).toBeInTheDocument();
      expect(posts).toHaveLength(1); // the second waits for the first
      expect(photos.getByLabelText("Add photo")).toBeDisabled();
      gate.release();

      await waitFor(() => expect(posts).toHaveLength(3));
      await waitFor(() => expect(photos.getByText("3 of 5 photos")).toBeInTheDocument());
      expect(posts.map((post) => post.headers.get("Content-Type"))).toEqual(["image/jpeg", "image/png", "image/webp"]);
      expect(posts.map((post) => (post.body as File).name)).toEqual(["a.jpg", "b.png", "c.webp"]);
      expect(photos.queryByText("Uploading…")).not.toBeInTheDocument();
      expect(screen.getAllByText("Photo added.")).toHaveLength(3);
      expect(photos.getAllByText("Main photo")).toHaveLength(1);
    });

    it("never has two uploads in flight at once", async () => {
      const { posts, handler, overlapped } = uploads();
      serve(0, { "POST /admin/products/p9/images": handler });
      const user = userEvent.setup();
      renderRoutes("/products/p9");
      const photos = await card();
      await user.upload(await photos.findByLabelText("Add photo"), [jpeg("a.jpg"), jpeg("b.jpg"), jpeg("c.jpg")]);
      await waitFor(() => expect(posts).toHaveLength(3));
      await waitFor(() => expect(photos.queryByText("Uploading…")).not.toBeInTheDocument());
      expect(overlapped()).toBe(false);
    });

    it("with 2 photos and 5 chosen uploads 3 and warns about the other 2", async () => {
      const posts: MockRequest[] = [];
      serve(2, {
        "POST /admin/products/p9/images": (request: MockRequest) => {
          posts.push(request);
          return jsonResponse(201, image(2 + posts.length));
        },
      });
      const user = userEvent.setup();
      renderRoutes("/products/p9");
      const photos = await card();
      await photos.findByRole("button", { name: "Remove photo 2" });

      await user.upload(
        photos.getByLabelText("Add photo"),
        ["1", "2", "3", "4", "5"].map((n) => jpeg(`${n}.jpg`)),
      );

      expect(await screen.findByText("2 photos were not added. A product can have up to 5.")).toBeInTheDocument();
      await waitFor(() => expect(photos.getByText("5 of 5 photos")).toBeInTheDocument());
      expect(posts).toHaveLength(3);
      expect(photos.getByText("You have added the maximum of 5 photos.")).toBeInTheDocument();
    });

    it("refuses a GIF and a 9 MB photo in the browser with a message each, and uploads the others", async () => {
      const posts: MockRequest[] = [];
      serve(0, {
        "POST /admin/products/p9/images": (request: MockRequest) => {
          posts.push(request);
          return jsonResponse(201, image(1));
        },
      });
      const user = userEvent.setup({ applyAccept: false });
      renderRoutes("/products/p9");
      const photos = await card();

      const huge = jpeg("huge.jpg");
      Object.defineProperty(huge, "size", { value: 9 * 1024 * 1024 });
      await user.upload(await photos.findByLabelText("Add photo"), [
        new File(["g"], "fun.gif", { type: "image/gif" }),
        jpeg("good.jpg"),
        huge,
      ]);

      const alert = await photos.findByRole("alert");
      expect(alert).toHaveTextContent("fun.gif is not a JPEG, PNG or WebP photo.");
      expect(alert).toHaveTextContent("huge.jpg is larger than 8 MB. Choose a smaller photo.");
      await waitFor(() => expect(posts).toHaveLength(1));
      expect((posts[0].body as File).name).toBe("good.jpg");
      await waitFor(() => expect(photos.getByText("1 of 5 photos")).toBeInTheDocument());
    });

    it.each([
      ["415", jsonResponse(415, { detail: "Upload a JPEG, PNG or WebP photo", code: "unsupported_image" }), "a.jpg is not a JPEG, PNG or WebP photo."],
      ["413", jsonResponse(413, { detail: "too big", code: "image_too_large" }), "a.jpg is larger than 8 MB. Choose a smaller photo."],
      ["409", jsonResponse(409, { detail: "full", code: "too_many_images" }), "A product can have up to 5 photos."],
    ])("shows the same message when the server answers %s, and the next file still goes up", async (_status, refusal, message) => {
      const posts: MockRequest[] = [];
      serve(0, {
        "POST /admin/products/p9/images": (request: MockRequest) => {
          posts.push(request);
          return posts.length === 1 ? refusal : jsonResponse(201, image(1));
        },
      });
      const user = userEvent.setup();
      renderRoutes("/products/p9");
      const photos = await card();
      await user.upload(await photos.findByLabelText("Add photo"), [jpeg("a.jpg"), jpeg("b.jpg")]);

      expect(await photos.findByRole("alert")).toHaveTextContent(message);
      await waitFor(() => expect(posts).toHaveLength(2));
      await waitFor(() => expect(photos.getByText("1 of 5 photos")).toBeInTheDocument());
    });

    it("says the server could not be reached when the network fails", async () => {
      serve(0, {
        "POST /admin/products/p9/images": () => {
          throw new TypeError("Failed to fetch");
        },
      });
      const user = userEvent.setup();
      renderRoutes("/products/p9");
      const photos = await card();
      await user.upload(await photos.findByLabelText("Add photo"), jpeg("a.jpg"));

      expect(await photos.findByRole("alert")).toHaveTextContent(
        "a.jpg was not added. Cannot reach the server. Check your internet connection and try again.",
      );
      expect(photos.getByText("0 of 5 photos")).toBeInTheDocument();
    });
  });

  describe("moving photos", () => {
    it("moves a photo earlier, saves the order, announces it and keeps the keyboard on the moved photo", async () => {
      let put: MockRequest | undefined;
      serve(3, {
        "PUT /admin/products/p9/images/order": (request: MockRequest) => {
          put = request;
          return [
            { ...image(2), sort_order: 0 },
            { ...image(1), sort_order: 1 },
            { ...image(3), sort_order: 2 },
          ];
        },
      });
      const user = userEvent.setup();
      renderRoutes("/products/p9");
      const photos = await card();
      await photos.findByRole("button", { name: "Remove photo 3" });

      await user.click(photos.getByRole("button", { name: "Move photo 2 earlier" }));

      await waitFor(() => expect(put?.body).toEqual({ image_ids: ["i2", "i1", "i3"] }));
      expect(order()).toEqual(["i2", "i1", "i3"]);
      expect(await photos.findByText("Photo moved to position 1 of 3")).toBeInTheDocument();
      // The moved photo now leads, so its "earlier" button is disabled and focus moved to its twin.
      expect(photos.getByRole("button", { name: "Move photo 1 later" })).toHaveFocus();
    });

    it("puts the order back and shows an error when the server does not accept the move", async () => {
      serve(3, {
        "PUT /admin/products/p9/images/order": jsonResponse(500, { detail: "boom" }),
      });
      const user = userEvent.setup();
      renderRoutes("/products/p9");
      const photos = await card();
      await photos.findByRole("button", { name: "Remove photo 3" });

      await user.click(photos.getByRole("button", { name: "Move photo 3 earlier" }));

      expect(
        await screen.findByText("We could not save the new photo order. Nothing was changed. Try again in a moment."),
      ).toBeInTheDocument();
      expect(order()).toEqual(["i1", "i2", "i3"]);
      expect(photos.queryByText(/Photo moved to position/)).not.toBeInTheDocument();
    });
  });

  describe("removing a photo", () => {
    it("asks first, with Keep photo focused, and deletes the photo once confirmed", async () => {
      const deleted: string[] = [];
      serve(3, {
        "DELETE /admin/products/p9/images/i2": () => {
          deleted.push("i2");
          return new Response(null, { status: 204 });
        },
      });
      const user = userEvent.setup();
      renderRoutes("/products/p9");
      const photos = await card();
      await photos.findByRole("button", { name: "Remove photo 3" });

      await user.click(photos.getByRole("button", { name: "Remove photo 2" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Remove this photo?" }));
      expect(dialog.getByText("It will be deleted from this product. This cannot be undone.")).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "Keep photo" })).toHaveFocus();
      expect(deleted).toHaveLength(0);

      await user.click(dialog.getByRole("button", { name: "Remove photo" }));

      expect(await screen.findByText("Photo removed.")).toBeInTheDocument();
      expect(deleted).toEqual(["i2"]);
      await waitFor(() => expect(order()).toEqual(["i1", "i3"]));
      expect(photos.getByText("2 of 5 photos")).toBeInTheDocument();
    });

    it("keeps the photo when the owner chooses Keep photo", async () => {
      const deleted: string[] = [];
      serve(2, {
        "DELETE /admin/products/p9/images/i1": () => {
          deleted.push("i1");
          return new Response(null, { status: 204 });
        },
      });
      const user = userEvent.setup();
      renderRoutes("/products/p9");
      const photos = await card();
      await photos.findByRole("button", { name: "Remove photo 2" });

      await user.click(photos.getByRole("button", { name: "Remove photo 1" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Remove this photo?" }));
      await user.click(dialog.getByRole("button", { name: "Keep photo" }));

      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Remove this photo?" })).not.toBeInTheDocument());
      expect(deleted).toHaveLength(0);
      expect(order()).toEqual(["i1", "i2"]);
    });
  });
});
