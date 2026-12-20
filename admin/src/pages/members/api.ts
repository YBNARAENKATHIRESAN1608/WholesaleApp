import type { QueryClient } from "@tanstack/react-query";
import { apiJson } from "../../lib/api";
import { sameVersion } from "../../lib/version";

export type MemberRole = "member" | "admin";

/** One account, as the server sends it (Plan 02-02). */
export interface MemberOut {
  id: string;
  username: string;
  role: MemberRole;
  business_name: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  state: string | null;
  state_code: string | null;
  is_active: boolean;
  must_change_password: boolean;
  credit_allowed: boolean;
  created_at: string;
  updated_at: string;
}

/** The shape of every paged list answer. */
export interface Page<T> {
  items: T[];
  page: number;
  page_size: number;
  total: number;
}

export type MemberSort =
  | "username"
  | "-username"
  | "business_name"
  | "-business_name"
  | "created_at"
  | "-created_at";

export interface MemberListParams {
  q?: string;
  role?: MemberRole;
  is_active?: boolean;
  sort?: MemberSort;
  page?: number;
  page_size?: number;
}

/** Filter values come from the address bar; the server validates them again (T-02-53). */
export function listMembers(params: MemberListParams): Promise<Page<MemberOut>> {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.role) search.set("role", params.role);
  if (params.is_active !== undefined) search.set("is_active", String(params.is_active));
  if (params.sort) search.set("sort", params.sort);
  if (params.page) search.set("page", String(params.page));
  if (params.page_size) search.set("page_size", String(params.page_size));
  const query = search.toString();
  return apiJson<Page<MemberOut>>(`/admin/members${query ? `?${query}` : ""}`);
}

export function getMember(id: string): Promise<MemberOut> {
  return apiJson<MemberOut>(`/admin/members/${encodeURIComponent(id)}`);
}

/** Query keys: the list key carries its params so each filter, sort and page is cached on its own. */
export const memberKeys = {
  list: (params: MemberListParams) => ["members", params] as const,
  one: (id: string) => ["member", id] as const,
};

// ---------- Writes (Plan 02-11) ----------

export interface MemberFields {
  business_name?: string | null;
  contact_name?: string | null;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  address?: string | null;
  state_code?: string | null;
}

export interface MemberCreateBody extends MemberFields {
  username: string;
  role: MemberRole;
}

export interface MemberUpdateBody extends MemberFields {
  role?: MemberRole;
  expected_updated_at?: string;
}

function send(method: "POST" | "PATCH", body?: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

/*
 * createMember and resetPassword return a temporary password. They are plain async calls on
 * purpose: a useMutation would keep the result in the mutation cache (T-02-39). The caller holds
 * the password in component state only, until the one-time dialog is closed.
 */
export function createMember(
  body: MemberCreateBody,
): Promise<{ member: MemberOut; temporary_password: string }> {
  return apiJson("/admin/members", send("POST", body));
}

export function updateMember(id: string, body: MemberUpdateBody): Promise<MemberOut> {
  return apiJson(`/admin/members/${encodeURIComponent(id)}`, send("PATCH", body));
}

/** A reset sets "must change password", which moves the account's version on (T-02-43). */
export interface PasswordResetOut {
  temporary_password: string;
  previous_updated_at: string;
  updated_at: string;
}

export function resetPassword(id: string): Promise<PasswordResetOut> {
  return apiJson(`/admin/members/${encodeURIComponent(id)}/reset-password`, send("POST"));
}

/**
 * Show a password reset on the open account without fetching it again. Only the versions and the
 * flag go into the cache, never the password (T-02-39). The cached version moves on only when the
 * version before the reset is the one it holds (T-02-43).
 */
export function putPasswordReset(
  client: QueryClient,
  id: string,
  versions: { previous_updated_at: string; updated_at: string },
): void {
  client.setQueryData<MemberOut>(memberKeys.one(id), (old) =>
    old && sameVersion(old.updated_at, versions.previous_updated_at)
      ? { ...old, must_change_password: true, updated_at: versions.updated_at }
      : old,
  );
}

/** The account after an access change, and its version just before the change (T-02-43). */
export interface MemberChangedOut {
  member: MemberOut;
  warning?: string | null;
  previous_updated_at: string;
}

export function deactivateMember(id: string): Promise<MemberChangedOut> {
  return apiJson(`/admin/members/${encodeURIComponent(id)}/deactivate`, send("POST"));
}

export function activateMember(id: string): Promise<MemberChangedOut> {
  return apiJson(`/admin/members/${encodeURIComponent(id)}/activate`, send("POST"));
}

/**
 * Show an access change on the open account without fetching it again. The cached account takes
 * the server's row only when the version before the change is the one it holds; otherwise only
 * `is_active` changes and the old version stays, so a later save gets its 409 (T-02-43).
 */
export function putMemberChange(client: QueryClient, result: MemberChangedOut): void {
  client.setQueryData<MemberOut>(memberKeys.one(result.member.id), (old) => {
    if (!old) return result.member;
    return sameVersion(old.updated_at, result.previous_updated_at)
      ? result.member
      : { ...old, is_active: result.member.is_active };
  });
}

/** Switch "pay later on credit" on or off for a member. The server answers with the account (PAY-04, D-07). */
export function setMemberCredit(id: string, value: boolean): Promise<MemberOut> {
  return apiJson<MemberOut>(
    `/admin/members/${encodeURIComponent(id)}/credit`,
    send("PATCH", { credit_allowed: value }),
  );
}

/** After any account change, refresh every cached list and the changed account itself. */
export function invalidateMembers(client: QueryClient, id?: string): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: ["members"] }),
    id ? client.invalidateQueries({ queryKey: memberKeys.one(id) }) : Promise.resolve(),
  ]);
}
