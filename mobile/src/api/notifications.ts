// The member's in-app inbox (NTF-01): the bell badge and the Notifications screen. The shop's order,
// payment and credit events each leave one short row on the server; the app only reads them and marks
// them read. Every request is the caller's own (another member's row is a 404 on the server).
import { useQuery } from "@tanstack/react-query";

import { apiJson } from "../lib/api";

export type InboxKind = "order_status" | "payment" | "account";

/** One row of `GET /me/notifications`. */
export interface InboxItem {
  id: string;
  kind: InboxKind;
  title: string;
  body: string;
  /** The order this row is about, or null (a credit switch, or an order since removed). */
  order_id: string | null;
  created_at: string;
  /** Null while unread. */
  read_at: string | null;
}

export interface InboxPage {
  items: InboxItem[];
  unread_count: number;
  /** Pass as `before` to get the next page; null on the last page. */
  next_before: string | null;
}

export interface UnreadCount {
  unread_count: number;
}

export const notificationsKey = ["notifications"] as const;
export const unreadCountKey = ["notifications", "unread-count"] as const;

/** The number on the Home bell. Asked again on every focus of Home and when a push arrives. */
export function useUnreadCount() {
  return useQuery({
    queryKey: unreadCountKey,
    queryFn: () => apiJson<UnreadCount>("/me/notifications/unread-count"),
    staleTime: 0,
  });
}
