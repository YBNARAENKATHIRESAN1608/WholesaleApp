// Cart pieces shared by the screens: the floating cart bar, the quantity Stepper, the cart line and
// the summary card (Subtotal, GST, Total as the server sent them).
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { AccessibilityInfo, Animated, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { issueMessage, useCart, type CartLine as CartLineData } from "../api/cart";
import { displayName } from "../api/catalogue";
import { formatMoney, formatQty, plural } from "../lib/format";
import { lineTotalPaise, paiseToString, toPaise } from "../lib/qty";
import { colors, radius, shadow, space } from "../theme/tokens";
import { ProductImage } from "./catalogue";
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

// ---------------------------------------------------------------------------------------------
// Stepper

const REPEAT_DELAY_MS = 400;
const REPEAT_EVERY_MS = 1000 / 6; // about 6 times a second

interface StepButtonProps {
  glyph: "add" | "remove";
  label: string;
  onStep: () => void;
  disabled?: boolean;
}

/** A 48dp button. A tap steps once; holding for 400 ms steps, then repeats about 6 times a second. */
function StepButton({ glyph, label, onStep, disabled = false }: StepButtonProps) {
  const latest = useRef(onStep);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    latest.current = onStep;
  }, [onStep]);

  const stop = useCallback(() => {
    if (timer.current) {
      clearInterval(timer.current);
      timer.current = null;
    }
  }, []);

  useEffect(() => stop, [stop]);

  const startRepeating = () => {
    stop();
    latest.current();
    timer.current = setInterval(() => latest.current(), REPEAT_EVERY_MS);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onStep}
      onLongPress={startRepeating}
      delayLongPress={REPEAT_DELAY_MS}
      onPressOut={stop}
      android_ripple={{ color: colors.accentTint, borderless: true, radius: 24 }}
      style={({ pressed }) => ({
        width: 48,
        height: 48,
        borderRadius: radius.pill,
        backgroundColor: colors.accentTint,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.4 : pressed ? 0.85 : 1,
      })}
    >
      <Ionicons
        name={glyph}
        size={24}
        color={colors.accentPressed}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </Pressable>
  );
}

export interface StepperProps {
  value: number;
  /** What the quantity counts, spoken after the number: "units". */
  unit: string;
  /** The step, for the labels "Increase quantity of {name} by {step}". */
  step: number;
  productName: string;
  onIncrement: () => void;
  /** Called at the minimum too: the screen decides what to say (the stepper never goes below it). */
  onDecrement: () => void;
  disabled?: boolean;
}

/** Pill with minus, the number and plus (48 + 48 + 48). The number cell is the adjustable element. */
export function Stepper({ value, unit, step, productName, onIncrement, onDecrement, disabled = false }: StepperProps) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        height: 48,
        borderRadius: radius.pill,
        borderWidth: 1.5,
        borderColor: colors.accent,
        backgroundColor: colors.white,
        alignSelf: "flex-start",
      }}
    >
      <StepButton
        glyph="remove"
        label={`Decrease quantity of ${productName} by ${step}`}
        onStep={onDecrement}
        disabled={disabled}
      />
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`Quantity of ${productName}`}
        accessibilityValue={{ text: `${value} ${unit}` }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          if (disabled) return;
          if (event.nativeEvent.actionName === "increment") onIncrement();
          else if (event.nativeEvent.actionName === "decrement") onDecrement();
        }}
        style={{ minWidth: 48, paddingHorizontal: space.xs, alignItems: "center", justifyContent: "center" }}
      >
        <Text role="bodyStrong" style={{ fontVariant: ["tabular-nums"] }}>
          {formatQty(value)}
        </Text>
      </View>
      <StepButton
        glyph="add"
        label={`Increase quantity of ${productName} by ${step}`}
        onStep={onIncrement}
        disabled={disabled}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Summary card

export interface SummaryCardProps {
  /** Server strings such as "4680.00". The card does no arithmetic. */
  subtotal: string;
  gst: string;
  total: string;
  /** When given the first row reads "Subtotal (2 items)" (Checkout). */
  itemCount?: number;
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: space.md }}>
      <Text role="body" muted style={{ flexShrink: 1 }}>
        {label}
      </Text>
      <Text role="bodyStrong" style={{ fontVariant: ["tabular-nums"], textAlign: "right" }}>
        {value}
      </Text>
    </View>
  );
}

