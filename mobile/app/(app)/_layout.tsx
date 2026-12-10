import { Redirect, Stack } from "expo-router";

import { useAuth } from "../../src/auth/AuthProvider";
import { colors } from "../../src/theme/tokens";

// Second guard beside the root Stack.Protected: this group renders only for a signed-in member.
export default function AppLayout() {
  const { status } = useAuth();
  if (status !== "member") return <Redirect href="/login" />;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.cream } }}>
      <Stack.Screen name="(tabs)" />
    </Stack>
  );
}
