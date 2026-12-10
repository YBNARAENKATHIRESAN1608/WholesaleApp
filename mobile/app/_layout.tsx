import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";

import { AuthProvider, useAuth } from "../src/auth/AuthProvider";
import { ToastProvider } from "../src/components/Toast";
import { colors } from "../src/theme/tokens";

// Hold the splash screen until the saved session has been read, so Login or the app appears with
// no flash of the wrong screen (UI-SPEC: loading | Cold start session read).
void SplashScreen.preventAutoHideAsync();

function RootNavigator() {
  const { status } = useAuth();

  useEffect(() => {
    if (status !== "checking") void SplashScreen.hideAsync();
  }, [status]);

  // Nothing is shown until the session is known; the splash screen covers this moment.
  if (status === "checking") return null;

  // The (app) group comes before change-password, so a signed-in member opens the app and only a
  // member with a temporary password lands on the forced change screen.
  return (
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
