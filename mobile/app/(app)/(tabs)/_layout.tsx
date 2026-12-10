import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../../../src/components/ui";
import { colors } from "../../../src/theme/tokens";

const TAB_BAR_HEIGHT = 64;

type IconName = React.ComponentProps<typeof Ionicons>["name"];

// Plans 03-13 and later add Home, Browse, Cart and Orders here, in that order before Account.
const TABS: { name: string; title: string; icon: IconName; iconActive: IconName }[] = [
  { name: "account", title: "Account", icon: "person-outline", iconActive: "person" },
];

export default function TabsLayout() {
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.white,
          height: TAB_BAR_HEIGHT + insets.bottom,
          paddingBottom: insets.bottom,
          paddingTop: 0,
          borderTopWidth: 0,
          elevation: 12,
          shadowColor: "#50280a",
          shadowOpacity: 0.12,
          shadowRadius: 9,
          shadowOffset: { width: 0, height: -4 },
        },
        tabBarItemStyle: { minHeight: 48, justifyContent: "center" },
      }}
    >
      {/* "/" is a route so the app can open; it has no tab of its own until Home exists. */}
      <Tabs.Screen name="index" options={{ href: null }} />
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tab.title,
            tabBarAccessibilityLabel: tab.title,
            tabBarLabel: ({ focused }) => (
              <Text role={focused ? "label" : "small"} maxScale={1.15} numberOfLines={1} color={focused ? colors.accent : colors.muted}>
                {tab.title}
              </Text>
            ),
            tabBarIcon: ({ focused, color }) => (
              <Ionicons name={focused ? tab.iconActive : tab.icon} size={24} color={color} />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
