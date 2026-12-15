import { Badge, type BadgeTone } from "../../components/Badge";
import type { IconName } from "../../components/Icon";
import type { PaymentState } from "./api";
import "./orders-payments.css";

/** The B5 badge table: the five existing tones, each with its own icon. The word is always shown. */
const BADGE: Record<Exclude<PaymentState, "none">, { tone: BadgeTone; icon: IconName; label: string }> = {
  pending: { tone: "warning", icon: "clock", label: "Payment pending" },
  paid: { tone: "success", icon: "check", label: "Paid" },
  failed: { tone: "danger", icon: "alert", label: "Payment failed" },
  refunded: { tone: "neutral", icon: "undo", label: "Refunded" },
  credit_unpaid: { tone: "warning", icon: "card", label: "Credit · unpaid" },
};

export const PAYMENT_LABEL: Record<Exclude<PaymentState, "none">, string> = {
  pending: BADGE.pending.label,
  paid: BADGE.paid.label,
  failed: BADGE.failed.label,
  refunded: BADGE.refunded.label,
  credit_unpaid: BADGE.credit_unpaid.label,
};

/** The order's payment state as a badge. An order with no payment shows nothing. */
export function PaymentBadge({ state }: { state: PaymentState }) {
  if (state === "none" || !(state in BADGE)) return null;
  const { tone, icon, label } = BADGE[state];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}

/** Shown under the payment badge when money arrived for an order that has ended (D-06, D-09). */
export function ReviewBadge() {
  return (
    <Badge tone="danger" icon="alert">
      Paid after the order ended
    </Badge>
  );
}
