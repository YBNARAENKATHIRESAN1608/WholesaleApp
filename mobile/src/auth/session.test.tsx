import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { Text as RNText } from "react-native";

import { chunkedSecureStorage } from "../lib/secureStorage";
import { supabase } from "../lib/supabase";
import { AuthProvider, useAuth, type AuthContextValue } from "./AuthProvider";

process.env.EXPO_PUBLIC_API_BASE_URL = "http://api.test";

// expo-secure-store with an in-memory map (the real one needs a phone).
jest.mock("expo-secure-store", () => {
  const store = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
    __store: store,
    getItemAsync: jest.fn(async (key: string) => (store.has(key) ? (store.get(key) as string) : null)),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
});

jest.mock("expo-image", () => ({
  Image: {
    clearMemoryCache: jest.fn(async () => true),
    clearDiskCache: jest.fn(async () => true),
  },
}));

// A stand-in for the supabase client whose session lives in the REAL chunk adapter, so a second
// mount really reads what the first one stored.
jest.mock("../lib/supabase", () => {
  const { chunkedSecureStorage: storage } = jest.requireActual("../lib/secureStorage");
  const KEY = "wholesale-member-auth";
  const listeners = new Set<(...args: unknown[]) => void>();
  const bigSession = () => ({
    access_token: "tok-" + "a".repeat(2000), // tokens are ASCII
    refresh_token: "refresh",
    user: { id: "u1", user_metadata: { name: "é中🙂".repeat(1700) } }, // about 10 KB of non-ASCII text
  });
  const supabase = {
    auth: {
      getSession: jest.fn(async () => {
        const raw = await storage.getItem(KEY);
        return { data: { session: raw ? JSON.parse(raw) : null }, error: null };
      }),
      signInWithPassword: jest.fn(async () => {
        await storage.setItem(KEY, JSON.stringify(bigSession()));
        return { data: {}, error: null };
      }),
      signOut: jest.fn(async () => {
        await storage.removeItem(KEY);
        for (const listener of listeners) listener("SIGNED_OUT", null);
        return { error: null };
      }),
      refreshSession: jest.fn(async () => ({ data: {}, error: null })),
      onAuthStateChange: jest.fn((listener: (...args: unknown[]) => void) => {
        listeners.add(listener);
        return { data: { subscription: { unsubscribe: () => listeners.delete(listener) } } };
      }),
    },
  };
  return {
    supabase,
    toEmail: (username: string) => `${username.trim().toLowerCase()}@members.invalid`,
    __emit: (event: string) => {
      for (const listener of listeners) listener(event, null);
    },
  };
});

const KEY = "wholesale-member-auth";

const ME = {
  id: "11111111-1111-1111-1111-111111111111",
  username: "ramesh",
  role: "member",
  business_name: "Ramesh Traders",
  contact_name: "Ramesh Kumar",
  phone: "9876543210",
  gstin: null,
  address: "12 Market Road",
  state: "Tamil Nadu",
  state_code: "33",
  credit_allowed: false,
};

type Reply = { status: number; body?: unknown };
let replies: Reply[];
let fetchMock: jest.Mock;

beforeEach(() => {
  (SecureStore as unknown as { __store: Map<string, string> }).__store.clear();
  jest.clearAllMocks();
  replies = [];
  fetchMock = jest.fn(async () => {
    const next = replies.length > 1 ? (replies.shift() as Reply) : (replies[0] ?? { status: 200, body: ME });
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: async () => next.body ?? {},
    };
  });
  (globalThis as unknown as { fetch: jest.Mock }).fetch = fetchMock;
});

let auth: AuthContextValue;

function Probe() {
  auth = useAuth();
  return <RNText testID="status">{`${auth.status}|${auth.notice ?? ""}`}</RNText>;
}

