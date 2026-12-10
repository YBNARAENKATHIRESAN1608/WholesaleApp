// Order detail (UI-SPEC A14): the status chip, the payment chip, the timeline and the saved lines,
// totals, address and notes. Every value is the order's own snapshot, never today's prices (D-21).
import { useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useOrder, type OrderItem } from "../../../src/api/orders";
import { SummaryCard } from "../../../src/components/cart";
import { OrderTimeline, PaymentChip, StatusChip } from "../../../src/components/status";
import { ErrorState, KeyValueRow, ScreenHeader, Skeleton, Text } from "../../../src/components/ui";
import { formatMoney, formatQty } from "../../../src/lib/format";
import { colors, space } from "../../../src/theme/tokens";

/** "Premium Tea 250 g × 24" and the line total, in the same look as KeyValueRow but the name wraps. */
function ItemRow({ item }: { item: OrderItem }) {
  const name = item.unit ? `${item.product_name} ${item.unit}` : item.product_name;
  return (
    <View
      testID="order-item"
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: space.md,
        paddingVertical: space.sm,
        borderBottomWidth: 1,
        borderBottomColor: colors.hairline,
      }}
    >
      <Text role="body" muted style={{ flexShrink: 1 }}>
        {`${name} × ${formatQty(item.quantity)}`}
      </Text>
      <Text role="bodyStrong" style={{ fontVariant: ["tabular-nums"], textAlign: "right" }}>
        {formatMoney(item.line_total)}
      </Text>
    </View>
  );
}

export default function OrderDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const orderQuery = useOrder(id);
  const order = orderQuery.data;

  const toOrders = () => router.dismissTo("/orders");

  let body;
  if (orderQuery.isPending) {
    body = <Skeleton rows={4} />;
  } else if (!order) {
    body = <ErrorState things="this order" onRetry={() => void orderQuery.refetch()} />;
  } else {
    body = (
      <View style={{ gap: space.md }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md }}>
          <Text role="heading" accessibilityRole="header">
            Status
          </Text>
          <PaymentChip paymentStatus={order.payment_status} />
        </View>
        <OrderTimeline order={order} />

        <Text role="heading" accessibilityRole="header" style={{ marginTop: space.sm }}>
          Items
        </Text>
        <View>
          {order.items.map((item) => (
            <ItemRow key={item.product_id} item={item} />
          ))}
        </View>
        <SummaryCard subtotal={order.subtotal} gst={order.gst_total} total={order.total} />

        <View>
          <KeyValueRow label="Deliver to" value={order.delivery_address} />
          {order.notes ? <KeyValueRow label="Notes" value={order.notes} /> : null}
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScreenHeader
        title={order?.order_no ?? "Order"}
        backLabel="My orders"
        onBack={toOrders}
        right={order ? <View style={{ paddingRight: space.sm }}><StatusChip status={order.status} /></View> : null}
      />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: space.md, paddingBottom: space.lg + insets.bottom }}
        keyboardShouldPersistTaps="handled"
      >
        {body}
      </ScrollView>
    </View>
  );
}
