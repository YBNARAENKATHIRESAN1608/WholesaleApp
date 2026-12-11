// Online state of the member app (UI-SPEC "Offline and network handling", UI-12). No network
// library: api.ts reports what it sees (a network failure or a 10 s timeout marks the app offline,
// any answer from the server marks it online), and while offline this module asks the public
// GET /health every 10 seconds (5 second timeout) and once whenever the app returns to the
// foreground. Changes are refused while offline (assertOnline) and are never queued (T-03-76).
//
// api.ts imports this module, so this module must not import api.ts: api.ts hands over the two
// things it owns (the API address and the error class) through configureOnline().
import { useSyncExternalStore } from "react";
import { AppState, type AppStateStatus } from "react-native";

export const HEALTH_PATH = "/health";
/** How often the health check runs while offline. */
export const HEALTH_INTERVAL_MS = 10_000;
/** How long one health check may take before it counts as failed. */
export const HEALTH_TIMEOUT_MS = 5_000;

export const OFFLINE_CODE = "offline";
export const OFFLINE_MESSAGE = "You are offline. Connect to the internet and try again.";

interface OnlineEnv {
  baseUrl: () => string;
  offlineError: () => Error;
}

let env: OnlineEnv | null = null;

/** Called once by api.ts at load: the API address and how to build the "offline" ApiError. */
export function configureOnline(next: OnlineEnv): void {
  env = next;
}

let offline = false;
const stateListeners = new Set<() => void>();
const reconnectListeners = new Set<() => void>();

function setOffline(value: boolean): void {
  if (offline === value) return;
  offline = value;
  for (const listener of stateListeners) listener();
  if (!value) {
    for (const listener of reconnectListeners) {
      try {
        listener();
      } catch {
        // A failing listener must not stop the others or hide that the app is back online.
      }
    }
  }
}

export function markOffline(): void {
  setOffline(true);
}

export function markOnline(): void {
  setOffline(false);
}

export function isOnline(): boolean {
  return !offline;
}

function subscribe(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

/** true while the app can reach the server as far as it knows. Re-renders on every change. */
export function useOnline(): boolean {
  return !useSyncExternalStore(subscribe, () => offline, () => false);
}

/** Runs when the app goes from offline to online (used to refetch what is on screen). Returns an unsubscribe. */
export function onReconnect(listener: () => void): () => void {
  reconnectListeners.add(listener);
  return () => {
    reconnectListeners.delete(listener);
  };
}

/** Throws ApiError(0, "offline") while offline, so a change is refused before any request is made. */
export function assertOnline(): void {
  if (!offline) return;
  throw env ? env.offlineError() : new Error(OFFLINE_MESSAGE);
}

/** Test helper: back to the initial online state with no listeners. */
export function resetOnlineForTests(): void {
  offline = false;
  stateListeners.clear();
  reconnectListeners.clear();
}

/**
 * Starts the recovery loop and returns its stop function. While offline it calls GET /health every
 * 10 seconds; the first answer of 200 marks the app online. Returning to the foreground triggers one
 * check straight away. The health call carries no token.
 */
export function startHealthPolling(): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  let checking = false;

  const check = async (): Promise<void> => {
    if (!offline || checking || !env) return;
    checking = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    try {
      const res = await fetch(`${env.baseUrl()}${HEALTH_PATH}`, { signal: controller.signal });
      if (res.ok) markOnline();
    } catch {
      // Still offline: the next tick tries again.
    } finally {
      clearTimeout(timeout);
      checking = false;
    }
  };

  const sync = () => {
    if (offline && timer === null) {
      timer = setInterval(() => void check(), HEALTH_INTERVAL_MS);
    } else if (!offline && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const unsubscribe = subscribe(sync);
  const appState = AppState.addEventListener("change", (state: AppStateStatus) => {
    if (state === "active") void check();
  });
  sync();

  return () => {
    unsubscribe();
    appState.remove();
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
}
