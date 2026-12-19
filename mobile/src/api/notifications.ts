// The member's in-app inbox (NTF-01): the bell badge and the Notifications screen. The shop's order,
// payment and credit events each leave one short row on the server; the app only reads them and marks
// them read. Every request is the caller's own (another member's row is a 404 on the server).
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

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

export const NOTIFICATIONS_PAGE_SIZE = 20;
const notificationsListKey = [...notificationsKey, "list"] as const;

/** The Notifications screen: 20 rows a page, newest first, the next page by the last row's id. */
export function useNotifications() {
  return useInfiniteQuery({
    queryKey: notificationsListKey,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      apiJson<InboxPage>(
        `/me/notifications?limit=${NOTIFICATIONS_PAGE_SIZE}` +
          (pageParam ? `&before=${encodeURIComponent(pageParam)}` : ""),
      ),
    getNextPageParam: (last) => last.next_before ?? undefined,
    staleTime: 0,
  });
}

/** Mark some rows read (`ids`) or every row read (no ids). The answer is the new unread count. */
export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) =>
      apiJson<UnreadCount>("/me/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ids ? { ids } : {}),
      }),
    onSuccess: (result) => {
      queryClient.setQueryData(unreadCountKey, result);
      void queryClient.invalidateQueries({ queryKey: notificationsListKey });
    },
  });
}
