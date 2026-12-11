// Status chips (UI-SPEC "StatusChip" and the Color table). Always an icon plus a word, never colour alone.
import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { View } from "react-native";

import type { OrderOut } from "../api/orders";
import { formatDateTime } from "../lib/format";
import { chip, colors, radius, space } from "../theme/tokens";
import { Text } from "./ui";

type IconName = ComponentProps<typeof Ionicons>["name"];

interface ChipLook {
  label: string;
  icon: IconName;
  text: string;
  background: string;
}

const ORDER_STATUS: Record<string, ChipLook> = {
  placed: { label: "Placed", icon: "receipt-outline", ...chip.placed },
  confirmed: { label: "Confirmed", icon: "checkmark-circle-outline", ...chip.confirmed },
  packed: { label: "Packed", icon: "cube-outline", ...chip.packed },
  dispatched: { label: "Dispatched", icon: "car-outline", ...chip.dispatched },
  delivered: { label: "Delivered", icon: "checkmark-done-outline", ...chip.delivered },
  cancelled: { label: "Cancelled", icon: "close-circle-outline", ...chip.cancelled },
};

// The five payment looks (UI-SPEC A Color). The first four keys also name the Phase 3 `payment_status`.
const PAYMENT_STATE: Record<string, ChipLook> = {
  pending: { label: "Payment pending", icon: "time-outline", ...chip.paymentPending },
  paid: { label: "Paid", icon: "checkmark-circle-outline", ...chip.delivered },
  failed: { label: "Payment failed", icon: "close-circle", ...chip.cancelled },
  refunded: { label: "Refunded", icon: "arrow-undo", ...chip.neutral },
  credit_unpaid: { label: "Credit · unpaid", icon: "card-outline", ...chip.placed },
};

function capitalise(value: string): string {
  return value.length === 0 ? value : value[0].toUpperCase() + value.slice(1).replace(/_/g, " ");
}

function Chip({ look, testID }: { look: ChipLook; testID?: string }) {
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={look.label}
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: space.xs,
        borderRadius: radius.pill,
        paddingVertical: space.xs,
        paddingHorizontal: space.sm,
        backgroundColor: look.background,
      }}
    >
      <Ionicons
        name={look.icon}
        size={16}
        color={look.text}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <Text role="label" maxScale={1.15} color={look.text} numberOfLines={1}>
        {look.label}
      </Text>
    </View>
  );
}

export interface StatusChipProps {
  /** placed, confirmed, packed, dispatched, delivered or cancelled. */
  status: string;
}

export function StatusChip({ status }: StatusChipProps) {
  const look = ORDER_STATUS[status] ?? {
    label: capitalise(status),
    icon: "ellipse-outline" as IconName,
    ...chip.neutral,
  };
  return <Chip look={look} testID="status-chip" />;
}

export interface PaymentChipProps {
  /** The server's `payment_state`: pending, paid, failed, refunded, credit_unpaid or none (renders nothing). */
  paymentState?: string;
  /** The Phase 3 `payment_status` (pending, paid, failed, refunded), used when no `paymentState` is given. */
  paymentStatus?: string;
}

export function PaymentChip({ paymentState, paymentStatus }: PaymentChipProps) {
  const key = paymentState ?? paymentStatus;
  if (key === undefined || key === "none") return null;
  const look = PAYMENT_STATE[key] ?? {
    label: capitalise(key),
    icon: "ellipse-outline" as IconName,
    ...chip.neutral,
  };
  return <Chip look={look} testID="payment-chip" />;
}

/** The neutral "Coming soon" chip beside Pay online. */
export function ComingSoonChip() {
  return <Chip look={{ label: "Coming soon", icon: "time-outline", ...chip.neutral }} testID="coming-soon-chip" />;
}

// ---------------------------------------------------------------------------------------------
// Order timeline (UI-SPEC "OrderTimeline"): Placed, Confirmed, Packed, Dispatched, Delivered.

const FUTURE_DOT = "#dfe6f1";
const DOT_SIZE = 16;
const CONNECTOR_WIDTH = 2;

type TimelineOrder = Pick<
  OrderOut,
  "status" | "placed_at" | "confirmed_at" | "packed_at" | "dispatched_at" | "delivered_at" | "cancelled_at"
>;

const STEPS: { key: string; label: string; at: (order: TimelineOrder) => string | null }[] = [
  { key: "placed", label: "Placed", at: (order) => order.placed_at },
  { key: "confirmed", label: "Confirmed", at: (order) => order.confirmed_at },
  { key: "packed", label: "Packed", at: (order) => order.packed_at },
  { key: "dispatched", label: "Dispatched", at: (order) => order.dispatched_at },
  { key: "delivered", label: "Delivered", at: (order) => order.delivered_at },
];

export interface OrderTimelineProps {
  order: TimelineOrder;
}

/**
 * A vertical list of the five steps with the date and time of each one reached. Every time comes from
 * the order's own saved timestamps. A cancelled order shows one red row instead.
 */
export function OrderTimeline({ order }: OrderTimelineProps) {
  if (order.status === "cancelled") {
    const when = order.cancelled_at ? formatDateTime(order.cancelled_at) : null;
    const text = when ? `Cancelled · ${when}` : "Cancelled";
    return (
      <View
        testID="timeline-cancelled"
        accessible
        accessibilityLabel={text}
        style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}
      >
        <Ionicons
          name="close-circle"
          size={DOT_SIZE + 4}
          color={colors.destructive}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <Text role="bodyStrong" color={colors.destructive} style={{ flex: 1 }}>
          {text}
        </Text>
      </View>
    );
  }

  const times = STEPS.map((step) => step.at(order));
  return (
    <View testID="order-timeline">
      {STEPS.map((step, index) => {
        const at = times[index];
        const done = at !== null;
        const last = index === STEPS.length - 1;
        const nextDone = !last && times[index + 1] !== null;
        const spoken = done ? `${step.label}, ${formatDateTime(at)}` : `${step.label}, not yet`;
        return (
          <View
            key={step.key}
            testID={`timeline-${step.key}`}
            accessible
            accessibilityLabel={spoken}
            accessibilityState={{ checked: done }}
            style={{ flexDirection: "row", gap: space.md }}
          >
            <View style={{ alignItems: "center", width: DOT_SIZE }}>
              <View
                testID={done ? "timeline-dot-done" : "timeline-dot-future"}
                style={{
                  width: DOT_SIZE,
                  height: DOT_SIZE,
                  borderRadius: radius.pill,
                  backgroundColor: done ? colors.successText : FUTURE_DOT,
                }}
              />
              {last ? null : (
                <View
                  style={{
                    flex: 1,
                    width: CONNECTOR_WIDTH,
                    minHeight: space.md,
                    backgroundColor: nextDone ? colors.successText : FUTURE_DOT,
                  }}
                />
              )}
            </View>
            <View style={{ flex: 1, paddingBottom: last ? 0 : space.md }}>
              <Text role="bodyStrong" muted={!done}>
                {step.label}
              </Text>
              {done ? (
                <Text role="small" muted>
                  {formatDateTime(at)}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
