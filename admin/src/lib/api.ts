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

/**
 * Called when the API still answers 401 after one token refresh. `retry` repeats the failed
 * request once with a fresh session. Resolve `true` when the listener handled the expiry itself
 * (it signed the admin in again and `retry` ran); resolve `false` when it did not, and the caller
 * then gets the normal 401 error. A rejection (for example from `retry`) is passed on to the caller.
 */
export type SessionExpiredListener = (retry: () => Promise<void>) => boolean | Promise<boolean>;

const expiredListeners = new Set<SessionExpiredListener>();

/** Returns an unsubscribe. */
export function onSessionExpired(listener: SessionExpiredListener): () => void {
  expiredListeners.add(listener);
  return () => {
    expiredListeners.delete(listener);
  };
}

/** A 403 that is about the account, not the action: the panel must react to it (sign in again, change password). */
export type AccessRefusal = "password_change_required" | "account_inactive" | "admin_required";
export type AccessRefusedListener = (code: AccessRefusal) => void;

const ACCESS_REFUSALS = new Set<string>(["password_change_required", "account_inactive", "admin_required"]);
const refusedListeners = new Set<AccessRefusedListener>();

/** Called when any request answers 403 with an AccessRefusal code. Returns an unsubscribe. */
export function onAccessRefused(listener: AccessRefusedListener): () => void {
  refusedListeners.add(listener);
  return () => {
    refusedListeners.delete(listener);
  };
}

function baseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return request(path, init, { refreshed: false, reauthed: false });
}

interface Attempt {
  /** The one token refresh has already been tried. */
  refreshed: boolean;
  /** The admin has already signed in again for this request: a 401 now is an ordinary error. */
  reauthed: boolean;
}

async function request(path: string, init: RequestInit, attempt: Attempt): Promise<Response> {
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

  if (res.status === 401 && !attempt.refreshed) {
    const { error } = await supabase.auth.refreshSession();
    if (!error) return request(path, init, { ...attempt, refreshed: true });
  }

  if (res.status === 401 && !attempt.reauthed) {
    // The session is over. A listener may keep the page (a form with unsaved edits) and ask the
    // admin to sign in again; the save is then repeated exactly once. Otherwise it ends the session.
    let retried: Response | undefined;
    const retry = async () => {
      retried = await request(path, init, { refreshed: true, reauthed: true });
    };
    let handled = false;
    for (const listener of expiredListeners) {
      if (await listener(retry)) handled = true;
    }
    if (handled && retried) return retried;
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: unknown; detail?: unknown };
    const code = typeof body.code === "string" ? body.code : `http_${res.status}`;
    if (res.status === 403 && ACCESS_REFUSALS.has(code)) {
      for (const listener of refusedListeners) {
        try {
          listener(code as AccessRefusal);
        } catch {
          // A failing listener must not hide the original API error from the caller.
        }
      }
    }
    throw new ApiError(
      res.status,
      code,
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