/** The `#f7f9fb` card: Subtotal, GST, a dashed divider, then the Total in Heading. */
export function SummaryCard({ subtotal, gst, total, itemCount }: SummaryCardProps) {
  return (
    <View
      testID="summary-card"
      accessibilityLiveRegion="polite"
      style={{ backgroundColor: colors.summaryCard, borderRadius: radius.lg, padding: space.md, gap: space.sm }}
    >
      <SummaryRow label={itemCount === undefined ? "Subtotal" : `Subtotal (${plural(itemCount, "item")})`} value={formatMoney(subtotal)} />
      <SummaryRow label="GST" value={formatMoney(gst)} />
      <View style={{ borderTopWidth: 1, borderStyle: "dashed", borderColor: colors.fieldBorder, marginVertical: space.xs }} />
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: space.md }}>
        <Text role="heading">Total</Text>
        <Text role="heading" style={{ fontVariant: ["tabular-nums"], textAlign: "right", flexShrink: 1 }}>
          {formatMoney(total)}
        </Text>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Cart line

export interface CartLineProps {
  line: CartLineData;
  /** The quantity shown: the server's, or the one the retailer has just tapped to (not sent yet). */
  quantity: number;
  onIncrement: () => void;
  onDecrement: () => void;
  onRemove: () => void;
  /** A removal is on its way: the line is not interactive. */
  removing?: boolean;
}

/** One cart line: image, name, "₹100.00 × 24 = ₹2,400.00", stepper, trash button, and any problem sentences. */
export function CartLine({ line, quantity, onIncrement, onDecrement, onRemove, removing = false }: CartLineProps) {
  const name = displayName(line);
  // The server's figure when it matches the quantity shown; otherwise display-only integer paise.
  const subtotal =
    quantity === line.quantity
      ? line.line_subtotal
      : paiseToString(lineTotalPaise(toPaise(line.price), quantity, line.gst_rate).sub);
  const hasIssues = line.issues.length > 0;

  return (
    <View
      testID="cart-line"
      style={[
        {
          backgroundColor: colors.card,
          borderRadius: radius.lg,
          padding: space.sm + space.xs,
          gap: space.sm,
          borderWidth: 1.5,
          borderColor: hasIssues ? colors.destructive : "transparent",
          opacity: removing ? 0.6 : 1,
        },
        shadow.card,
      ]}
    >
      <View style={{ flexDirection: "row", gap: space.sm + space.xs }}>
        <ProductImage path={line.thumb_url} icon={line.icon} name={name} width={72} height={72} radius={radius.md} />
        <View style={{ flex: 1, gap: space.xs }}>
          <Text role="bodyStrong" numberOfLines={2}>
            {name}
          </Text>
          <Text role="small" muted>
            {`${formatMoney(line.price)} × ${formatQty(quantity)} = `}
            <Text role="bodyStrong">{formatMoney(subtotal)}</Text>
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
        <Stepper
          value={quantity}
          unit="units"
          step={line.qty_step}
          productName={name}
          onIncrement={onIncrement}
          onDecrement={onDecrement}
          disabled={removing}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Remove ${name} from cart`}
          accessibilityState={{ disabled: removing }}
          disabled={removing}
          onPress={onRemove}
          android_ripple={{ color: colors.destructiveTint, borderless: true, radius: 24 }}
          style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons
            name="trash-outline"
            size={24}
            color={colors.destructive}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </Pressable>
      </View>
      {line.issues.map((issue) => (
        <View key={issue} style={{ flexDirection: "row", alignItems: "flex-start", gap: space.xs }}>
          <Ionicons
            name="alert-circle"
            size={20}
            color={colors.destructive}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
          <Text role="small" color={colors.destructive} style={{ flex: 1 }}>
            {issueMessage(issue, line)}
          </Text>
        </View>
      ))}
    </View>
  );
}
