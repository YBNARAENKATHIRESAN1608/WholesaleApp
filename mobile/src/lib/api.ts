// API client of the member app (ported from the admin panel's api.ts, not imported).
// Every request carries the Supabase access token. A 401 triggers ONE token refresh and ONE retry;
// if the session is still refused the client tells its listeners the session is over (AuthProvider
// then runs the single endSession) and throws. The server stays the authority: nothing here
// decides what a member may see.
import Constants from "expo-constants";

import { assertOnline, configureOnline, markOffline, markOnline, OFFLINE_CODE, OFFLINE_MESSAGE } from "./online";
import { supabase } from "./supabase";

export class ApiError extends Error {
  status: number;
  code: string;
  detail: string;
  extra?: unknown;

  constructor(status: number, code: string, detail: string, extra?: unknown) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.extra = extra;
  }
}

export const DEFAULT_TIMEOUT_MS = 10_000;
const DEV_API_PORT = 8000;

/** The API address: the inlined public variable, or in development the Metro host on port 8000. */
export function apiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (configured) return configured.replace(/\/+$/, "");
  if (__DEV__) {
    const host = Constants.expoConfig?.hostUri?.split(":")[0];
    if (host) return `http://${host}:${DEV_API_PORT}`;
  }
  throw new Error(
    "Missing EXPO_PUBLIC_API_BASE_URL. Run backend/scripts/write_mobile_env.py to write mobile/.env.local, then reload the app.",
  );
}

// online.ts cannot import this module (this one imports online.ts), so it is handed what it needs.
configureOnline({
  baseUrl: apiBaseUrl,
  offlineError: () => new ApiError(0, OFFLINE_CODE, OFFLINE_MESSAGE),
});

/**
 * Why the API refused this session mid-use. `password_change_required` does not end the session: the
 * app asks the server again and opens Change password.
 */
export type SessionEndReason =
  | "session_ended"
  | "account_inactive"
  | "password_change_required"
  | "member_required";
export type SessionEndedListener = (reason: SessionEndReason) => void;

const endedListeners = new Set<SessionEndedListener>();

/** The API refused this session (401 after one refresh, or a 403 about the account). Returns an unsubscribe. */
export function onSessionEnded(listener: SessionEndedListener): () => void {
  endedListeners.add(listener);
  return () => {
    endedListeners.delete(listener);
  };
}

// A 403 with one of these codes is about the account, not the action: the app must react to it.
const ACCOUNT_REFUSALS = new Set<string>(["account_inactive", "password_change_required", "member_required"]);

function notifySessionEnded(reason: SessionEndReason): void {
  for (const listener of endedListeners) {
    try {
      listener(reason);
    } catch {
      // A failing listener must not hide the original API error from the caller.
    }
  }
}

export interface FetchOptions {
  timeoutMs?: number;
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  opts: FetchOptions = {},
): Promise<Response> {
  // A change is refused before any request while offline; reads are always tried (UI-SPEC offline).
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") assertOnline();
  return request(path, init, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, false);
}

async function send(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const { data } = await supabase.auth.getSession(); // supabase-js refreshes near expiry
  const token = data.session?.access_token;
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const url = `${apiBaseUrl()}${path}`; // a missing address is a setup error, not "offline"
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, headers, signal: controller.signal });
    markOnline(); // any answer, even an error status, proves the server can be reached
    return res;
  } catch (cause) {
    // A network failure or the 10 s timeout (abort) marks the app offline (UI-SPEC: error | Offline).
    markOffline();
    throw new ApiError(0, "network_error", "Cannot reach the server.", cause);
  } finally {
    clearTimeout(timer);
  }
}

async function request(
  path: string,
  init: RequestInit,
  timeoutMs: number,
  refreshed: boolean,
): Promise<Response> {
  const res = await send(path, init, timeoutMs);

  if (res.status === 401 && !refreshed) {
    let refreshFailed = false;
    try {
      const { error } = await supabase.auth.refreshSession();
      refreshFailed = Boolean(error);
    } catch {
      refreshFailed = true;
    }
    if (!refreshFailed) return request(path, init, timeoutMs, true);
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: unknown; detail?: unknown };
    const code = typeof body.code === "string" ? body.code : `http_${res.status}`;
    const detail = typeof body.detail === "string" ? body.detail : "Request failed";
    if (res.status === 401) notifySessionEnded("session_ended");
    else if (res.status === 403 && ACCOUNT_REFUSALS.has(code)) notifySessionEnded(code as SessionEndReason);
    throw new ApiError(res.status, code, detail, body);
  }
  return res;
}

export async function apiJson<T>(path: string, init?: RequestInit, opts?: FetchOptions): Promise<T> {
  const res = await apiFetch(path, init, opts);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const COPY = {
  network: "Cannot reach the server. Check your internet connection and try again.",
  server: "Something went wrong on our side. Nothing was changed. Try again in a moment.",
  tooFast: "You are doing that too fast. Wait a minute and try again.",
  sessionEnded: "Your session ended. Please log in again.",
  generic: "Something went wrong. Nothing was changed. Try again in a moment.",
  offline: OFFLINE_MESSAGE,
} as const;

/** The shop's wording for an error from the API client (UI-SPEC "Error" rows). */
export function errorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return COPY.generic;
  if (err.code === OFFLINE_CODE) return COPY.offline;
  if (err.status === 0 || err.code === "network_error") return COPY.network;
  if (err.status === 429) return COPY.tooFast;
  if (err.status >= 500) return COPY.server;
  if (err.status === 401) return COPY.sessionEnded;
  return COPY.generic;
}
