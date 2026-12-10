// Order confirmation (UI-SPEC A12). The cart is already empty. Android back goes to the Orders tab,
// never back into Checkout or Payment.
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { BackHandler, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useOrder } from "../../../src/api/orders";
import { PaymentChip } from "../../../src/components/status";
import { Button, ErrorState, Skeleton, Text } from "../../../src/components/ui";
import { formatMoney } from "../../../src/lib/format";
import { colors, radius, space } from "../../../src/theme/tokens";

export default function ConfirmationScreen() {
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
      <View style={{ alignItems: "center", gap: space.md }}>
        <View
          testID="confirmation-check"
          style={{
            width: 84,
            height: 84,
            borderRadius: radius.pill,
            backgroundColor: colors.successBackground,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons
            name="checkmark"
            size={48}
            color={colors.successText}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </View>
        <Text role="display" accessibilityRole="header" style={{ textAlign: "center" }}>
          Order placed
        </Text>
        <Text role="body" muted>{`Order ${order.order_no}`}</Text>
        <Text role="display" accessibilityLabel={`Total ${formatMoney(order.total)}`}>
          {formatMoney(order.total)}
        </Text>
        <PaymentChip paymentStatus={order.payment_status} />
        <Text role="body" muted style={{ textAlign: "center" }}>
          The shop has your order. You can follow it in My orders.
        </Text>
        <View style={{ alignSelf: "stretch", gap: space.sm, marginTop: space.md }}>
          <Button label="View order" onPress={() => router.replace(`/order/${order.id}`)} />
          <Button variant="secondary" label="Continue shopping" onPress={() => router.replace("/")} />
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          padding: space.md,
          paddingBottom: space.lg + insets.bottom,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {body}
      </ScrollView>
    </View>
  );
}
