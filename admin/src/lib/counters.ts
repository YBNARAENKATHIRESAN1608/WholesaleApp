import { queryOptions, useQuery } from "@tanstack/react-query";
import { apiJson } from "./api";

/** The sidebar counts are read again this often (UI-SPEC: Admin sidebar counters). */
export const COUNTERS_REFETCH_MS = 30_000;

export const countersKey = ["counters"] as const;

/** What `GET /admin/counters` answers (Plan 03-03). */
export interface Counters {
  placed_orders: number;
  pending_requests: number;
}

/**
 * One shared query for both badges. It is read again every 30 seconds while the tab is visible
 * (not in the background) and when the tab becomes visible again. A failed read keeps no retry
 * loop: the badge is simply hidden until the next turn (T-03-54).
 */
export const countersQueryOptions = queryOptions({
  queryKey: countersKey,
  queryFn: () => apiJson<Counters>("/admin/counters"),
  refetchInterval: COUNTERS_REFETCH_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
  retry: false,
});

export function useCounters() {
  return useQuery(countersQueryOptions);
}

/** The text of a count badge: nothing at 0, "1" to "99", then "99+". */
export function formatCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  return n > 99 ? "99+" : String(Math.floor(n));
}
