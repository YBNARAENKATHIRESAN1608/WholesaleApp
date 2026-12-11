import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";

import { AuthProvider, useAuth } from "../src/auth/AuthProvider";
import { OfflineFrame } from "../src/components/OfflineBanner";
import { ToastProvider } from "../src/components/Toast";
import { startHealthPolling } from "../src/lib/online";
import { attachNotificationTaps } from "../src/notifications/register";
import { colors } from "../src/theme/tokens";

// Hold the splash screen until the saved session has been read, so Login or the app appears with
// no flash of the wrong screen (UI-SPEC: loading | Cold start session read).
void SplashScreen.preventAutoHideAsync();

function RootNavigator() {
  const { status } = useAuth();
  const router = useRouter();
  const statusRef = useRef(status);
  statusRef.current = status;
  // An order that was tapped in a notification while nobody was signed in yet (cold start, or a
  // signed-out phone). It opens right after sign-in. Only an id is kept, never a screen path.
  const pendingOrder = useRef<string | null>(null);

  // A tap on an order notification opens that order. The screen loads through the authenticated API,
  // which answers 404 for anything that is not the member's own order (T-03-86).
  useEffect(
    () =>
      attachNotificationTaps((orderId) => {
        if (statusRef.current === "member") router.push(`/order/${orderId}`);
        else pendingOrder.current = orderId;
      }),
    [router],
  );

  useEffect(() => {
    if (status !== "member" || !pendingOrder.current) return;
    const orderId = pendingOrder.current;
    pendingOrder.current = null;
    // The navigator mounts in this same commit; open the order on the next tick.
    setTimeout(() => router.push(`/order/${orderId}`), 0);
  }, [status, router]);

  useEffect(() => {
    if (status !== "checking") void SplashScreen.hideAsync();
  }, [status]);

  // The signed-out screens (Login, Request an account, Request status) and the forced password change
  // need the offline recovery loop too. A signed-in member's loop runs in the (app) layout, which also
  // refetches what is on screen, so it is not started twice.
  useEffect(() => {
    if (status === "checking" || status === "member") return;
    return startHealthPolling();
  }, [status]);

  // Nothing is shown until the session is known; the splash screen covers this moment.
  if (status === "checking") return null;

  // The (app) group comes before change-password, so a signed-in member opens the app and only a
  // member with a temporary password lands on the forced change screen.
  // The offline banner is mounted once here, above every group, so it also covers the signed-out screens.
  return (
    <OfflineFrame>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.cream },
        }}
      >
        <Stack.Protected guard={status === "signed-out"}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
        <Stack.Protected guard={status === "member"}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Protected guard={status === "needs-password-change" || status === "member"}>
          <Stack.Screen name="change-password" />
        </Stack.Protected>
      </Stack>
    </OfflineFrame>
  );
}

export default function RootLayout() {
  // One QueryClient for the whole app: queries retry once, mutations never retry.
  // It is memory-only (no persister), so nothing survives a session end.
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1 }, mutations: { retry: 0 } },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <StatusBar style="dark" />
      <ToastProvider>
        <AuthProvider>
          <RootNavigator />
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
