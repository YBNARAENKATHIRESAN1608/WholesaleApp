import { supabase } from "./supabase";

export class ApiError extends Error {
  status: number;
  code: string;
  body: unknown;

  constructor(status: number, code: string, message: string, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

const expiredListeners = new Set<() => void>();

/** Called when the API still answers 401 after one token refresh. Returns an unsubscribe. */
export function onSessionExpired(listener: () => void): () => void {
  expiredListeners.add(listener);
  return () => {
    expiredListeners.delete(listener);
  };
}

function baseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  retried = false,
): Promise<Response> {
  const { data } = await supabase.auth.getSession(); // supabase-js refreshes near expiry
  const token = data.session?.access_token;
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, { ...init, headers });
  } catch (cause) {
    throw new ApiError(0, "network_error", "Cannot reach the server.", cause);
  }

  if (res.status === 401 && !retried) {
    const { error } = await supabase.auth.refreshSession();
    if (!error) return apiFetch(path, init, true);
  }

  if (res.status === 401) {
    await supabase.auth.signOut({ scope: "local" });
    expiredListeners.forEach((listener) => listener());
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: unknown; detail?: unknown };
    throw new ApiError(
      res.status,
      typeof body.code === "string" ? body.code : `http_${res.status}`,
      typeof body.detail === "string" ? body.detail : "Request failed",
      body,
    );
  }
  return res;
}

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
