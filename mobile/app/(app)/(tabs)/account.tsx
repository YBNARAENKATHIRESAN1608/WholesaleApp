import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "../../../src/auth/AuthProvider";
import { Button, KeyValueRow, Text } from "../../../src/components/ui";
import { colors, radius, space } from "../../../src/theme/tokens";

/** Two initials from the first two words of the business name. */
function initials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toUpperCase() ?? "");
  return letters.join("") || "?";
}

function Avatar({ name }: { name: string }) {
  return (
    <View
      testID="avatar"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: 64,
        height: 64,
        borderRadius: radius.pill,
        backgroundColor: colors.peach,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text role="heading" color={colors.accentPressed}>
        {initials(name)}
      </Text>
    </View>
  );
}

export default function AccountScreen() {
  const { me, signOut } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [loggingOut, setLoggingOut] = useState(false);

  async function logOut() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await signOut();
    } finally {
      setLoggingOut(false);
    }
  }

  const businessName = me?.business_name ?? me?.username ?? "";
  const version = Constants.expoConfig?.version ?? "";

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.cream }}
      contentContainerStyle={{
        paddingTop: insets.top + space.lg,
        paddingBottom: space.lg,
        paddingHorizontal: space.md,
        gap: space.md,
      }}
    >
      <View style={{ alignItems: "center", gap: space.sm }}>
        <Avatar name={businessName} />
        <Text role="heading" accessibilityRole="header" style={{ textAlign: "center" }}>
          {businessName}
        </Text>
        <Text role="small" muted>
          {me ? `@${me.username}` : ""}
        </Text>
      </View>

      <View>
        <KeyValueRow label="Contact" value={me?.contact_name || "Not provided"} />
        <KeyValueRow label="Phone" value={me?.phone || "Not provided"} />
        <KeyValueRow label="GSTIN" value={me?.gstin || "Not provided"} />
        <KeyValueRow label="Address" value={me?.address || "Not provided"} />
        <KeyValueRow label="State" value={me?.state || "Not provided"} />
      </View>
      <Text role="small" muted>
        To change these details, please call the shop.
      </Text>

      <Button variant="secondary" label="Change password" onPress={() => router.push("/change-password")} />
      <Button
        variant="secondary"
        label="Log out of the app"
        pendingLabel="Logging out…"
        pending={loggingOut}
        onPress={() => void logOut()}
      />

      <Text role="small" muted style={{ textAlign: "center", marginTop: space.md }}>
        {`Version ${version}`}
      </Text>
    </ScrollView>
  );
}
