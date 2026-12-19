import { useQueryClient } from "@tanstack/react-query";
import { Redirect, Stack } from "expo-router";
import { useEffect } from "react";

import { notificationsKey } from "../../src/api/notifications";
import { useAuth } from "../../src/auth/AuthProvider";
import { onReconnect, startHealthPolling } from "../../src/lib/online";
import { attachNotificationReceived } from "../../src/notifications/register";
import { colors } from "../../src/theme/tokens";

// Second guard beside the root Stack.Protected: this group renders only for a signed-in member.
export default function AppLayout() {
  const { status } = useAuth();
  const queryClient = useQueryClient();
  const member = status === "member";

  // While offline the app asks GET /health every 10 s (and when it returns to the foreground); the
  // first answer clears the banner (mounted in the root layout) and the data on screen is fetched again.
  useEffect(() => {
    if (!member) return;
    const stopPolling = startHealthPolling();
    const stopRefetch = onReconnect(() => {
      void queryClient.refetchQueries({ type: "active" });
    });
    return () => {
      stopPolling();
      stopRefetch();
    };
  }, [member, queryClient]);

  // A push that arrives while the app is open refreshes the Home bell and the Notifications list. Its
  // content is never read: it only makes the app ask the server again.
  useEffect(() => {
    if (!member) return;
    return attachNotificationReceived(() => {
      void queryClient.invalidateQueries({ queryKey: notificationsKey });
    });
  }, [member, queryClient]);

  if (!member) return <Redirect href="/login" />;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.cream } }}>
      <Stack.Screen name="(tabs)" />
      {/* After placing an order the swipe-back gesture must not return into Checkout (UI-SPEC: nav). */}
      <Stack.Screen name="payment/[orderId]" options={{ gestureEnabled: false }} />
      <Stack.Screen name="confirmation/[orderId]" options={{ gestureEnabled: false }} />
    </Stack>
  );
}
