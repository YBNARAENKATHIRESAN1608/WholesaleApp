// Notifications (NTF-01): what happened to the member's orders and money, newest first, grouped by day.
// Every row is written by the server when the event happens, so this works with or without push. Tapping a
// row marks it read and opens its order.
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo } from "react";
import { ActivityIndicator, Pressable, SectionList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useMarkRead, useNotifications, type InboxItem } from "../../src/api/notifications";
import { isOrderId } from "../../src/api/orders";
import { NotificationRow, groupByDay } from "../../src/components/inbox";
import { Button, EmptyState, ErrorState, ScreenHeader, Skeleton, Text } from "../../src/components/ui";
import { colors, space } from "../../src/theme/tokens";

export default function NotificationsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const query = useNotifications();
  const markRead = useMarkRead();

  const { refetch, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = query;
  const markAll = markRead.mutate;

  // Coming back to this screen (for example from an order) shows the latest rows.
  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );

  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const sections = useMemo(() => groupByDay(items), [items]);
  const unreadCount = query.data?.pages[0]?.unread_count ?? 0;

  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  const open = useCallback(
    (item: InboxItem) => {
      if (item.read_at === null) markRead.mutate([item.id]);
      if (item.order_id && isOrderId(item.order_id)) router.push(`/order/${item.order_id}`);
    },
    [markRead, router],
  );

  const refreshing = query.isRefetching && !isFetchingNextPage;

  let body;
  if (query.isPending) {
    body = (
      <View style={{ padding: space.md }}>
        <Skeleton rows={5} />
      </View>
    );
  } else if (!query.data) {
    body = <ErrorState things="your notifications" onRetry={() => void refetch()} />;
  } else if (items.length === 0) {
    body = (
      <EmptyState
        icon="notifications-outline"
        title="No notifications yet"
        body="Updates about your orders and payments will appear here."
      />
    );
  } else {
    body = (
      <View style={{ flex: 1, opacity: refreshing ? 0.6 : 1 }} testID="notification-list">
        <SectionList
          testID="notification-list-items"
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          refreshing={refreshing}
          onRefresh={() => void refetch()}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          contentContainerStyle={{ paddingHorizontal: space.md, paddingTop: space.xs, paddingBottom: space.lg }}
          ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
          renderSectionHeader={({ section }) => (
            <View style={{ paddingTop: space.md, paddingBottom: space.sm }}>
              <Text role="label" muted accessibilityRole="header">
                {section.title}
              </Text>
            </View>
          )}
          renderItem={({ item }) => <NotificationRow item={item} onPress={open} />}
          ListFooterComponent={
            isFetchingNextPage ? (
              <View style={{ paddingVertical: space.md, alignItems: "center" }}>
                <ActivityIndicator color={colors.accent} accessibilityLabel="Loading more notifications" />
              </View>
            ) : isFetchNextPageError ? (
              <View style={{ paddingVertical: space.md, alignItems: "center", gap: space.sm }}>
                <Text role="body" muted style={{ textAlign: "center" }}>
                  We could not load more notifications.
                </Text>
                <Button label="Load more notifications" variant="secondary" onPress={() => void fetchNextPage()} />
              </View>
            ) : undefined
          }
        />
      </View>
    );
  }

  return (
    <View testID="notifications-screen" style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScreenHeader
        title="Notifications"
        backLabel="Home"
        onBack={() => router.back()}
        right={
          unreadCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mark all read"
              accessibilityState={{ disabled: markRead.isPending }}
              disabled={markRead.isPending}
              onPress={() => markAll(undefined)}
              style={{ minHeight: 48, paddingHorizontal: space.sm, justifyContent: "center" }}
            >
              <Text role="label" color={colors.accent}>
                Mark all read
              </Text>
            </Pressable>
          ) : null
        }
      />
      {body}
    </View>
  );
}