function mount(queryClient = new QueryClient()) {
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

const statusText = () => screen.getByTestId("status").props.children as string;

describe("session storage (AUTH-06)", () => {
  it("stores a 10 KB non-ASCII session in 1,500-character parts and reads it back whole", async () => {
    const value = JSON.stringify({ t: "é中🙂".repeat(3400) });
    expect(value.length).toBeGreaterThan(10_000);
    await chunkedSecureStorage.setItem(KEY, value);

    const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
    const chunkKeys = [...store.keys()].filter((k) => k !== `${KEY}.n`);
    expect(Number(store.get(`${KEY}.n`))).toBe(chunkKeys.length);
    expect(chunkKeys.length).toBeGreaterThan(1);
    for (const key of chunkKeys) expect(Array.from(store.get(key) as string).length).toBeLessThanOrEqual(1500);
    expect(await chunkedSecureStorage.getItem(KEY)).toBe(value);
    // Every write asks for the this-device-only keychain class.
    for (const call of (SecureStore.setItemAsync as jest.Mock).mock.calls) {
      expect(call[2]).toEqual({ keychainAccessible: 5 });
    }
  });

  it("writes the count last and reads a half-written session as signed out", async () => {
    await chunkedSecureStorage.setItem(KEY, "x".repeat(4000));
    const order = (SecureStore.setItemAsync as jest.Mock).mock.calls.map((c) => c[0] as string);
    expect(order[order.length - 1]).toBe(`${KEY}.n`);

    const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
    store.delete(`${KEY}.1`);
    expect(await chunkedSecureStorage.getItem(KEY)).toBeNull();
  });

  it("deletes leftover chunks when a shorter value replaces a longer one, and removeItem deletes all", async () => {
    await chunkedSecureStorage.setItem(KEY, "y".repeat(5000));
    await chunkedSecureStorage.setItem(KEY, "short");
    const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
    expect([...store.keys()].sort()).toEqual([`${KEY}.0`, `${KEY}.n`]);
    await chunkedSecureStorage.removeItem(KEY);
    expect(store.size).toBe(0);
    expect(await chunkedSecureStorage.getItem(KEY)).toBeNull();
  });
});

describe("tracer: sign in, close, reopen (AUTH-02, AUTH-06)", () => {
  it("signs in with a trimmed, lower-cased username mapped to username@members.invalid", async () => {
    const first = mount();
    await waitFor(() => expect(statusText()).toBe("signed-out|"));

    await act(async () => {
      await auth.signIn(" Ramesh ", "a-long-password");
    });
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({
      email: "ramesh@members.invalid",
      password: "a-long-password",
    });
    expect(statusText()).toBe("member|");
    expect(auth.me?.business_name).toBe("Ramesh Traders");

    // The 10 KB session is in secure storage, split into parts.
    expect(await chunkedSecureStorage.getItem(KEY)).not.toBeNull();
    first.unmount();
  });

  it("a second mount with the stored session reaches member without signing in again", async () => {
    const first = mount();
    await waitFor(() => expect(statusText()).toBe("signed-out|"));
    await act(async () => {
      await auth.signIn("ramesh", "a-long-password");
    });
    first.unmount();
    (supabase.auth.signInWithPassword as jest.Mock).mockClear();

    mount(); // the app is reopened
    await waitFor(() => expect(statusText()).toBe("member|"));
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    expect(url).toBe("http://api.test/me");
    expect((init.headers as Headers).get("Authorization")).toMatch(/^Bearer tok-/);
  });
});

describe("sign-in failures (UI-SPEC Login errors)", () => {
  async function failWith(error: unknown, rejects = false) {
    mount();
    await waitFor(() => expect(statusText()).toBe("signed-out|"));
    if (rejects) (supabase.auth.signInWithPassword as jest.Mock).mockRejectedValueOnce(error);
    else (supabase.auth.signInWithPassword as jest.Mock).mockResolvedValueOnce({ data: {}, error });
    let message = "";
    await act(async () => {
      await auth.signIn("ramesh", "wrong-password-1").catch((e: Error) => {
        message = e.message;
      });
    });
    expect(statusText()).toBe("signed-out|"); // still on Login, nothing stored
    expect(await chunkedSecureStorage.getItem(KEY)).toBeNull();
    return message;
  }

  it("a wrong username or password gets one neutral message", async () => {
    expect(await failWith({ status: 400, name: "AuthApiError", code: "invalid_credentials" })).toBe(
      "That username or password is not right. Check both and try again.",
    );
  });

  it("user_banned (pending or deactivated) gets the not-active message", async () => {
    expect(await failWith({ status: 400, name: "AuthApiError", code: "user_banned" })).toBe(
      "This account is not active yet. If you applied for an account, check your request status. Otherwise call the shop.",
    );
  });

  it("a network failure gets the network message", async () => {
    expect(await failWith({ status: 0, name: "AuthRetryableFetchError" })).toBe(
      "Cannot reach the server. Check your internet connection and try again.",
    );
    expect(await failWith(new Error("Network request failed"), true)).toBe(
      "Cannot reach the server. Check your internet connection and try again.",
    );
  });
});
