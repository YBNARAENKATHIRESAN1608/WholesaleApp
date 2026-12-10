// Status chips (UI-SPEC "StatusChip" and the Color table). Always an icon plus a word, never colour alone.
import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { chip, radius, space } from "../theme/tokens";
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

const PAYMENT_STATUS: Record<string, ChipLook> = {
  pending: { label: "Payment pending", icon: "time-outline", ...chip.paymentPending },
  paid: { label: "Paid", icon: "checkmark-circle-outline", ...chip.delivered },
  failed: { label: "Payment failed", icon: "alert-circle-outline", ...chip.cancelled },
  refunded: { label: "Refunded", icon: "return-down-back-outline", ...chip.neutral },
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
  /** pending (the only value in Phase 3), paid, failed or refunded. */
  paymentStatus: string;
}

export function PaymentChip({ paymentStatus }: PaymentChipProps) {
  const look = PAYMENT_STATUS[paymentStatus] ?? {
    label: capitalise(paymentStatus),
    icon: "ellipse-outline" as IconName,
    ...chip.neutral,
  };
  return <Chip look={look} testID="payment-chip" />;
}

/** The neutral "Coming soon" chip beside Pay online. */
export function ComingSoonChip() {
  return <Chip look={{ label: "Coming soon", icon: "time-outline", ...chip.neutral }} testID="coming-soon-chip" />;
}
