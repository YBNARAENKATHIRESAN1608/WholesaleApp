// Push registration (NTF-01, D-02, D-12, D-17). The expo-notifications module is mocked with a factory
// that records when it is evaluated, so the Expo Go test can prove the module is never even loaded.
import { Platform } from "react-native";

import {
  PUSH_TOKEN_KEY,
  attachNotificationReceived,
  attachNotificationTaps,
  registerForPush,
  setNotificationsLoaderForTests,
  unregisterPush,
} from "./register";

const TOKEN = "ExponentPushToken[abcdefghij12]";

const mockState = {
  expoGo: false,
  isDevice: true,
  projectId: "00000000-0000-4000-8000-000000000000" as string | undefined,
  notificationsEvaluated: false,
  permission: "granted",
};
const mockCalls: string[] = [];
const mockStore = new Map<string, string>();
const mockApiFetch = jest.fn();
type Response = { notification: { request: { identifier: string; content: { data: unknown } } } };
const mockTaps: {
  listener: ((r: Response) => void) | null;
  last: Response | null;
  handler: (() => Promise<Record<string, boolean>>) | null;
  removed: boolean;
  received: (() => void) | null;
  receivedRemoved: boolean;
} = { listener: null, last: null, handler: null, removed: false, received: null, receivedRemoved: false };

jest.mock("expo", () => ({ isRunningInExpoGo: () => mockState.expoGo }));
jest.mock("expo-device", () => ({
  __esModule: true,
  get isDevice() {
    return mockState.isDevice;
  },
}));
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return mockState.projectId ? { extra: { eas: { projectId: mockState.projectId } } } : { extra: {} };
    },
  },
}));
jest.mock("expo-notifications", () => {
  mockState.notificationsEvaluated = true;
  return {
    AndroidImportance: { HIGH: 4 },
    setNotificationChannelAsync: jest.fn(async (id: string) => {
      mockCalls.push(`channel:${id}`);
    }),
    requestPermissionsAsync: jest.fn(async () => {
      mockCalls.push("permission");
      return { status: mockState.permission };
    }),
    getExpoPushTokenAsync: jest.fn(async () => {
      mockCalls.push("token");
      return { data: TOKEN };
    }),
    setNotificationHandler: (config: { handleNotification: () => Promise<Record<string, boolean>> }) => {
      mockTaps.handler = config.handleNotification;
    },
    addNotificationResponseReceivedListener: (listener: (r: Response) => void) => {
      mockTaps.listener = listener;
      return {
        remove: () => {
          mockTaps.removed = true;
        },
      };
    },
    addNotificationReceivedListener: (listener: () => void) => {
      mockTaps.received = listener;
      return {
        remove: () => {
          mockTaps.receivedRemoved = true;
        },
      };
    },
    getLastNotificationResponseAsync: async () => mockTaps.last,
  };
});
jest.mock("../lib/api", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));
jest.mock("../lib/secureStorage", () => ({
  chunkedSecureStorage: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      mockStore.set(key, value);
    },
    removeItem: async (key: string) => {
      mockStore.delete(key);
    },
  },
}));

let restorePlatform: () => void = () => {};
let restoreLoader: () => void = () => {};

beforeEach(() => {
  mockState.expoGo = false;
  mockState.isDevice = true;
  mockState.projectId = "00000000-0000-4000-8000-000000000000";
  mockState.permission = "granted";
  mockCalls.length = 0;
  mockStore.clear();
  mockTaps.listener = null;
  mockTaps.last = null;
  mockTaps.handler = null;
  mockTaps.removed = false;
  mockTaps.received = null;
  mockTaps.receivedRemoved = false;
  mockApiFetch.mockReset();
  mockApiFetch.mockResolvedValue({ status: 204 });
  restorePlatform = jest.replaceProperty(Platform, "OS", "android").restore;
  // The mock factory runs only when the loader is called, which is what the Expo Go test checks.
  restoreLoader = setNotificationsLoaderForTests(async () => require("expo-notifications"));
});

