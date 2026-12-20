// Order detail (UI-SPEC A14, A5): the status chip, the timeline, the Payment card (method, status,
// next step by state, invoice download) and the saved lines, totals, address and notes. Every value is
// the order's own snapshot, never today's prices (D-21); every payment state comes from the server.
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isOrderId, useCancelOrder, useOrder, type OrderItem, type OrderOut } from "../../../src/api/orders";
import { SummaryCard } from "../../../src/components/cart";
import { ConfirmSheet } from "../../../src/components/ConfirmSheet";
import { InvoiceButton } from "../../../src/components/payment";
import { useReorderAction } from "../../../src/components/reorder";
import { OrderTimeline, PaymentChip, StatusChip } from "../../../src/components/status";
import { useToast } from "../../../src/components/Toast";
import {
  Button,
  Callout,
  type CalloutTone,
  EmptyState,
  ErrorState,
  KeyValueRow,
  ScreenHeader,
  Skeleton,
  Text,
} from "../../../src/components/ui";
import { ApiError, errorMessage } from "../../../src/lib/api";
import { formatDate, formatDateTime, formatDeadline, formatMoney, formatQty } from "../../../src/lib/format";
import { colors, space } from "../../../src/theme/tokens";

const ALREADY_CONFIRMED =
  "The shop has already confirmed this order, so it cannot be cancelled here. Please call the shop.";

const CANCEL_BODY = "The items go back on the shop's shelf. You can place a new order any time.";
/** Added to the Cancel order sheet only when the order is already paid (UI-SPEC A5). */
const CANCEL_PAID_LINE = "You have already paid for this order. The shop will return your money. This can take a few days.";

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
  const notice = paymentNotice(order);
  // A credit order has no invoice until the shop confirms it (D-14): say so instead of showing a button.
  const invoicePending = order.payment_method === "credit" && !order.invoice && order.status === "placed";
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
      {notice ? (
        <View style={{ marginTop: space.sm }}>
          <Callout tone={notice.tone}>{notice.text}</Callout>
        </View>
      ) : null}
      {invoicePending ? (
        <Text role="small" muted style={{ marginTop: space.sm }}>
          {INVOICE_PENDING}
        </Text>
      ) : null}
    </View>
  );
}

const INVOICE_PENDING = "Your invoice will be ready when the shop confirms this order.";

/**
 * What the member is told under the Payment rows (UI-SPEC A5 table). Every branch reads the server's own
 * fields (`payment_state`, `needs_review`, `cancel_reason`, `can_pay`); the app adds no payment rule.
 */
function paymentNotice(order: OrderOut): { tone: CalloutTone; text: string } | null {
  if (order.payment_state === "refunded") {
    const when = order.refunded_at ? ` on ${formatDate(order.refunded_at)}` : "";
    return { tone: "info", text: `Your payment was refunded${when}. Banks usually show it in 5 to 7 working days.` };
  }
  if (order.status === "cancelled") {
    if (order.needs_review) {
      return {
        tone: "warning",
        text: "This order was cancelled after you paid. The shop will return your money. If you do not hear from the shop, please call.",
      };
    }
    if (order.cancel_reason === "expired" && order.payment_state !== "paid") {
      return { tone: "info", text: "This order was cancelled because it was not paid in time." };
    }
    return null;
  }
  if (order.can_pay && order.payment_due_at) {
    return { tone: "warning", text: `Pay before ${formatDeadline(order.payment_due_at)}. After that the order is cancelled.` };
  }
  if (order.payment_state === "credit_unpaid") {
    return { tone: "info", text: "You will pay the shop later, as agreed. The shop will tell you how." };
  }
  if (
    order.payment_method === "online" &&
    !order.can_pay &&
    (order.payment_state === "pending" || order.payment_state === "failed")
  ) {
    // Not payable while still Placed means the time ran out and the sweep is about to cancel it;
    // otherwise the shop has already confirmed the order, which closes online payment.
    if (order.status === "placed") {
      return {
        tone: "warning",
        text: "The payment time ran out. This order is being cancelled and the items go back on the shelf.",
      };
    }
    return {
      tone: "info",
      text: "Online payment is closed because the shop has confirmed this order. Pay the shop directly; the shop will mark it paid.",
    };
  }
  return null;
}

export default function OrderDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const orderQuery = useOrder(isOrderId(id) ? id : undefined); // no request for a non-UUID id
  const order = orderQuery.data;
  const cancelOrder = useCancelOrder();
  const reorder = useReorderAction(() => router.dismissTo("/cart"));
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
          {order.can_pay ? (
            <Button label={`Pay ${formatMoney(order.total)} now`} onPress={() => router.push(`/payment/${order.id}`)} />
          ) : null}
          <Button
            variant={order.can_pay ? "secondary" : "primary"}
            label="Reorder items"
            pendingLabel="Adding to cart"
            pending={reorder.pendingId === order.id}
            onPress={() => reorder.reorderOrder(order.id)}
          />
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
        body={order && order.payment_state === "paid" ? `${CANCEL_BODY}\n\n${CANCEL_PAID_LINE}` : CANCEL_BODY}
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
