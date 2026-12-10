// Cart pieces shared by the screens: the floating cart bar (and the Stepper, below it).
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { AccessibilityInfo, Animated, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useCart } from "../api/cart";
import { formatMoney, plural } from "../lib/format";
import { colors, radius, space } from "../theme/tokens";
import { Text } from "./ui";

/** Height of the bar, and what a screen adds to its bottom padding while the bar shows. */
export const CART_BAR_HEIGHT = 64;
export const CART_BAR_CLEARANCE = 88;

export interface FloatingCartBarProps {
  /** "tab": inside a tab screen, 12 above the tab bar. "stack": no tab bar, 16 above the bottom inset. */
  placement: "tab" | "stack";
}

/** The green bar with the server cart's line count and total. Shown only while the cart has lines. */
export function FloatingCartBar({ placement }: FloatingCartBarProps) {
  const { data: cart } = useCart();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const slide = useRef(new Animated.Value(0)).current;
  const visible = Boolean(cart && cart.lines.length > 0);

  useEffect(() => {
    if (!visible) {
      slide.setValue(0);
      return;
    }
    let active = true;
    // Slides up in 200 ms; static under reduce-motion.
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!active) return;
      if (reduce) slide.setValue(1);
      else Animated.timing(slide, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    });
    return () => {
      active = false;
    };
  }, [visible, slide]);

  if (!cart || !visible) return null;

  const count = plural(cart.item_count, "item");
  const total = `${formatMoney(cart.total)} incl. GST`;

  return (
    <Animated.View
      style={{
        position: "absolute",
        left: space.md,
        right: space.md,
        bottom: placement === "tab" ? 12 : insets.bottom + space.md,
        opacity: slide,
        transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }],
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View cart, ${count}, total ${formatMoney(cart.total)} including GST`}
        accessibilityLiveRegion="polite"
        onPress={() => router.push("/cart")}
        android_ripple={{ color: "#0d5e42" }}
        style={{
          minHeight: CART_BAR_HEIGHT,
          borderRadius: radius.md,
          backgroundColor: colors.cartGreen,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: space.md,
          gap: space.sm,
          shadowColor: colors.cartGreen,
          shadowOpacity: 0.4,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 6 },
          elevation: 6,
        }}
      >
        <View style={{ flexShrink: 1 }}>
          <Text role="bodyStrong" maxScale={1.15} color={colors.white} numberOfLines={1}>
            {count}
          </Text>
          <Text role="small" maxScale={1.15} color={colors.white} numberOfLines={1}>
            {total}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
          <Text role="bodyStrong" maxScale={1.15} color={colors.white} numberOfLines={1}>
            View cart
          </Text>
          <Ionicons
            name="chevron-forward"
            size={20}
            color={colors.white}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </View>
      </Pressable>
    </Animated.View>
  );
}
