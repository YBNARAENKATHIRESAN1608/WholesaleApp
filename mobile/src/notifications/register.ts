// Push notifications for the member app (NTF-01, D-02, D-12, D-17).
//
// Remote push cannot work in Expo Go on Android, and expo-notifications throws there. So every call is
// guarded by isRunningInExpoGo() and Device.isDevice BEFORE the module is loaded, and the module is only
// ever loaded with a lazy import(). In Expo Go this file does nothing at all: no prompt, no request, no
// import of expo-notifications. A real push needs the owner's development build and an EAS project id.
//
// The push token is never logged. Nothing here throws into the UI.
import Constants from "expo-constants";
import * as Device from "expo-device";
import { isRunningInExpoGo } from "expo";
import { Platform } from "react-native";

import { apiFetch } from "../lib/api";
import { chunkedSecureStorage } from "../lib/secureStorage";

export const PUSH_TOKEN_KEY = "wholesale.push.token";
const REMOVE_TIMEOUT_MS = 3000;

type NotificationsModule = typeof import("expo-notifications");

// The one place expo-notifications is loaded, and only after the Expo Go guard has passed. Jest cannot run
// a native import() (it has no ESM support here), so tests swap this loader for a require() of the mock.
let loadNotifications: () => Promise<NotificationsModule> = () => import("expo-notifications");

/** Tests only: replace the lazy loader. Returns a function that puts the real loader back. */
export function setNotificationsLoaderForTests(loader: () => Promise<NotificationsModule>): () => void {
  const previous = loadNotifications;
  loadNotifications = loader;
  return () => {
    loadNotifications = previous;
  };
}

export type PushResult = "registered" | "unavailable" | "denied";

/** True where push cannot work: Expo Go, a simulator or an emulator. */
function pushUnavailable(): boolean {
  return isRunningInExpoGo() || !Device.isDevice;
}

/**
 * Ask for permission, get the Expo push token and tell the server about this phone.
 * Safe to call on every sign-in: the server moves or refreshes the row.
 */
export async function registerForPush(): Promise<PushResult> {
  if (pushUnavailable()) return "unavailable";
  try {
    const Notifications = await loadNotifications();
    // The channel must exist before the permission prompt on Android 13 and later.
    await Notifications.setNotificationChannelAsync("orders", {
      name: "Orders",
      importance: Notifications.AndroidImportance.HIGH,
    });
    const { status } = await Notifications.requestPermissionsAsync();
    if (status !== "granted") return "denied";

    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas
      ?.projectId;
    if (!projectId) return "unavailable";

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    const platform = Platform.OS === "ios" ? "ios" : "android";
    await apiFetch("/me/device", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, platform }),
    });
    await chunkedSecureStorage.setItem(PUSH_TOKEN_KEY, token);
    return "registered";
  } catch {
    return "unavailable";
  }
}

/**
 * Remove this phone's token from the server, then forget it locally. Runs before the local sign-out
 * (a session-end hook). A failure here must never keep the member signed in, so it never throws.
 */
export async function unregisterPush(): Promise<void> {
  let token: string | null = null;
  try {
    token = await chunkedSecureStorage.getItem(PUSH_TOKEN_KEY);
  } catch {
    return;
  }
  if (!token) return;
  try {
    await apiFetch(
      "/me/device/remove",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      },
      { timeoutMs: REMOVE_TIMEOUT_MS },
    );
  } catch {
    // Offline or a server error: the server also moves the token on the next sign-in of any member.
  }
  try {
    await chunkedSecureStorage.removeItem(PUSH_TOKEN_KEY);
  } catch {
    // Best effort.
  }
}
