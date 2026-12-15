import type { QueryClient } from "@tanstack/react-query";
import { apiFetch, apiJson } from "../../lib/api";
import { countersKey } from "../../lib/counters";
import { DASHBOARD_KEY } from "../dashboard/api";
import { exportStamp } from "../import-export/api";
import type { Page } from "../members/api";

export type OrderStatusValue =
  | "placed"
  | "confirmed"
  | "packed"
  | "dispatched"
  | "delivered"
  | "cancelled";

/** The one payment state the server works out for an order (Plan 04-04). "none" shows no badge. */
export type PaymentState = "pending" | "paid" | "failed" | "refunded" | "credit_unpaid" | "none";

/** The saved payment of an order, as the owner sees it. Text fields are shown as plain text only. */
export interface AdminOrderPayment {
  id: string;
  provider: "razorpay" | "offline";
  status: string;
  amount: string;
  currency: string;
  razorpay_payment_id: string | null;
  failure_reason: string | null;
  attempts: number;
  note: string | null;
  paid_at: string | null;
  refunded_at: string | null;
}

export interface AdminOrderInvoice {
  number: string;
  date: string;
  total: string;
  printable: boolean;
}

/** One row of the admin orders list (Plan 03-03). Money arrives as strings. */
export interface AdminOrderRow {
  id: string;
  order_no: string;
  status: OrderStatusValue;
  payment_method: string;
  payment_status: string;
  payment_state: PaymentState;
  needs_review: boolean;
  invoice_number: string | null;
  total: string;
  item_count: number;
  placed_at: string;
  member_id: string;
  username: string;
  business_name: string | null;
}

/** One saved line of an order: the price and GST at the time it was placed. */
export interface AdminOrderItem {
  sku: string;
  product_name: string;
  unit: string | null;
  unit_price: string;
  quantity: number;
  gst_rate: string;
  line_subtotal: string;
  line_gst: string;
  line_total: string;
}

export interface AdminOrderMember {
  id: string;
  username: string | null;
  business_name: string | null;
  contact_name: string | null;
  phone: string | null;
  gstin: string | null;
}

export interface AdminOrderOut {
  id: string;
  order_no: string;
  status: OrderStatusValue;
  payment_method: string;
  payment_status: string;
  payment_state: PaymentState;
  payment_due_at: string | null;
  can_pay: boolean;
  paid_at: string | null;
  refunded_at: string | null;
  cancel_reason: "member" | "admin" | "expired" | null;
  needs_review: boolean;
  /** Why the order is flagged (the server's one rule): money after the order ended, a second payment, or a part refund. */
  needs_review_reason:
    | "late_payment"
    | "cancelled_after_payment"
    | "duplicate_payment"
    | "partial_refund"
    | null;
  invoice: AdminOrderInvoice | null;
  payment: AdminOrderPayment | null;
  subtotal: string;
  gst_total: string;
  total: string;
  delivery_address: string;
  notes: string | null;
  item_count: number;
  placed_at: string;
  confirmed_at: string | null;
  packed_at: string | null;
  dispatched_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  items: AdminOrderItem[];
  member: AdminOrderMember;
  /** The only moves the server will accept now. The panel keeps no transition table (T-03-51). */
  allowed_next: string[];
}

export type OrderSort =
  | "placed_at"
  | "-placed_at"
  | "total"
  | "-total"
  | "order_no"
  | "-order_no";

/** The Payment filter choices: the server's `payment=` values, in the order the select lists them. */
export type PaymentFilter = "pending" | "paid" | "failed" | "refunded" | "credit_unpaid" | "needs_review";

export const PAYMENT_FILTERS: { value: "" | PaymentFilter; label: string }[] = [
  { value: "", label: "All payments" },
  { value: "pending", label: "Payment pending" },
  { value: "paid", label: "Paid" },
  { value: "failed", label: "Payment failed" },
  { value: "refunded", label: "Refunded" },
  { value: "credit_unpaid", label: "Credit · unpaid" },
  { value: "needs_review", label: "Paid after the order ended" },
];

export interface OrderListParams {
  /** "pending" means Placed or Confirmed (the server expands it). */
  status?: OrderStatusValue | "pending";
  payment?: PaymentFilter;
  member_id?: string;
  q?: string;
  placed_from?: string;
  placed_to?: string;
  sort?: OrderSort;
  page?: number;
  page_size?: number;
}

