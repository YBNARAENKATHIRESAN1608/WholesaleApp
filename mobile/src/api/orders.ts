// Orders for the member app (ORD-01, D-08). Placing an order sends ONLY the delivery address and the
// notes, plus one Idempotency-Key per checkout visit: the server prices everything itself and, when
// the same key arrives again, answers with the order it already made (SEC-04, T-03-72, T-03-73).
// Money arrives as strings and is shown as it is.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiJson } from "../lib/api";
import { cartKey, type CartOut } from "./cart";

export interface OrderItem {
  product_id: string;
  sku: string;
  product_name: string;
  unit: string | null;
  hsn_code: string | null;
  unit_price: string;
  quantity: number;
  gst_rate: string;
  line_subtotal: string;
  line_gst: string;
  line_total: string;
}

export interface OrderOut {
  id: string;
  order_no: string;
  status: string;
  payment_method: string;
  payment_status: string;
  subtotal: string;
  gst_total: string;
  total: string;
  delivery_address: string;
  notes: string | null;
  buyer_state_code: string | null;
  item_count: number;
  placed_at: string;
  confirmed_at: string | null;
  packed_at: string | null;
  dispatched_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  can_cancel: boolean;
  items: OrderItem[];
}

/** One row of "My orders" (GET /orders). */
export interface OrderSummary {
  id: string;
  order_no: string;
  status: string;
  payment_status: string;
  total: string;
  item_count: number;
  placed_at: string;
}

export interface OrderPage {
  items: OrderSummary[];
  page: number;
  page_size: number;
  total: number;
}

export const ORDERS_PAGE_SIZE = 20;

export const ordersKey = ["orders"] as const;
export const ordersListKey = ["orders", "list"] as const;
export const orderKey = (id: string) => ["orders", id] as const;

export const EMPTY_CART: CartOut = {
  lines: [],
  item_count: 0,
  subtotal: "0.00",
  gst_total: "0.00",
  total: "0.00",
  has_issues: false,
};

export interface PlaceOrderInput {
  deliveryAddress: string;
  notes: string;
  /** Created once when Checkout opens and reused for every retry of the same order. */
  idempotencyKey: string;
}

/** POST /orders. On success the cart cache is emptied (the server emptied the cart) and the order is cached. */
export function usePlaceOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ deliveryAddress, notes, idempotencyKey }: PlaceOrderInput) =>
      apiJson<OrderOut>("/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          delivery_address: deliveryAddress.trim(),
          notes: notes.trim() === "" ? null : notes.trim(),
        }),
      }),
    onSuccess: (order) => {
      queryClient.setQueryData(cartKey, EMPTY_CART);
      void queryClient.invalidateQueries({ queryKey: ordersKey });
      // After the invalidation, so the cached order is fresh and the next screen does not refetch it.
      queryClient.setQueryData(orderKey(order.id), order);
    },
  });
}

export function useOrder(id: string | undefined) {
  return useQuery({
    queryKey: orderKey(id ?? ""),
    queryFn: () => apiJson<OrderOut>(`/orders/${encodeURIComponent(id ?? "")}`),
    enabled: Boolean(id),
    // A 404 (unknown id, or another member's order) is the answer; asking again changes nothing.
    retry: (failures, error) => !(error instanceof ApiError && error.status === 404) && failures < 1,
  });
}

/** GET /orders, newest first, 20 per page (ORD-02). */
export function useOrders() {
  return useInfiniteQuery({
    queryKey: ordersListKey,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => apiJson<OrderPage>(`/orders?page=${pageParam}&page_size=${ORDERS_PAGE_SIZE}`),
    getNextPageParam: (last) => (last.page * last.page_size < last.total ? last.page + 1 : undefined),
  });
}
