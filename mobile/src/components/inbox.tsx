// Inbox building blocks of the member app (NTF-01): the Home bell with its unread badge, and (further
// down) the rows of the Notifications screen. They show data they are given; screens own the queries.
import { Ionicons } from "@expo/vector-icons";
import { Pressable, View } from "react-native";

import type { InboxItem } from "../api/notifications";
import { formatDate, formatDateTime } from "../lib/format";
import { colors, radius, shadow, space } from "../theme/tokens";
import { Text } from "./ui";

/** The text on the badge: nothing at 0, the number up to 9, then "9+". */
export function badgeText(count: number): string | null {
  if (!(count > 0)) return null;
  return count > 9 ? "9+" : String(Math.trunc(count));
}

export interface NotificationBellProps {
  count: number;
  onPress: () => void;
}

/** A 48x48 bell on the Home header. The label always carries the real count, even when the badge says "9+". */
export function NotificationBell({ count, onPress }: NotificationBellProps) {
  const text = badgeText(count);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Notifications, ${count} unread`}
      onPress={onPress}
      android_ripple={{ color: colors.hairline, borderless: true, radius: 24 }}
      style={({ pressed }) => ({
        width: 48,
        height: 48,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Ionicons name="notifications-outline" size={24} color={colors.white} />
      </View>
      {text ? (
        <View
          testID="notification-badge"
          style={{
            position: "absolute",
            top: 2,
            right: 2,
            minWidth: 20,
            height: 20,
            paddingHorizontal: 4,
            borderRadius: radius.pill,
            backgroundColor: colors.destructive,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text role="label" color={colors.white} maxScale={1} style={{ lineHeight: 20 }}>
            {text}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export interface InboxSection {
  title: string;
  data: InboxItem[];
}

/**
 * Rows grouped under "Today", "Yesterday" or the date, in the order given (newest first). Days are India
 * days, the same way every date in the app is shown. `now` is only for tests.
 */
export function groupByDay(items: InboxItem[], now: Date = new Date()): InboxSection[] {
  const today = formatDate(now.toISOString());
  const yesterday = formatDate(new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString());
  const sections: InboxSection[] = [];
  for (const item of items) {
    const day = formatDate(item.created_at);
    const title = day === today ? "Today" : day === yesterday ? "Yesterday" : day;
    const last = sections[sections.length - 1];
    if (last && last.title === title) last.data.push(item);
    else sections.push({ title, data: [item] });
  }
  return sections;
}

export interface NotificationRowProps {
  item: InboxItem;
  onPress: (item: InboxItem) => void;
}

/** One inbox row: a dot and a bold title while unread, then the words and the time. */
export function NotificationRow({ item, onPress }: NotificationRowProps) {
  const unread = item.read_at === null;
  return (
    <Pressable
      testID="notification-row"
      accessibilityRole="button"
      accessibilityLabel={`${item.title}. ${item.body}. ${unread ? "Unread" : "Read"}`}
      onPress={() => onPress(item)}
      android_ripple={{ color: colors.hairline }}
      style={({ pressed }) => [
        {
          minHeight: 64,
          flexDirection: "row",
          alignItems: "flex-start",
          gap: space.sm,
          borderRadius: radius.lg,
          backgroundColor: colors.card,
          padding: space.md,
          opacity: pressed ? 0.85 : 1,
        },
        shadow.card,
      ]}
    >
      <View style={{ width: 8, paddingTop: space.sm }}>
        {unread ? (
          <View
            testID="unread-dot"
            style={{ width: 8, height: 8, borderRadius: radius.pill, backgroundColor: colors.accent }}
          />
        ) : null}
      </View>
      <View style={{ flex: 1, gap: space.xs }}>
        <Text role={unread ? "bodyStrong" : "body"}>{item.title}</Text>
        <Text role="small" muted>
          {item.body}
        </Text>
        <Text role="small" muted>
          {formatDateTime(item.created_at)}
        </Text>
      </View>
    </Pressable>
  );
}