/** The filters the list and the CSV share. Values come from the address bar; the server checks them again (T-03-53). */
function filterQuery(params: OrderListParams, paged: boolean): string {
  const search = new URLSearchParams();
  if (params.status) search.set("status", params.status);
  if (params.payment) search.set("payment", params.payment);
  if (params.member_id) search.set("member_id", params.member_id);
  if (params.q) search.set("q", params.q);
  if (params.placed_from) search.set("placed_from", params.placed_from);
  if (params.placed_to) search.set("placed_to", params.placed_to);
  if (params.sort) search.set("sort", params.sort);
  if (paged) {
    if (params.page) search.set("page", String(params.page));
    if (params.page_size) search.set("page_size", String(params.page_size));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

export function listOrders(params: OrderListParams): Promise<Page<AdminOrderRow>> {
  return apiJson<Page<AdminOrderRow>>(`/admin/orders${filterQuery(params, true)}`);
}

export function getOrder(id: string): Promise<AdminOrderOut> {
  return apiJson<AdminOrderOut>(`/admin/orders/${encodeURIComponent(id)}`);
}

export function setOrderStatus(id: string, status: OrderStatusValue): Promise<AdminOrderOut> {
  return apiJson<AdminOrderOut>(`/admin/orders/${encodeURIComponent(id)}/status`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
}

/**
 * Download the orders that match the filters as `orders-YYYYMMDD-HHMM.csv`. The browser cannot
 * read the server's Content-Disposition, so the panel names the file itself, and the temporary
 * address for the file is released right after the click.
 */
export async function exportOrdersCsv(params: OrderListParams): Promise<void> {
  const res = await apiFetch(`/admin/orders/export.csv${filterQuery(params, false)}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = `orders-${exportStamp()}.csv`;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    // Safari and Firefox start the download after click() returns; revoking at once can cancel it.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** The payment state the page showed when the owner acted; the server refuses the action if it moved on (T-04-93). */
export type ExpectedPaymentState = "credit_unpaid" | "paid" | "pending" | "failed";

function paymentAction(
  action: "mark-paid" | "mark-refunded",
  id: string,
  note: string | null,
  expected: ExpectedPaymentState,
): Promise<AdminOrderOut> {
  return apiJson<AdminOrderOut>(`/admin/orders/${encodeURIComponent(id)}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note, expected_payment_state: expected }),
  });
}

/** Record that a credit order was paid outside the app. May create the invoice (PAY-04). */
export function markOrderPaid(id: string, note: string | null, expected: ExpectedPaymentState): Promise<AdminOrderOut> {
  return paymentAction("mark-paid", id, note, expected);
}

/** Record that the money was refunded in the Razorpay dashboard. Sends no money (D-05). */
export function markOrderRefunded(
  id: string,
  note: string | null,
  expected: ExpectedPaymentState,
): Promise<AdminOrderOut> {
  return paymentAction("mark-refunded", id, note, expected);
}

/**
 * Download the invoice PDF as `INV-26-27-0001.pdf` (the number's "/" becomes "-"). Same steps as the
 * CSV export: the file is held in memory only, and its temporary address is released after the click.
 */
export async function downloadInvoice(orderId: string, invoiceNo: string): Promise<void> {
  const res = await apiFetch(`/admin/orders/${encodeURIComponent(orderId)}/invoice`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = `${invoiceNo.replaceAll("/", "-")}.pdf`;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Query keys: the list key carries its params so each filter, sort and page is cached on its own. */
export const orderKeys = {
  list: (params: OrderListParams) => ["orders", params] as const,
  one: (id: string) => ["order", id] as const,
};

/** After a status or payment change: the lists, the order itself, the sidebar counters and the dashboard (T-03-54). */
export function invalidateOrders(client: QueryClient, id?: string): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: ["orders"] }),
    id ? client.invalidateQueries({ queryKey: orderKeys.one(id) }) : Promise.resolve(),
    client.invalidateQueries({ queryKey: countersKey }),
    client.invalidateQueries({ queryKey: DASHBOARD_KEY }),
  ]);
}
