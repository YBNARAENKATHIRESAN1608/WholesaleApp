// Inbox building blocks of the member app (NTF-01): the Home bell with its unread badge, and (further
// down) the rows of the Notifications screen. They show data they are given; screens own the queries.
import { Ionicons } from "@expo/vector-icons";
import { Pressable, View } from "react-native";

import { colors, radius } from "../theme/tokens";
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
