/*
 * Plain-English phrases for the audit log (ADM-03, D-19, UI-SPEC B4).
 * One map for every action code the backend can write (backend/app/services/audit_actions.py).
 * A test reads that file and fails when a code has no phrase here. A code the panel does not know
 * yet is shown as the code itself, never blank and never an error.
 */

export const AUDIT_LABELS: Record<string, string> = {
  "account_request.approve": "Accepted account request",
  "account_request.reject": "Rejected account request",
  "account_request.submit": "Received account request",
  "account_request.token_reissued": "Reissued request status link",
  "category.create": "Added category",
  "category.update": "Changed category",
  "member.activate": "Reactivated account",
  "member.create": "Added account",
  "member.deactivate": "Deactivated account",
  "member.gstin_fix": "Corrected demo GSTIN",
  "member.reset_password": "Reset password",
  "member.update": "Changed account details",
  "order.cancel": "Cancelled order",
  "order.place": "Placed order",
  "order.status": "Changed order status",
  "product.create": "Added product",
  "product.image_add": "Added product photo",
  "product.image_remove": "Removed product photo",
  "product.image_reorder": "Reordered product photos",
  "product.import": "Imported products",
  "product.import_create": "Added product by import",
  "product.import_update": "Changed product by import",
  "product.update": "Changed product",
  "settings.update": "Changed business settings",
  "stock.adjust": "Adjusted stock",
  "payment.paid": "Payment received online",
  "payment.late": "Payment received after the order ended",
  "payment.duplicate": "Second payment received on an order already settled",
  "payment.failed": "Payment failed",
  "payment.amount_mismatch": "Payment amount did not match",
  "payment.mark_paid": "Marked order paid",
  "payment.mark_refunded": "Marked order refunded",
  "payment.refunded": "Refund confirmed by Razorpay",
  "payment.refund_partial": "Part of the payment was refunded in Razorpay",
  "invoice.issue": "Created invoice",
  "invoice.seller_filled": "Completed invoice seller details",
  "order.expire": "Cancelled unpaid order (time ran out)",
  "member.credit_on": "Switched credit on",
  "member.credit_off": "Switched credit off",
  "banner.create": "Added banner",
  "banner.update": "Changed banner",
  "banner.image": "Changed banner picture",
  "banner.show": "Showed banner",
  "banner.hide": "Hid banner",
  "banner.delete": "Deleted banner",
  "featured.create": "Added featured product",
  "featured.update": "Changed featured product",
  "featured.show": "Showed featured product",
  "featured.hide": "Hid featured product",
  "featured.delete": "Removed featured product",
};

/** An order status change reads better as what happened: "Confirmed order". */
const ORDER_STATUS_PHRASES: Record<string, string> = {
  confirmed: "Confirmed order",
  packed: "Packed order",
  dispatched: "Dispatched order",
  delivered: "Delivered order",
  cancelled: "Cancelled order",
};

/** The phrase for an action code. Unknown codes come back unchanged. */
export function auditPhrase(action: string, details?: Record<string, unknown> | null): string {
  if (action === "order.status") {
    const to = details?.to;
    if (typeof to === "string" && Object.hasOwn(ORDER_STATUS_PHRASES, to)) return ORDER_STATUS_PHRASES[to];
  }
  return Object.hasOwn(AUDIT_LABELS, action) ? AUDIT_LABELS[action] : action;
}

/** The item types the Item type filter offers, in the order the select lists them. */
export const ENTITY_TYPE_LABELS: Record<string, string> = {
  order: "Order",
  payment: "Payment",
  invoice: "Invoice",
  product: "Product",
  category: "Category",
  profile: "Member",
  account_request: "Account request",
  banner: "Banner",
  featured_product: "Featured product",
  business_settings: "Settings",
};

/** The readable name of an item type; an unknown type is shown as it is. */
export function entityTypeLabel(entityType: string): string {
  return Object.hasOwn(ENTITY_TYPE_LABELS, entityType) ? ENTITY_TYPE_LABELS[entityType] : entityType;
}

interface LinkableEntry {
  entity_type: string;
  entity_id: string | null;
  entity_exists: boolean;
}

/** Where the item lives in the panel, or null when there is no page for it or it no longer exists. */
export function itemHref(entry: LinkableEntry): string | null {
  if (!entry.entity_exists) return null;
  const id = entry.entity_id === null ? null : encodeURIComponent(entry.entity_id);
  switch (entry.entity_type) {
    case "order":
    case "payment":
      return id ? `/orders/${id}` : null;
    case "product":
      return id ? `/products/${id}` : null;
    case "category":
      return "/categories";
    case "profile":
      return id ? `/members/${id}` : null;
    case "account_request":
      return id ? `/requests/${id}` : null;
    case "banner":
      return id ? `/promotions/banners/${id}` : null;
    case "featured_product":
      return "/promotions?tab=featured";
    case "business_settings":
      return "/settings";
    default:
      return null;
  }
}
