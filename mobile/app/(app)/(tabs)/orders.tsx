// My orders (UI-SPEC A13): the member's own orders, newest first, 20 per page with pull to refresh
// and infinite scroll. Every row is the saved order; tapping it opens the detail (ORD-02).
import { useRouter } from "expo-router";
import { useCallback, useMemo } from "react";
import { ActivityIndicator, FlatList, Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useOrders, type OrderSummary } from "../../../src/api/orders";
import { useReorderAction } from "../../../src/components/reorder";
import { PaymentChip, StatusChip } from "../../../src/components/status";
import { Button, EmptyState, ErrorState, ScreenHeader, Skeleton, Text } from "../../../src/components/ui";
import { formatDate, formatMoney, plural } from "../../../src/lib/format";
import { colors, radius, shadow, space } from "../../../src/theme/tokens";

/** From this font scale the card stacks its parts so "ORD/26-27/00001" is never squeezed or clipped. */
const STACK_FROM_FONT_SCALE = 1.15;

function OrderCard({
  order,
  stacked,
  onOpen,
  pendingId,
  onReorder,
}: {
  order: OrderSummary;
  stacked: boolean;
  onOpen: (order: OrderSummary) => void;
  pendingId: string | null;
  onReorder: (order: OrderSummary) => void;
}) {
  const itemsAndDate = `${formatDate(order.placed_at)} · ${plural(order.item_count, "item")}`;
  const who = (
    <View style={{ flexShrink: 1, gap: space.xs }}>
      <Text role="bodyStrong">{order.order_no}</Text>
      <Text role="small" muted>
        {itemsAndDate}
      </Text>
      <PaymentChip paymentState={order.payment_state} />
    </View>
  );
  const money = (
    <View style={{ alignItems: stacked ? "flex-start" : "flex-end", gap: space.xs, flexShrink: 0 }}>
      <Text role="bodyStrong" style={{ fontVariant: ["tabular-nums"] }}>
        {formatMoney(order.total)}
      </Text>
      <StatusChip status={order.status} />
    </View>
  );
  // The Reorder button is a sibling of the tappable area, not inside it: a nested button would be hidden
  // from screen readers and would also open the order.
  return (
    <View style={[{ borderRadius: radius.lg, backgroundColor: colors.card }, shadow.card]}>
      <Pressable
        testID="order-card"
        accessibilityRole="button"
        accessibilityLabel={`Order ${order.order_no}, ${itemsAndDate}, total ${formatMoney(order.total)}`}
        onPress={() => onOpen(order)}
        android_ripple={{ color: colors.hairline }}
        style={({ pressed }) => ({
          minHeight: order.payment_state === "none" ? 72 : 96, // two chips: taller, and it grows with the font
          borderTopLeftRadius: radius.lg,
          borderTopRightRadius: radius.lg,
          padding: space.md,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        {stacked ? (
          <View style={{ gap: space.sm }}>
            {who}
            {money}
          </View>
        ) : (
          <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: space.md }}>
            {who}
            {money}
          </View>
        )}
      </Pressable>
      <View
        style={{
          borderTopWidth: 1,
          borderTopColor: colors.hairline,
          flexDirection: "row",
          justifyContent: "flex-end",
          paddingHorizontal: space.sm,
        }}
      >
        <Button
          variant="text"
          icon="repeat-outline"
          label="Reorder"
          pendingLabel="Adding to cart"
          accessibilityLabel={`Reorder items from ${order.order_no}`}
          pending={pendingId === order.id}
          disabled={pendingId !== null && pendingId !== order.id}
          onPress={() => onReorder(order)}
        />
      </View>
    </View>
  );
}

export default function OrdersScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale >= STACK_FROM_FONT_SCALE;
  const query = useOrders();

  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = query;

  const open = useCallback((order: OrderSummary) => router.push(`/order/${order.id}`), [router]);
  // navigate (not push) switches to the Cart tab.
  const reorder = useReorderAction(() => router.navigate("/cart"));

  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  // A pull to refresh or a background refetch keeps the rows on screen, dimmed to 60%.
  const refreshing = query.isRefetching && !isFetchingNextPage;

  let body;
  if (query.isPending) {
    body = (
      <View style={{ padding: space.md }}>
        <Skeleton rows={5} />
      </View>
    );
  } else if (!query.data) {
    body = <ErrorState things="your orders" onRetry={() => void query.refetch()} />;
  } else if (items.length === 0) {
    body = (
      <EmptyState
        icon="receipt-outline"
        title="No orders yet"
        body="Your orders will appear here after you place one."
        action={<Button label="Browse products" onPress={() => router.push("/products")} />}
      />
    );
  } else {
    body = (
      <View style={{ flex: 1, opacity: refreshing ? 0.6 : 1 }} testID="order-list">
        <FlatList
          testID="order-list-items"
          data={items}
          extraData={reorder.pendingId}
          keyExtractor={(order) => order.id}
          refreshing={query.isRefetching && !isFetchingNextPage}
          onRefresh={() => void query.refetch()}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          contentContainerStyle={{ paddingHorizontal: space.md, paddingTop: space.xs, paddingBottom: space.lg }}
          ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
          renderItem={({ item }) => (
            <OrderCard
              order={item}
              stacked={stacked}
              onOpen={open}
              pendingId={reorder.pendingId}
              onReorder={(order) => reorder.reorderOrder(order.id)}
            />
          )}
          ListFooterComponent={
            isFetchingNextPage ? (
              <View style={{ paddingVertical: space.md, alignItems: "center" }}>
                <ActivityIndicator color={colors.accent} accessibilityLabel="Loading more orders" />
              </View>
            ) : isFetchNextPageError ? (
              <View style={{ paddingVertical: space.md, alignItems: "center", gap: space.sm }}>
                <Text role="body" muted style={{ textAlign: "center" }}>
                  We could not load more orders.
                </Text>
                <Button label="Load more orders" variant="secondary" onPress={() => void fetchNextPage()} />
              </View>
            ) : undefined
          }
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScreenHeader title="My orders" />
      {body}
    </View>
  );
}
