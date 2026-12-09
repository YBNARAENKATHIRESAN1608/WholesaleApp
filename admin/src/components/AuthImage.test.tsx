import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, mockApi, resetSupabase } from "../test/utils";
import { AuthImage } from "./AuthImage";

vi.mock("../lib/supabase", async () => (await import("../test/supabaseFake")).mockSupabase());

const ID = "11111111-2222-3333-4444-555555555555";

const createObjectURL = vi.fn();
const revokeObjectURL = vi.fn();

beforeEach(() => {
  resetSupabase(true);
  let counter = 0;
  createObjectURL.mockReset().mockImplementation(() => `blob:photo-${++counter}`);
  revokeObjectURL.mockReset();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderImage(ui: React.ReactNode, client = new QueryClient()) {
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

/** The real <img>: the placeholder also has role "img" while the photo loads, so wait for the tag. */
async function findPhoto(name: string): Promise<HTMLElement> {
  return waitFor(() => {
    const image = screen.getByRole("img", { name });
    expect(image.tagName).toBe("IMG");
    return image;
  });
}

const photo = () =>
  new Response(new Blob(["webp"], { type: "image/webp" }), {
    status: 200,
    headers: { "Content-Type": "image/webp" },
  });

describe("AuthImage", () => {
  it("fetches the photo with the Bearer token and shows it from an object URL", async () => {
    const fetchMock = mockApi({ [`GET /media/${ID}/thumb`]: photo });
    renderImage(<AuthImage imageId={ID} size="thumb" alt="Atta photo" px={48} />);

    const image = await findPhoto("Atta photo");
    expect(image).toHaveAttribute("src", "blob:photo-1");
    expect(image).toHaveStyle({ width: "48px", height: "48px" });
    const [, init] = fetchMock.mock.calls[0];
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer tok");
    expect(fetchMock.mock.calls[0][0]).toBe(`http://api.test/media/${ID}/thumb`);
  });

  it("revokes the object URL when it unmounts", async () => {
    mockApi({ [`GET /media/${ID}/thumb`]: photo });
    const view = renderImage(<AuthImage imageId={ID} size="thumb" alt="Atta photo" px={48} />);
    await findPhoto("Atta photo");
    expect(revokeObjectURL).not.toHaveBeenCalled();

    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:photo-1");
  });

  it("caches the Blob per image but gives each instance its own object URL", async () => {
    const fetchMock = mockApi({ [`GET /media/${ID}/thumb`]: photo });
    const client = new QueryClient();
    renderImage(
      <>
        <AuthImage imageId={ID} size="thumb" alt="First" px={48} />
        <AuthImage imageId={ID} size="thumb" alt="Second" px={48} />
      </>,
      client,
    );

    const first = await findPhoto("First");
    const second = await findPhoto("Second");
    expect(first.getAttribute("src")).not.toBe(second.getAttribute("src"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows a spinner on the placeholder while the photo loads", async () => {
    mockApi({ [`GET /media/${ID}/thumb`]: () => new Promise(() => {}) });
    const { container } = renderImage(
      <AuthImage imageId={ID} size="thumb" alt="Atta photo" icon="🌾" px={48} />,
    );

    await waitFor(() => expect(container.querySelector(".spinner")).toBeInTheDocument());
    expect(screen.getByRole("img", { name: "Atta photo" })).toHaveAttribute("aria-busy", "true");
  });

  it("falls back to the emoji placeholder when the photo is missing (404)", async () => {
    mockApi({ [`GET /media/${ID}/thumb`]: () => jsonResponse(404, { detail: "Not found", code: "not_found" }) });
    const { container } = renderImage(
      <AuthImage imageId={ID} size="thumb" alt="Atta photo" icon="🌾" px={112} />,
    );

    await waitFor(() => expect(screen.getByText("🌾")).toBeInTheDocument());
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".spinner")).toBeNull();
    expect(screen.getByRole("img", { name: "Atta photo" })).toHaveStyle({ width: "112px", height: "112px" });
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("shows the emoji, or the neutral image icon, with no photo and makes no request", () => {
    const fetchMock = mockApi({});
    const { container, rerender } = renderImage(
      <AuthImage imageId={null} size="thumb" alt="" icon="🍚" px={48} />,
    );
    expect(screen.getByText("🍚")).toBeInTheDocument();
    expect(container.querySelector(".auth-image-placeholder")).toHaveAttribute("aria-hidden", "true");

    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AuthImage imageId={null} size="thumb" alt="" px={48} />
      </QueryClientProvider>,
    );
    expect(container.querySelector("svg.icon")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
