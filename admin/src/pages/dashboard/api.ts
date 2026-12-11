import { queryOptions, useQuery } from "@tanstack/react-query";
import { apiJson } from "../../lib/api";
import { COUNTERS_REFETCH_MS } from "../../lib/counters";
import type { AdminOrderRow } from "../orders/api";

/**
 * The dashboard query key. Plan 04-11 invalidates the same literal from orders/api.ts after a status
 * or payment change, so keep it exactly ["dashboard"].
 */
export const DASHBOARD_KEY = ["dashboard"] as const;

/** What `GET /admin/dashboard` answers (Plan 04-08). The server decides every number. */
export interface Dashboard {
  new_orders: number;
  pending_orders: number;
  orders_today: number;
  payments_to_review: number;
  recent_orders: AdminOrderRow[];
  business_details_complete: boolean;
  business_details_missing: string[];
  payments_configured: boolean;
  generated_at: string;
}

export function getDashboard(): Promise<Dashboard> {
  return apiJson<Dashboard>("/admin/dashboard");
}

/**
 * Read again every 30 seconds while the tab is visible, never from a background tab (T-04-100), and
 * when the tab is shown again. The same rule as the sidebar counters.
 */
export const dashboardQueryOptions = queryOptions({
  queryKey: DASHBOARD_KEY,
  queryFn: getDashboard,
  refetchInterval: COUNTERS_REFETCH_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
  retry: false,
});

export function useDashboard() {
  return useQuery(dashboardQueryOptions);
}

const INDIA_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today's date in India as "2026-12-11". "Orders today" counts from midnight India time. */
export function indiaToday(now: Date = new Date()): string {
  const parts = INDIA_DAY.formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