afterEach(() => {
  restorePlatform();
  restoreLoader();
});

describe("registerForPush", () => {
  it("creates the channel, asks permission, then registers the token with the server (tracer)", async () => {
    await expect(registerForPush()).resolves.toBe("registered");

    // The Android channel exists before the permission prompt.
    expect(mockCalls).toEqual(["channel:orders", "permission", "token"]);
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    const [path, init] = mockApiFetch.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/me/device");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string)).toEqual({ token: TOKEN, platform: "android" });
    expect(mockStore.get(PUSH_TOKEN_KEY)).toBe(TOKEN);
  });

  it("then unregisterPush removes the token from the server and forgets it", async () => {
    await registerForPush();
    mockApiFetch.mockClear();

    await unregisterPush();

    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    const [path, init, opts] = mockApiFetch.mock.calls[0] as [string, RequestInit, { timeoutMs: number }];
    expect(path).toBe("/me/device/remove");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ token: TOKEN });
    expect(opts.timeoutMs).toBe(3000);
    expect(mockStore.has(PUSH_TOKEN_KEY)).toBe(false);
  });

  it("in Expo Go does nothing: unavailable, no request, and expo-notifications is never loaded", async () => {
    // Registering is the first import of the mocked module in this file only if no earlier test
    // loaded it, so this proof runs in an isolated module registry.
    let result: string | undefined;
    await jest.isolateModulesAsync(async () => {
      mockState.notificationsEvaluated = false;
      mockState.expoGo = true;
      const fresh = require("./register") as typeof import("./register");
      fresh.setNotificationsLoaderForTests(async () => require("expo-notifications"));
      result = await fresh.registerForPush();
    });
    expect(result).toBe("unavailable");
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(mockState.notificationsEvaluated).toBe(false);
  });

  it("on a simulator (not a real device) does nothing", async () => {
    mockState.isDevice = false;
    await expect(registerForPush()).resolves.toBe("unavailable");
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(mockCalls).toEqual([]);
  });

  it("returns denied when permission is refused and registers nothing", async () => {
    mockState.permission = "denied";
    await expect(registerForPush()).resolves.toBe("denied");
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(mockStore.has(PUSH_TOKEN_KEY)).toBe(false);
  });

  it("returns unavailable without an EAS project id, and never throws when the server is down", async () => {
    mockState.projectId = undefined;
    await expect(registerForPush()).resolves.toBe("unavailable");
    expect(mockApiFetch).not.toHaveBeenCalled();

    mockState.projectId = "00000000-0000-4000-8000-000000000000";
    mockApiFetch.mockRejectedValue(new Error("offline"));
    await expect(registerForPush()).resolves.toBe("unavailable");
    expect(mockStore.has(PUSH_TOKEN_KEY)).toBe(false);
  });
});

