import { Stack } from "expo-router";

import { colors } from "../../src/theme/tokens";

// Signed-out screens: Login, Request an account and Request status share one stack, so the Android
// back button and the swipe gesture step back through them (the root guard shows this group only
// while nobody is signed in).
export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.cream } }} />;
}
