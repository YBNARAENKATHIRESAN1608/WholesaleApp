import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import { createMemoryRouter, type RouteObject } from "react-router";
import { RouterProvider } from "react-router/dom";
import { AuthProvider } from "../auth/AuthProvider";
import { ToastProvider } from "../components/Toast";
import { routes } from "../router";
import { setMatchMedia } from "./matchMedia";

export { fakeAuth, mockSupabase, resetSupabase } from "./supabaseFake";

/*
 * Shared helpers for the admin tests.
 *
 *   vi.mock("../lib/supabase", async () => (await import("../test/supabaseFake")).mockSupabase());
 *   mockApi({ "GET /admin/session": adminSession });
 *   renderRoutes("/members");
 */

/** Pick the viewport: the shell shows its drawer layout when `narrow` is true. Call before rendering. */
export function setViewport(kind: "wide" | "narrow"): void {
  setMatchMedia(kind === "narrow");
}

// ---------- API ----------

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export interface MockRequest {
  method: string;
  path: string;
  url: string;
  headers: Headers;
  body: unknown;
}

type Handler = Response | unknown | ((request: MockRequest) => Response | unknown | Promise<unknown>);

/** The answer the server gives for a signed-in admin. */
export const adminSession = { user_id: "u1", username: "owner", role: "admin" };

/**
 * Stub `fetch` by "METHOD /path" (query string ignored). A Response is returned as is, any other
 * value is sent as a 200 JSON body, a function gets the request. Unknown routes answer 404.
 */
export function mockApi(handlers: Record<string, Handler>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const key = `${method} ${url.pathname}`;
    const handler = handlers[key];
    if (handler === undefined) return jsonResponse(404, { detail: "Not found", code: "not_found" });

    let body: unknown = init?.body ?? null;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        // leave non-JSON bodies as text
      }
    }
    const request: MockRequest = {
      method,
      path: url.pathname,
      url: url.toString(),
      headers: new Headers(init?.headers),
      body,
    };
    const result = typeof handler === "function" ? await handler(request) : handler;
    return result instanceof Response ? result : jsonResponse(200, result);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// ---------- Rendering ----------

interface RenderRoutesOptions {
  /** Extra screens placed inside the signed-in shell, next to the real routes. */
  extraRoutes?: RouteObject[];
}

/** Render the real routes on a memory router with the real providers (query, auth, toasts). */
export function renderRoutes(initialPath: string, options: RenderRoutesOptions = {}) {
  const tree: RouteObject[] = routes.map((route): RouteObject => {
    if (route.path !== "/" || !options.extraRoutes || route.index) return route;
    // An extra route stands in for the real screen with the same path.
    const replaced = new Set(options.extraRoutes.map((extra) => extra.path));
    const kept = (route.children ?? []).filter((child) => !child.path || !replaced.has(child.path));
    return { ...route, index: undefined, children: [...kept, ...options.extraRoutes] };
  });
  const router = createMemoryRouter(tree, { initialEntries: [initialPath] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { router, queryClient, ...view };
}
