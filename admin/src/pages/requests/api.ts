import type { QueryClient } from "@tanstack/react-query";
import { apiJson } from "../../lib/api";
import { countersKey } from "../../lib/counters";
import type { Page } from "../members/api";

/** The server says "approved"; the panel says "Accepted". */
export type RequestStatusValue = "pending" | "approved" | "rejected";

export const REQUEST_STATUS_LABEL: Record<RequestStatusValue, string> = {
  pending: "Pending",
  approved: "Accepted",
  rejected: "Rejected",
};

/** One row of the admin requests list (Plan 03-06). */
export interface AccountRequestRow {
  id: string;
  business_name: string;
  contact_name: string;
  phone: string;
  email: string;
  username: string;
  status: RequestStatusValue;
  requested_at: string;
  decided_at: string | null;
}

/** Everything the retailer sent. The server never returns a password or a status token. */
export interface AccountRequestOut extends AccountRequestRow {
  gstin: string | null;
  address: string;
  state: string;
  state_code: string;
  reject_reason: string | null;
  decided_by_username: string | null;
  /** Plain warnings: the same mobile, e-mail or GSTIN is already used by a member or another request. */
  possible_duplicates: string[];
  /** When the retailer accepted the privacy notice, and which version (D-20). Null on requests sent before consent was saved. */
  privacy_accepted_at: string | null;
  privacy_notice_version: string | null;
}

export interface ApproveOut {
  request: AccountRequestOut;
  email_queued: boolean;
}

export type RequestSort = "requested_at" | "-requested_at" | "business_name" | "-business_name";

export interface RequestListParams {
  status?: RequestStatusValue | "all";
  q?: string;
  sort?: RequestSort;
  page?: number;
  page_size?: number;
}

export function listRequests(params: RequestListParams): Promise<Page<AccountRequestRow>> {
  const search = new URLSearchParams();
  // The server's default is Pending, so the panel always names the status it wants.
  search.set("status", params.status ?? "pending");
  if (params.q) search.set("q", params.q);
  if (params.sort) search.set("sort", params.sort);
  if (params.page) search.set("page", String(params.page));
  if (params.page_size) search.set("page_size", String(params.page_size));
  return apiJson<Page<AccountRequestRow>>(`/admin/account-requests?${search.toString()}`);
}

export function getRequest(id: string): Promise<AccountRequestOut> {
  return apiJson<AccountRequestOut>(`/admin/account-requests/${encodeURIComponent(id)}`);
}

export function approveRequest(id: string): Promise<ApproveOut> {
  return apiJson<ApproveOut>(`/admin/account-requests/${encodeURIComponent(id)}/approve`, {
    method: "POST",
  });
}

export function rejectRequest(id: string, reason: string): Promise<AccountRequestOut> {
  return apiJson<AccountRequestOut>(`/admin/account-requests/${encodeURIComponent(id)}/reject`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason }),
  });
}

/** Query keys: the list key carries its params so each filter, sort and page is cached on its own. */
export const requestKeys = {
  all: ["requests"] as const,
  list: (params: RequestListParams) => ["requests", "list", params] as const,
  one: (id: string) => ["requests", "one", id] as const,
};

/** After a decision: the lists, the request itself and the sidebar counters. */
export function invalidateRequests(client: QueryClient, id?: string): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: ["requests", "list"] }),
    id ? client.invalidateQueries({ queryKey: requestKeys.one(id) }) : Promise.resolve(),
    client.invalidateQueries({ queryKey: countersKey }),
  ]);
}
