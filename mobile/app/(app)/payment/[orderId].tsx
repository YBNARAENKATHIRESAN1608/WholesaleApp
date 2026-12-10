// Payment placeholder (UI-SPEC A11, D-08). Phase 4 replaces the Callout with the Razorpay "Pay"
// button on this same route and layout. No back button: Android back goes to the Orders tab, never
// into Checkout.
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { BackHandler, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useOrder } from "../../../src/api/orders";
import { PaymentChip } from "../../../src/components/status";
import { Button, Callout, ErrorState, ScreenHeader, Skeleton, Text } from "../../../src/components/ui";
import { formatMoney } from "../../../src/lib/format";
import { colors, radius, space } from "../../../src/theme/tokens";

export default function PaymentScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const orderQuery = useOrder(orderId);
  const order = orderQuery.data;

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      router.replace("/orders");
      return true;
    });
    return () => subscription.remove();
  }, [router]);

  let body;
  if (orderQuery.isPending) {
    body = <Skeleton rows={2} />;
  } else if (!order) {
    body = <ErrorState things="this order" onRetry={() => void orderQuery.refetch()} />;
  } else {
    body = (
      <View style={{ gap: space.lg }}>
        <View style={{ alignItems: "center", gap: space.sm }}>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: radius.pill,
              backgroundColor: colors.peach,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ionicons
              name="card-outline"
              size={32}
              color={colors.accentPressed}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          </View>
          <Text role="body" muted>{`Order ${order.order_no}`}</Text>
          <Text role="display" accessibilityLabel={`Total ${formatMoney(order.total)}`}>
            {formatMoney(order.total)}
          </Text>
          <PaymentChip paymentStatus={order.payment_status} />
        </View>
        <Callout tone="info">Online payment will be enabled soon. Your order is saved and the shop can see it.</Callout>
        <Button label="See order confirmation" onPress={() => router.replace(`/confirmation/${order.id}`)} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScreenHeader title="Payment" />
      <ScrollView
        contentContainerStyle={{ padding: space.md, paddingBottom: space.lg + insets.bottom }}
        keyboardShouldPersistTaps="handled"
      >
        {body}
      </ScrollView>
    </View>
  );
}
