// Order detail (UI-SPEC A14): the status chip, the payment chip, the timeline and the saved lines,
// totals, address and notes. Every value is the order's own snapshot, never today's prices (D-21).
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isOrderId, useCancelOrder, useOrder, useReorder, type OrderItem, type OrderOut } from "../../../src/api/orders";
import { SummaryCard } from "../../../src/components/cart";
import { ConfirmSheet } from "../../../src/components/ConfirmSheet";
import { InvoiceButton } from "../../../src/components/payment";
import { OrderTimeline, PaymentChip, StatusChip } from "../../../src/components/status";
import { useToast } from "../../../src/components/Toast";
import { Button, EmptyState, ErrorState, KeyValueRow, ScreenHeader, Skeleton, Text } from "../../../src/components/ui";
import { ApiError, errorMessage } from "../../../src/lib/api";
import { formatDateTime, formatMoney, formatQty, plural } from "../../../src/lib/format";
import { colors, space } from "../../../src/theme/tokens";

const ALREADY_CONFIRMED =
  "The shop has already confirmed this order, so it cannot be cancelled here. Please call the shop.";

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

/** A KeyValueRow whose value is a chip (the payment status), in the same look as the text rows. */
function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        gap: space.md,
        paddingVertical: space.sm,
        borderBottomWidth: 1,
        borderBottomColor: colors.hairline,
      }}
    >
      <Text role="body" muted>
        {label}
      </Text>
      {children}
    </View>
  );
}

/** The "Payment" card (UI-SPEC A5): method, status, paid or refunded date and the invoice number. */
function PaymentCard({ order }: { order: OrderOut }) {
  return (
    <View testID="payment-card">
      <Text role="heading" accessibilityRole="header" style={{ marginBottom: space.xs }}>
        Payment
      </Text>
      <KeyValueRow label="Method" value={order.payment_method === "credit" ? "On credit" : "Online"} />
      {order.payment_state === "none" ? null : (
        <ChipRow label="Status">
          <PaymentChip paymentState={order.payment_state} />
        </ChipRow>
      )}
      {order.paid_at && order.payment_state === "paid" ? (
        <KeyValueRow label="Paid on" value={formatDateTime(order.paid_at)} />
      ) : null}
      {order.refunded_at && order.payment_state === "refunded" ? (
        <KeyValueRow label="Refunded on" value={formatDateTime(order.refunded_at)} />
      ) : null}
      {order.invoice ? <KeyValueRow label="Invoice" value={order.invoice.number} /> : null}
    </View>
  );
}

export default function OrderDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const orderQuery = useOrder(isOrderId(id) ? id : undefined); // no request for a non-UUID id
  const order = orderQuery.data;
  const cancelOrder = useCancelOrder();
  const reorder = useReorder();
  const [confirming, setConfirming] = useState(false);

  const toOrders = () => router.dismissTo("/orders");

  const confirmCancel = () => {
    if (!order) return;
    cancelOrder.mutate(order.id, {
      onSuccess: () => {
        setConfirming(false);
        toast.show("Order cancelled.", { tone: "success" });
      },
      onError: (error) => {
        setConfirming(false);
        const status = error instanceof ApiError ? error.status : 0;
        // 409: the shop confirmed it first. 404: it is gone. Either way the detail is read again.
        if (status === 409 || status === 404) void orderQuery.refetch();
        toast.show(status === 409 ? ALREADY_CONFIRMED : errorMessage(error), { tone: "error" });
      },
    });
  };

  const reorderItems = () => {
    if (!order) return;
    reorder.mutate(order.id, {
      onSuccess: (result) => {
        const skipped = result.skipped.length;
        const message =
          result.added === 0
            ? `Nothing could be added to your cart. ${skipped} could not be added.`
            : skipped > 0
              ? `Added ${plural(result.added, "item")} to your cart. ${skipped} could not be added.`
              : `Added ${plural(result.added, "item")} to your cart.`;
        toast.show(message, { tone: skipped > 0 ? "info" : "success" });
        router.dismissTo("/cart");
      },
      onError: (error) => toast.show(errorMessage(error), { tone: "error" }),
    });
  };

  // A non-UUID id is never sent to the server: it is simply not an order (IN-07).
  const notFound = !isOrderId(id) || (orderQuery.error instanceof ApiError && orderQuery.error.status === 404);

  let body;
  if (notFound) {
    body = (
      <EmptyState
        icon="receipt-outline"
        title="We could not find that order"
        body="It may have been removed."
        action={<Button label="View my orders" onPress={toOrders} />}
      />
    );
  } else if (orderQuery.isPending) {
    body = <Skeleton rows={4} />;
  } else if (!order) {
    body = <ErrorState things="this order" onRetry={() => void orderQuery.refetch()} />;
  } else {
    body = (
      <View style={{ gap: space.md }}>
        <Text role="heading" accessibilityRole="header">
          Status
        </Text>
        <OrderTimeline order={order} />

        <PaymentCard order={order} />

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

        <View style={{ gap: space.sm, marginTop: space.sm }}>
          <Button label="Reorder items" pendingLabel="Adding to cart" pending={reorder.isPending} onPress={reorderItems} />
          {order.invoice ? <InvoiceButton orderId={order.id} invoiceNo={order.invoice.number} /> : null}
          {order.can_cancel ? (
            <Button variant="destructiveOutline" label="Cancel order" onPress={() => setConfirming(true)} />
          ) : null}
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
      <ConfirmSheet
        visible={confirming && Boolean(order)}
        title={`Cancel order ${order?.order_no ?? ""}?`}
        body="The items go back on the shop's shelf. You can place a new order any time."
        safeLabel="Keep order"
        destructiveLabel="Cancel order"
        pendingLabel="Cancelling order"
        pending={cancelOrder.isPending}
        onSafe={() => setConfirming(false)}
        onDestructive={confirmCancel}
      />
    </View>
  );
}
