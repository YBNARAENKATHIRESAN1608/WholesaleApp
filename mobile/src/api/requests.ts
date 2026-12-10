// Account requests from the phone (AUTH-08, D-13). A new shop asks for an account with the username
// and password it chose, then checks whether the shop accepted it. These two calls are PUBLIC: the
// member is not signed in, so no session token is ever attached (T-03-83). The only secret kept on
// the phone is the status token the server hands back, and it lives in secure storage (T-03-81).
// The chosen password is sent once and never stored anywhere (T-03-82).
import { ApiError, DEFAULT_TIMEOUT_MS, apiBaseUrl } from "../lib/api";
import { assertOnline, markOffline, markOnline } from "../lib/online";
import { chunkedSecureStorage } from "../lib/secureStorage";

export const TOKEN_KEY = "wholesale.request.token";
export const FORM_KEY = "wholesale.request.form";
export const STATUS_TOKEN_HEADER = "X-Status-Token";
export const IDEMPOTENCY_HEADER = "Idempotency-Key";
/** Sending a request waits on the account service before the database, so it gets longer than the usual 10 s. */
export const SUBMIT_TIMEOUT_MS = 30_000;

/** What is saved on the phone for "Apply again": every field except the passwords. */
export interface SavedRequestForm {
  business_name: string;
  contact_name: string;
  phone: string;
  email: string;
  gstin: string | null;
  address: string;
  state_code: string;
  username: string;
}

/** The body of POST /account-requests: the saved fields, the password, and the honeypot. */
export interface RequestSubmission extends SavedRequestForm {
  password: string;
  /** Honeypot. People never fill it in, so the app always sends "". */
  website: string;
}

export type RequestState = "pending" | "approved" | "rejected";

export interface RequestStatus {
  status: RequestState;
  reason: string | null;
}

/** "no-token": nothing saved on this phone. "unknown": the server does not know the token (now cleared). */
export type StatusResult = RequestStatus | "no-token" | "unknown";

/** One small public call: its own timeout, the same offline bookkeeping as the signed-in client. */
async function publicFetch(path: string, init: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const url = `${apiBaseUrl()}${path}`; // a missing address is a setup error, not "offline"
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: controller.signal });
    markOnline(); // any answer, even an error status, proves the server can be reached
  } catch (cause) {
    markOffline();
    throw new ApiError(0, "network_error", "Cannot reach the server.", cause);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: unknown; detail?: unknown };
    const code = typeof body.code === "string" ? body.code : `http_${res.status}`;
    const detail = typeof body.detail === "string" ? body.detail : "Request failed";
    throw new ApiError(res.status, code, detail, body);
  }
  return res;
}

export async function getSavedToken(): Promise<string | null> {
  try {
    return await chunkedSecureStorage.getItem(TOKEN_KEY);
  } catch {
    return null; // an unreadable store counts as "no request"
  }
}

export async function getSavedForm(): Promise<SavedRequestForm | null> {
  try {
    const raw = await chunkedSecureStorage.getItem(FORM_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Record<keyof SavedRequestForm, unknown>>;
    const text = (field: keyof SavedRequestForm): string => (typeof value[field] === "string" ? (value[field] as string) : "");
    return {
      business_name: text("business_name"),
      contact_name: text("contact_name"),
      phone: text("phone"),
      email: text("email"),
      gstin: typeof value.gstin === "string" && value.gstin !== "" ? value.gstin : null,
      address: text("address"),
      state_code: text("state_code"),
      username: text("username"),
    };
  } catch {
    return null;
  }
}

/** Forget the request on this phone: the status token and the saved form. */
export async function clearRequest(): Promise<void> {
  await Promise.allSettled([chunkedSecureStorage.removeItem(TOKEN_KEY), chunkedSecureStorage.removeItem(FORM_KEY)]);
}

/**
 * Send the request. Refused before any call while offline. After a 201 the token is stored FIRST,
 * then the form without its passwords. Server refusals reach the caller as an ApiError.
 *
 * `idempotencyKey` is one random key per form submission, repeated on every retry until a 201
 * (WR-03). If an earlier attempt reached the server but its answer was lost, the retry gets a new
 * status token for that same request instead of "That username is already taken".
 */
export async function submitRequest(form: RequestSubmission, idempotencyKey: string): Promise<void> {
  assertOnline();
  const res = await publicFetch(
    "/account-requests",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        [IDEMPOTENCY_HEADER]: idempotencyKey,
      },
      body: JSON.stringify({
        business_name: form.business_name,
        contact_name: form.contact_name,
        phone: form.phone,
        email: form.email,
        gstin: form.gstin,
        address: form.address,
        state_code: form.state_code,
        username: form.username,
        password: form.password,
        website: form.website,
      }),
    },
    SUBMIT_TIMEOUT_MS,
  );
  const created = (await res.json()) as { status?: unknown; token?: unknown };
  if (typeof created.token !== "string" || created.token === "") {
    throw new ApiError(res.status, "bad_response", "The server did not send a status token.");
  }
  await chunkedSecureStorage.setItem(TOKEN_KEY, created.token);
  const saved: SavedRequestForm = {
    business_name: form.business_name,
    contact_name: form.contact_name,
    phone: form.phone,
    email: form.email,
    gstin: form.gstin,
    address: form.address,
    state_code: form.state_code,
    username: form.username,
  };
  await chunkedSecureStorage.setItem(FORM_KEY, JSON.stringify(saved));
}

/**
 * Ask where the request stands. A 401 means the server does not know this token: it is removed from
 * the phone and "unknown" is returned. Any other failure (network, 5xx, 429) is thrown to the screen.
 */
export async function fetchRequestStatus(): Promise<StatusResult> {
  const token = await getSavedToken();
  if (!token) return "no-token";
  try {
    const res = await publicFetch("/account-requests/status", {
      method: "GET",
      headers: { [STATUS_TOKEN_HEADER]: token, Accept: "application/json" },
    });
    const body = (await res.json()) as { status?: unknown; reason?: unknown };
    if (body.status !== "pending" && body.status !== "approved" && body.status !== "rejected") {
      throw new ApiError(res.status, "bad_response", "The server sent a status we do not know.");
    }
    return { status: body.status, reason: typeof body.reason === "string" && body.reason.trim() !== "" ? body.reason : null };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await clearRequest();
      return "unknown";
    }
    throw error;
  }
}
