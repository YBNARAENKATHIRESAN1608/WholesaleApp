import { Badge, type BadgeTone } from "../../components/Badge";
import { Icon, type IconName } from "../../components/Icon";
import { formatDateTime } from "../../lib/format";
import type { OrderStatusValue } from "./api";

export const ORDER_STATUS_LABEL: Record<OrderStatusValue, string> = {
  placed: "Placed",
  confirmed: "Confirmed",
  packed: "Packed",
  dispatched: "Dispatched",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

/** The five existing badge tones with a distinguishing icon each (UI-SPEC Surface B, UI-15). */
const BADGE: Record<OrderStatusValue, { tone: BadgeTone; icon: IconName }> = {
  placed: { tone: "warning", icon: "clock" },
  confirmed: { tone: "neutral", icon: "check" },
  packed: { tone: "neutral", icon: "box" },
  dispatched: { tone: "neutral", icon: "truck" },
  delivered: { tone: "success", icon: "check" },
  cancelled: { tone: "danger", icon: "close" },
};

/** The word is always shown, never colour alone. */
export function OrderStatusBadge({ status }: { status: OrderStatusValue }) {
  const { tone, icon } = BADGE[status];
  return (
    <Badge tone={tone} icon={icon}>
      {ORDER_STATUS_LABEL[status]}
    </Badge>
  );
}

export interface OrderTimes {
  status: OrderStatusValue;
  placed_at: string;
  confirmed_at: string | null;
  packed_at: string | null;
  dispatched_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
}

const STEPS: ReadonlyArray<{ status: OrderStatusValue; field: keyof OrderTimes }> = [
  { status: "placed", field: "placed_at" },
  { status: "confirmed", field: "confirmed_at" },
  { status: "packed", field: "packed_at" },
  { status: "dispatched", field: "dispatched_at" },
  { status: "delivered", field: "delivered_at" },
];

/**
 * The five steps with their date and time or "Not yet". A cancelled order shows one danger row
 * instead, because the steps it never reached would only mislead.
 */
export function OrderTimeline({ order }: { order: OrderTimes }) {
  if (order.status === "cancelled") {
    return (
      <ol className="timeline" aria-label="Order progress">
        <li className="timeline-step timeline-cancelled">
          <Icon name="close" />
          <span>
            Cancelled · {order.cancelled_at ? formatDateTime(order.cancelled_at) : "time not recorded"}
          </span>
        </li>
      </ol>
    );
  }
  return (
    <ol className="timeline" aria-label="Order progress">
      {STEPS.map((step) => {
        const at = order[step.field] as string | null;
        return (
          <li key={step.status} className={`timeline-step${at ? " timeline-done" : ""}`}>
            <Icon name={at ? "check" : "circle"} />
            <span className="timeline-label">{ORDER_STATUS_LABEL[step.status]}</span>
            <span className="timeline-time text-small text-muted">{at ? formatDateTime(at) : "Not yet"}</span>
          </li>
        );
      })}
    </ol>
  );
}
