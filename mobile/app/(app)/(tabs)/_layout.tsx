import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useCart } from "../../../src/api/cart";
import { plural } from "../../../src/lib/format";
import { Text } from "../../../src/components/ui";
import { setToastOffset } from "../../../src/components/Toast";
import { colors } from "../../../src/theme/tokens";

const TAB_BAR_HEIGHT = 64;

type IconName = React.ComponentProps<typeof Ionicons>["name"];

// Home is the first tab and the initial route ("/"). Cart is third, Orders fourth, Account last.
const TABS: { name: string; title: string; icon: IconName; iconActive: IconName }[] = [
  { name: "index", title: "Home", icon: "home-outline", iconActive: "home" },
  { name: "categories", title: "Browse", icon: "grid-outline", iconActive: "grid" },
  { name: "cart", title: "Cart", icon: "cart-outline", iconActive: "cart" },
  { name: "orders", title: "Orders", icon: "receipt-outline", iconActive: "receipt" },
  { name: "account", title: "Account", icon: "person-outline", iconActive: "person" },
];

/** The green count of distinct cart lines on the Cart icon ("99+" above 99). */
function CartBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <View
      testID="cart-badge"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        top: -6,
        right: -14,
        minWidth: 24,
        height: 24,
        paddingHorizontal: 4,
        borderRadius: 12,
        backgroundColor: colors.cartGreen,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text role="label" maxScale={1} color={colors.white} numberOfLines={1}>
        {count > 99 ? "99+" : String(count)}
      </Text>
    </View>
  );
}

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { data: cart } = useCart();
  const cartCount = cart?.item_count ?? 0;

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
            tabBarAccessibilityLabel:
              tab.name === "cart" && cartCount > 0 ? `Cart, ${plural(cartCount, "item")}` : tab.title,
            tabBarLabel: ({ focused }) => (
              <Text role={focused ? "label" : "small"} maxScale={1.15} numberOfLines={1} color={focused ? colors.accent : colors.muted}>
                {tab.title}
              </Text>
            ),
            tabBarIcon: ({ focused }) => (
              <View>
                <Ionicons name={focused ? tab.iconActive : tab.icon} size={24} color={focused ? colors.accent : colors.muted} />
                {tab.name === "cart" ? <CartBadge count={cartCount} /> : null}
              </View>
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
