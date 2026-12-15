import { apiJson } from "../../lib/api";
import type { Page } from "../members/api";

/*
 * The audit log (Plan 04-08 backend, ADM-03, D-19). Read only: the panel has no way to change an entry.
 * Dates are whole days in India time, sent as "YYYY-MM-DD".
 */

/** One entry of GET /admin/audit-log. `details` is the stored JSON, already redacted by the server. */
export interface AuditEntry {
  id: string;
  created_at: string;
  actor_id: string | null;
  /** null for an automatic action (the system). */
  actor_username: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  entity_label: string | null;
  entity_exists: boolean;
  details: Record<string, unknown>;
}

export interface AuditActor {
  id: string;
  username: string;
}

export interface AuditFilterOptions {
  actors: AuditActor[];
  actions: string[];
  entity_types: string[];
}

export type AuditSort = "created_at" | "-created_at";

export interface AuditListParams {
  /** A profile id, or "system" for automatic actions. */
  actor?: string;
  action?: string;
  entity_type?: string;
  from?: string;
  to?: string;
  sort?: AuditSort;
  page?: number;
  page_size?: number;
}

function query(params: AuditListParams): string {
  const search = new URLSearchParams();
  if (params.actor) search.set("actor", params.actor);
  if (params.action) search.set("action", params.action);
  if (params.entity_type) search.set("entity_type", params.entity_type);
  if (params.from) search.set("from", params.from);
  if (params.to) search.set("to", params.to);
  if (params.sort) search.set("sort", params.sort);
  if (params.page) search.set("page", String(params.page));
  if (params.page_size) search.set("page_size", String(params.page_size));
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function listAuditEntries(params: AuditListParams): Promise<Page<AuditEntry>> {
  return apiJson<Page<AuditEntry>>(`/admin/audit-log${query(params)}`);
}

export function getAuditFilters(): Promise<AuditFilterOptions> {
  return apiJson<AuditFilterOptions>("/admin/audit-log/filters");
}

export function getAuditEntry(id: string): Promise<AuditEntry> {
  return apiJson<AuditEntry>(`/admin/audit-log/${encodeURIComponent(id)}`);
}

/** Query keys: the list key carries its params so each filter, sort and page is cached on its own. */
export const auditKeys = {
  list: (params: AuditListParams) => ["audit-log", "list", params] as const,
  filters: ["audit-log", "filters"] as const,
  one: (id: string) => ["audit-log", "entry", id] as const,
};
