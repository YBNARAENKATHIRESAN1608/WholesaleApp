// Toasts (UI-SPEC "Toast" and Interaction Contracts): one at a time from a queue, two lines at most.
// Success and info disappear after 4 seconds, errors after 8 seconds or when dismissed. Never for
// field validation or anything the member must read before continuing (use a Callout for that).
import { Ionicons } from "@expo/vector-icons";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AccessibilityInfo, Animated, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, radius, space } from "../theme/tokens";
import { Text } from "./ui";

export type ToastTone = "success" | "info" | "error";

export interface ToastOptions {
  tone?: ToastTone;
  action?: { label: string; onPress: () => void };
}

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: { label: string; onPress: () => void };
}

export const TOAST_MS: Record<ToastTone, number> = { success: 4000, info: 4000, error: 8000 };

// How far above the bottom edge (plus the safe-area inset) toasts sit. The tab bar and the floating
// cart bar raise it so a toast never covers them.
let toastOffset = 0;
const offsetListeners = new Set<(px: number) => void>();

export function setToastOffset(px: number): void {
  toastOffset = px;
  for (const listener of offsetListeners) listener(px);
}

interface ToastContextValue {
  show: (message: string, options?: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<ToastItem[]>([]);
  const [offset, setOffset] = useState(toastOffset);
  const nextId = useRef(1);

  useEffect(() => {
    offsetListeners.add(setOffset);
    setOffset(toastOffset);
    return () => {
      offsetListeners.delete(setOffset);
    };
  }, []);

  const show = useCallback((message: string, options: ToastOptions = {}) => {
    const item: ToastItem = {
      id: nextId.current++,
      message,
      tone: options.tone ?? "info",
      action: options.action,
    };
    setQueue((prev) => [...prev, item]);
  }, []);

  const dismiss = useCallback((id: number) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const value = useMemo(() => ({ show }), [show]);
  const current = queue[0];

  return (
    <ToastContext.Provider value={value}>
      {children}
      {current ? <ToastView key={current.id} item={current} offset={offset} onDismiss={dismiss} /> : null}
    </ToastContext.Provider>
  );
}

function ToastView({
  item,
  offset,
  onDismiss,
}: {
  item: ToastItem;
  offset: number;
  onDismiss: (id: number) => void;
}) {
  const insets = useSafeAreaInsets();
  const slide = useRef(new Animated.Value(24)).current;
  const fade = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const timer = setTimeout(() => onDismiss(item.id), TOAST_MS[item.tone]);
    return () => clearTimeout(timer);
  }, [item.id, item.tone, onDismiss]);

  // A short slide in; skipped when the phone asks for reduced motion.
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => {
        if (!active) return;
        if (reduce) {
          slide.setValue(0);
          fade.setValue(1);
          return;
        }
        Animated.parallel([
          Animated.timing(slide, { toValue: 0, duration: 180, useNativeDriver: true }),
          Animated.timing(fade, { toValue: 1, duration: 180, useNativeDriver: true }),
        ]).start();
      })
      .catch(() => {
        slide.setValue(0);
        fade.setValue(1);
      });
    return () => {
      active = false;
    };
  }, [slide, fade]);

  const isError = item.tone === "error";
  const iconName =
    item.tone === "success" ? "checkmark-circle" : isError ? "alert-circle" : "information-circle";

  return (
    <Animated.View
      testID="toast"
      pointerEvents="box-none"
      accessibilityLiveRegion={isError ? "assertive" : "polite"}
      style={{
        position: "absolute",
        left: space.md,
        right: space.md,
        bottom: insets.bottom + offset + space.md,
        opacity: fade,
        transform: [{ translateY: slide }],
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          backgroundColor: colors.toast,
          borderRadius: radius.md,
          paddingLeft: space.md,
          paddingRight: space.xs,
          minHeight: 56,
          elevation: 6,
        }}
      >
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Ionicons name={iconName} size={22} color={colors.white} />
        </View>
        <Pressable accessible={false} onPress={() => onDismiss(item.id)} style={{ flex: 1, paddingVertical: space.sm }}>
          <Text role="body" color={colors.white} numberOfLines={2}>
            {item.message}
          </Text>
        </Pressable>
        {item.action ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.action.label}
            onPress={() => {
              item.action?.onPress();
              onDismiss(item.id);
            }}
            style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: space.sm }}
          >
            <Text role="label" color={colors.white}>
              {item.action.label}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close message"
          onPress={() => onDismiss(item.id)}
          android_ripple={{ color: colors.muted, borderless: true, radius: 24 }}
          style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Ionicons name="close" size={22} color={colors.white} />
          </View>
        </Pressable>
      </View>
    </Animated.View>
  );
}

export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToast must be used inside <ToastProvider>");
  return value;
}
