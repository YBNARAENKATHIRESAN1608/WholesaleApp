// The thin warning strip shown under the status bar on every member screen while the app is offline
// (UI-SPEC "Offline and network handling"). Reading screens keep showing what they loaded.
import { Ionicons } from "@expo/vector-icons";
import type { ReactNode } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { useOnline } from "../lib/online";
import { colors, space } from "../theme/tokens";
import { Text } from "./ui";

export const OFFLINE_BANNER_TEXT = "No internet. You are seeing the last information we loaded.";

/** The strip itself: warning tone, cloud-offline icon, nothing at all while online. */
export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <View
      testID="offline-banner"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
        minHeight: 40,
        paddingVertical: space.xs,
        paddingHorizontal: space.md,
        backgroundColor: colors.warningBackground,
      }}
    >
      <Ionicons
        name="cloud-offline-outline"
        size={20}
        color={colors.warningText}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <Text role="small" color={colors.warningText} style={{ flex: 1 }}>
        {OFFLINE_BANNER_TEXT}
      </Text>
    </View>
  );
}

/**
 * Wraps the member screens. While offline the banner sits at the very top, under the status bar, and
 * the screens below it see a top inset of 0 (the banner already covers the status bar), so no screen
 * needs to know about it.
 */
export function OfflineFrame({ children }: { children: ReactNode }) {
  const online = useOnline();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1 }}>
      {online ? null : (
        <View style={{ paddingTop: insets.top, backgroundColor: colors.warningBackground }}>
          <OfflineBanner />
        </View>
      )}
      <SafeAreaInsetsContext.Provider value={online ? insets : { ...insets, top: 0 }}>
        <View style={{ flex: 1 }}>{children}</View>
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}
