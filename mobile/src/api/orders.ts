// Orders for the member app (ORD-01, D-08). Placing an order sends ONLY the delivery address, the
// notes and the payment method, plus one Idempotency-Key per checkout visit: the server prices everything itself and, when
// the same key arrives again, answers with the order it already made (SEC-04, T-03-72, T-03-73).
// Money arrives as strings and is shown as it is.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiJson } from "../lib/api";
import { plural } from "../lib/format";
import { returnUrl } from "../lib/payment";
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

/** What the member is told about the money (server's `payment_state`, 04-03). */
export type PaymentState = "pending" | "paid" | "failed" | "refunded" | "credit_unpaid" | "none";

export type CancelReason = "member" | "admin" | "expired";

export interface OrderInvoice {
  number: string;
  date: string;
  total: string;
  printable: boolean;
}

export interface OrderOut {
  id: string;
  order_no: string;
  status: string;
  payment_method: string;
  payment_status: string;
  payment_state: PaymentState;
  /** When an unpaid online order is cancelled for non-payment (ISO), or null. */
  payment_due_at: string | null;
  /** True while the member may still pay: online, Placed, unpaid, before the deadline. */
  can_pay: boolean;
  paid_at: string | null;
  refunded_at: string | null;
  cancel_reason: CancelReason | null;
  needs_review: boolean;
  invoice: OrderInvoice | null;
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
  payment_method: string;
  payment_status: string;
  payment_state: PaymentState;
  needs_review: boolean;
  cancel_reason: CancelReason | null;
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

export type PaymentMethod = "online" | "credit";

export interface PlaceOrderInput {
  deliveryAddress: string;
  notes: string;
  /** "credit" is accepted by the server only for members the owner has allowed (403 credit_not_allowed). */
  paymentMethod: PaymentMethod;
  /** Created once when Checkout opens and reused for every retry of the same order. */
  idempotencyKey: string;
}

/** POST /orders. On success the cart cache is emptied (the server emptied the cart) and the order is cached. */
export function usePlaceOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ deliveryAddress, notes, paymentMethod, idempotencyKey }: PlaceOrderInput) =>
      apiJson<OrderOut>("/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          delivery_address: deliveryAddress.trim(),
          notes: notes.trim() === "" ? null : notes.trim(),
          payment_method: paymentMethod,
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

/** Order ids are UUIDs. */
const ORDER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True when `id` can be an order id. Anything else (an odd deep link or notification) is "not found"
 * without asking the server, which would answer 422 rather than 404 for it (IN-07).
 */
export function isOrderId(id: string | undefined): id is string {
  return typeof id === "string" && ORDER_ID_RE.test(id);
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

/** How often the Payment screen re-reads the order after the checkout browser closes, and how many times (30 s). */
export const PAYMENT_POLL_MS = 3000;
export const PAYMENT_POLL_MAX = 10;

export interface PaymentSessionOut {
  /** The checkout page's address on the API server, for example "/pay/<one-time token>". */
  path: string;
  expires_at: string;
}

export interface PaymentSyncOut {
  /** "paid", "failed", "already_failed", "none" (nothing new at Razorpay), "unavailable" ... */
  result: string;
}

/**
 * POST /orders/{id}/payment-sync. While the Payment screen checks a payment it asks the server to
 * look at Razorpay directly, so a webhook that is slow or missing cannot leave the screen waiting.
 * The server writes only what Razorpay's own answer proves.
 */
export function syncPayment(orderId: string): Promise<PaymentSyncOut> {
  return apiJson<PaymentSyncOut>(`/orders/${encodeURIComponent(orderId)}/payment-sync`, { method: "POST" });
}

/**
 * POST /orders/{id}/payment-session. Only the return address is sent; the server prices and validates
 * everything (D-01). Callers read `ApiError.code`: payments_not_configured (503), not_payable (409),
 * invalid_return_url (422), payment_gateway_error (502).
 */
export function usePaymentSession() {
  return useMutation({
    mutationFn: (orderId: string) =>
      apiJson<PaymentSessionOut>(`/orders/${encodeURIComponent(orderId)}/payment-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ return_url: returnUrl() }),
      }),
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

/** POST /orders/{id}/cancel (ORD-03). The server allows it only while the order is placed (409 after that). */
export function useCancelOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiJson<OrderOut>(`/orders/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
    onSuccess: (order) => {
      void queryClient.invalidateQueries({ queryKey: ordersKey });
      // After the invalidation, so the screen shows the cancelled order without a second request.
      queryClient.setQueryData(orderKey(order.id), order);
    },
  });
}

/** "reduced" means the line WAS added, in a smaller quantity because the stock is short. */
export type ReorderSkipReason = "unavailable" | "out_of_stock" | "quantity_rules_changed" | "reduced";

export interface ReorderSkipped {
  product_id: string;
  name: string;
  reason: ReorderSkipReason;
}

export interface ReorderOut {
  added: number;
  skipped: ReorderSkipped[];
  cart: CartOut;
}

/** Items a reorder could not copy, kept until the member hides the notice on the Cart. */
export const reorderNoticeKey = ["reorder-notice"] as const;

const SKIP_COPY: Record<ReorderSkipReason, string> = {
  unavailable: "no longer sold",
  out_of_stock: "out of stock",
  quantity_rules_changed: "quantity rules changed",
  reduced: "not enough stock",
};

/**
 * "Not added: Mango Juice (no longer sold), Basmati Rice (out of stock). Added in a smaller quantity
 * (not enough stock): Premium Tea." Either sentence is left out when it has no items. No numbers: members
 * never see stock numbers.
 */
export function reorderNoticeText(skipped: ReorderSkipped[]): string {
  const notAdded = skipped.filter((item) => item.reason !== "reduced");
  const reduced = skipped.filter((item) => item.reason === "reduced");
  const sentences: string[] = [];
  if (notAdded.length > 0) {
    const parts = notAdded.map((item) => `${item.name} (${SKIP_COPY[item.reason] ?? "not available"})`);
    sentences.push(`Not added: ${parts.join(", ")}.`);
  }
  if (reduced.length > 0) {
    sentences.push(`Added in a smaller quantity (${SKIP_COPY.reduced}): ${reduced.map((item) => item.name).join(", ")}.`);
  }
  return sentences.join(" ");
}

/** The toast after a reorder: what was added, how many could not be, and how many came in smaller. */
export function reorderToast(result: ReorderOut): { message: string; tone: "success" | "info" } {
  const notAdded = result.skipped.filter((item) => item.reason !== "reduced").length;
  const reduced = result.skipped.length - notAdded;
  if (result.added === 0) {
    return { message: `Nothing could be added to your cart. ${notAdded} could not be added.`, tone: result.skipped.length > 0 ? "info" : "success" };
  }
  let message = `Added ${plural(result.added, "item")} to your cart.`;
  if (notAdded > 0) message += ` ${notAdded} could not be added.`;
  if (reduced > 0) message += ` ${reduced} added in a smaller quantity.`;
  return { message, tone: result.skipped.length > 0 ? "info" : "success" };
}

/**
 * POST /cart/reorder/{id} (ORD-04). Only the order id is sent: the server copies product ids and
 * quantities and prices everything itself (T-03-79). The answer's cart replaces the cart cache and the
 * skipped list is kept for the Cart's notice.
 */
export function useReorder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) =>
      apiJson<ReorderOut>(`/cart/reorder/${encodeURIComponent(orderId)}`, { method: "POST" }),
    onSuccess: (result) => {
      queryClient.setQueryData(cartKey, result.cart);
      queryClient.setQueryData(reorderNoticeKey, result.skipped);
      void queryClient.invalidateQueries({ queryKey: cartKey });
    },
  });
}

/** The skipped items of the last reorder, and a way to hide them. Held in memory only. */
export function useReorderNotice() {
  const queryClient = useQueryClient();
  const { data } = useQuery<ReorderSkipped[]>({
    queryKey: reorderNoticeKey,
    queryFn: () => Promise.resolve([]),
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return {
    skipped: data ?? [],
    hide: () => queryClient.setQueryData(reorderNoticeKey, [] as ReorderSkipped[]),
  };
}