describe("unregisterPush", () => {
  it("does nothing when no token is stored", async () => {
    await unregisterPush();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("never throws when the server cannot be reached, and still forgets the token", async () => {
    mockStore.set(PUSH_TOKEN_KEY, TOKEN);
    mockApiFetch.mockRejectedValue(new Error("offline"));
    await expect(unregisterPush()).resolves.toBeUndefined();
    expect(mockStore.has(PUSH_TOKEN_KEY)).toBe(false);
  });

  it("forgets the token locally when the session was already revoked (401), and never throws", async () => {
    mockStore.set(PUSH_TOKEN_KEY, TOKEN);
    mockApiFetch.mockRejectedValue(Object.assign(new Error("unauthorised"), { status: 401, code: "http_401" }));
    await expect(unregisterPush()).resolves.toBeUndefined();
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    expect(mockStore.has(PUSH_TOKEN_KEY)).toBe(false);
  });
});

function tap(data: unknown, identifier = "n1"): Response {
  return { notification: { request: { identifier, content: { data } } } };
}

/** Let the lazy import and the async setup inside attachNotificationTaps finish. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("attachNotificationTaps", () => {
  it("opens the order when an order status notification is tapped", async () => {
    const open = jest.fn();
    attachNotificationTaps(open);
    await settle();

    mockTaps.listener?.(tap({ orderId: "o1", type: "order_status" }));

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("o1");
  });

  it("opens the order from a cold start exactly once, even if attached again", async () => {
    mockTaps.last = tap({ orderId: "o2", type: "order_status" }, "cold-1");
    const open = jest.fn();
    attachNotificationTaps(open);
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("o2");

    attachNotificationTaps(open);
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("ignores other data types and ids that are not safe in a path", async () => {
    const open = jest.fn();
    attachNotificationTaps(open);
    await settle();

    mockTaps.listener?.(tap({ orderId: "o1", type: "promo" }));
    mockTaps.listener?.(tap({ orderId: "../account", type: "order_status" }));
    mockTaps.listener?.(tap({ orderId: 7, type: "order_status" }));
    mockTaps.listener?.(tap(undefined));

    expect(open).not.toHaveBeenCalled();
  });

  it("in Expo Go returns a no-op and loads nothing", async () => {
    let unsubscribe: (() => void) | undefined;
    await jest.isolateModulesAsync(async () => {
      mockState.notificationsEvaluated = false;
      mockState.expoGo = true;
      const fresh = require("./register") as typeof import("./register");
      fresh.setNotificationsLoaderForTests(async () => require("expo-notifications"));
      unsubscribe = fresh.attachNotificationTaps(jest.fn());
      await settle();
    });
    expect(typeof unsubscribe).toBe("function");
    expect(() => unsubscribe?.()).not.toThrow();
    expect(mockState.notificationsEvaluated).toBe(false);
    expect(mockTaps.listener).toBeNull();
  });

  it("shows the banner and the list entry in the foreground and changes no badge", async () => {
    attachNotificationTaps(jest.fn());
    await settle();

    const behaviour = await mockTaps.handler?.();

    expect(behaviour).toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });
  });

  it("stops listening when the unsubscribe function is called", async () => {
    const unsubscribe = attachNotificationTaps(jest.fn());
    await settle();
    unsubscribe();
    expect(mockTaps.removed).toBe(true);
  });
});

describe("attachNotificationReceived", () => {
  it("calls back when a notification arrives, without reading its content", async () => {
    const onReceive = jest.fn();
    attachNotificationReceived(onReceive);
    await settle();

    mockTaps.received?.();

    expect(onReceive).toHaveBeenCalledTimes(1);
    expect(onReceive).toHaveBeenCalledWith();
  });

  it("stops listening when the unsubscribe function is called", async () => {
    const unsubscribe = attachNotificationReceived(jest.fn());
    await settle();
    unsubscribe();
    expect(mockTaps.receivedRemoved).toBe(true);
  });

  it("subscribes nothing when it is unsubscribed before the module has loaded", async () => {
    const unsubscribe = attachNotificationReceived(jest.fn());
    unsubscribe();
    await settle();
    expect(mockTaps.received).toBeNull();
  });

  it("in Expo Go returns a no-op and loads nothing", async () => {
    let unsubscribe: (() => void) | undefined;
    await jest.isolateModulesAsync(async () => {
      mockState.notificationsEvaluated = false;
      mockState.expoGo = true;
      const fresh = require("./register") as typeof import("./register");
      fresh.setNotificationsLoaderForTests(async () => require("expo-notifications"));
      unsubscribe = fresh.attachNotificationReceived(jest.fn());
      await settle();
    });
    expect(typeof unsubscribe).toBe("function");
    expect(() => unsubscribe?.()).not.toThrow();
    expect(mockState.notificationsEvaluated).toBe(false);
    expect(mockTaps.received).toBeNull();
  });
});
