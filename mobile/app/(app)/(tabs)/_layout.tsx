import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useEffect } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../../../src/components/ui";
import { setToastOffset } from "../../../src/components/Toast";
import { colors } from "../../../src/theme/tokens";

const TAB_BAR_HEIGHT = 64;

type IconName = React.ComponentProps<typeof Ionicons>["name"];

// Home is the first tab and the initial route ("/"). Plan 03-14 and later add Cart and Orders
// here, in that order before Account.
const TABS: { name: string; title: string; icon: IconName; iconActive: IconName }[] = [
  { name: "index", title: "Home", icon: "home-outline", iconActive: "home" },
  { name: "categories", title: "Browse", icon: "grid-outline", iconActive: "grid" },
  { name: "account", title: "Account", icon: "person-outline", iconActive: "person" },
];

export default function TabsLayout() {
  const insets = useSafeAreaInsets();

  // Toasts sit above the tab bar.
  useEffect(() => {
    setToastOffset(TAB_BAR_HEIGHT);
    return () => setToastOffset(0);
  }, []);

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
