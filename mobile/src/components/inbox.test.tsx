import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { StyleSheet } from "react-native";

import HomeScreen from "../../app/(app)/(tabs)/index";
import NotificationsScreen from "../../app/(app)/notifications";
import { ApiError } from "../lib/api";
import type { InboxItem, InboxPage } from "../api/notifications";
import { NotificationBell, badgeText, groupByDay } from "./inbox";
import { ToastProvider } from "./Toast";

// The real icon font loads asynchronously and updates state outside act().
jest.mock("@expo/vector-icons", () => {
  const { Text: NativeText } = jest.requireActual("react-native");
  return { Ionicons: ({ name, ...rest }: { name: string }) => <NativeText {...rest}>{name}</NativeText> };
});
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-linear-gradient", () => {
  const { View } = jest.requireActual("react-native");
  return { LinearGradient: View };
});
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("expo-image", () => {
  const { View } = jest.requireActual("react-native");
  return { Image: View };
});
jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: "test-token" } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  },
}));

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({}),
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual("react").useEffect(effect, [effect]),
}));

jest.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({ status: "member", me: { business_name: "Ramesh Traders" } }),
}));

let mockUnread = 0;
let mockInbox: {
  pages: Map<string | null, InboxPage>;
  calls: string[];
  posts: { path: string; body: unknown }[];
  error: boolean;
  held: boolean;
  unreadAfterRead: number;
};
const mockApiJson = jest.fn();
jest.mock("../lib/api", () => {
  const actual = jest.requireActual("../lib/api");
  return {
    ...actual,
    apiBaseUrl: () => "http://api.test",
    apiJson: (...args: unknown[]) => mockApiJson(...args),
  };
});

mockApiJson.mockImplementation(async (path: string, init?: RequestInit) => {
  if (path === "/me/notifications/read") {
    mockInbox.posts.push({ path, body: JSON.parse(String(init?.body)) });
    return { unread_count: mockInbox.unreadAfterRead };
  }
  if (path.startsWith("/me/notifications?")) {
    mockInbox.calls.push(path);
    if (mockInbox.held) return new Promise(() => undefined);
    if (mockInbox.error) throw new ApiError(0, "network_error", "Cannot reach the server.");
    const before = new URLSearchParams(path.split("?")[1]).get("before");
    const page = mockInbox.pages.get(before);
    if (!page) throw new Error(`no page for ${String(before)}`);
    return page;
  }
  if (path === "/home") return { banners: [], product_of_the_day: null, featured: [], categories: [] };
  if (path.startsWith("/products?")) return { items: [], page: 1, page_size: 8, total: 0 };
  if (path === "/cart") {
    return { lines: [], item_count: 0, subtotal: "0.00", gst_total: "0.00", total: "0.00", has_issues: false };
  }
  if (path === "/me/notifications/unread-count") return { unread_count: mockUnread };
  throw new Error(`unexpected request ${path}`);
});

async function renderWithApp(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
  return await render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUnread = 0;
  mockInbox = { pages: new Map(), calls: [], posts: [], error: false, held: false, unreadAfterRead: 0 };
});

describe("badgeText", () => {
  it("hides the badge at 0 and shows the number up to 9, then 9+", () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(-2)).toBeNull();
    expect(badgeText(3)).toBe("3");
    expect(badgeText(9)).toBe("9");
    expect(badgeText(10)).toBe("9+");
    expect(badgeText(250)).toBe("9+");
  });
});

describe("NotificationBell", () => {
  it("is a button labelled with the real count, with a badge that reads 9+ above nine", async () => {
    const onPress = jest.fn();
    await render(<NotificationBell count={250} onPress={onPress} />);

    const bell = screen.getByRole("button", { name: "Notifications, 250 unread" });
    expect(screen.getByText("9+")).toBeTruthy();
    await fireEvent.press(bell);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("shows no badge at 0", async () => {
    await render(<NotificationBell count={0} onPress={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Notifications, 0 unread" })).toBeTruthy();
    expect(screen.queryByTestId("notification-badge")).toBeNull();
  });
});

describe("tracer: the Home bell", () => {
  it("shows the unread count from the server and opens the Notifications screen", async () => {
    mockUnread = 3;
    await renderWithApp(<HomeScreen />);

    const bell = await screen.findByRole("button", { name: "Notifications, 3 unread" });
    expect(screen.getByTestId("notification-badge")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();

    await fireEvent.press(bell);
    expect(mockRouter.push).toHaveBeenCalledWith("/notifications");
  });

  it("shows the bell without a badge when nothing is unread", async () => {
    mockUnread = 0;
    await renderWithApp(<HomeScreen />);

    expect(await screen.findByRole("button", { name: "Notifications, 0 unread" })).toBeTruthy();
    expect(screen.queryByTestId("notification-badge")).toBeNull();
  });
});

// ---- the Notifications screen -------------------------------------------------------------------

const ORDER_ID = "0b6f1c2e-5d1a-4c1e-9a53-2f0f6c1d7e11";
const NOW = new Date();
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

function item(id: string, over: Partial<InboxItem> = {}): InboxItem {
  return {
    id,
    kind: "order_status",
    title: `Order ORD/26-27/0000${id} confirmed`,
    body: "The shop has confirmed your order.",
    order_id: ORDER_ID,
    created_at: hoursAgo(0.5),
    read_at: null,
    ...over,
  };
}

function page(items: InboxItem[], unread: number, next: string | null = null): InboxPage {
  return { items, unread_count: unread, next_before: next };
}

describe("groupByDay", () => {
  it("groups newest first under Today, Yesterday and the date", () => {
    const now = new Date("2026-12-19T08:00:00Z");
    const rows = [
      item("1", { created_at: "2026-12-19T06:00:00Z" }),
      item("2", { created_at: "2026-12-19T05:00:00Z" }),
      item("3", { created_at: "2026-12-18T06:00:00Z" }),
      item("4", { created_at: "2026-12-10T06:00:00Z" }),
    ];

    const sections = groupByDay(rows, now);

    expect(sections.map((section) => [section.title, section.data.map((row) => row.id)])).toEqual([
      ["Today", ["1", "2"]],
      ["Yesterday", ["3"]],
      ["10 Dec 2026", ["4"]],
    ]);
  });
});

describe("Notifications screen", () => {
  it("clears the status bar and has the Notifications header with a back button", async () => {
    mockInbox.pages.set(null, page([item("1")], 1));
    await renderWithApp(<NotificationsScreen />);

    const root = screen.getByTestId("notifications-screen");
    expect(StyleSheet.flatten(root.props.style).paddingTop).toBe(24);
    expect(await screen.findByText("Notifications")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Back to Home" }));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it("shows the skeleton while loading", async () => {
    mockInbox.held = true;
    await renderWithApp(<NotificationsScreen />);
    expect(screen.getAllByTestId("skeleton-row")).toHaveLength(5);
  });

  it("shows the error state for your notifications and Retry asks again", async () => {
    mockInbox.error = true;
    await renderWithApp(<NotificationsScreen />);
    expect(await screen.findByText("We could not load your notifications")).toBeTruthy();
    const before = mockInbox.calls.length;

    mockInbox.error = false;
    mockInbox.pages.set(null, page([item("1")], 1));
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Try loading again" }));
    });

    expect(mockInbox.calls.length).toBeGreaterThan(before);
    expect(await screen.findByText("Order ORD/26-27/00001 confirmed")).toBeTruthy();
  });

  it("shows the empty state", async () => {
    mockInbox.pages.set(null, page([], 0));
    await renderWithApp(<NotificationsScreen />);
    expect(await screen.findByText("No notifications yet")).toBeTruthy();
    expect(screen.getByText("Updates about your orders and payments will appear here.")).toBeTruthy();
    expect(screen.queryByText("Mark all read")).toBeNull();
  });

  it("groups rows by day, with a dot and a bold title only on unread rows", async () => {
    mockInbox.pages.set(
      null,
      page(
        [
          item("1", { created_at: hoursAgo(0.5) }),
          item("2", { created_at: hoursAgo(0.6), read_at: hoursAgo(0.2), title: "Order ORD/26-27/00002 packed" }),
          item("3", { created_at: "2020-01-05T06:00:00Z", read_at: "2020-01-05T07:00:00Z" }),
        ],
        1,
      ),
    );
    await renderWithApp(<NotificationsScreen />);

    expect(await screen.findByText("Today")).toBeTruthy();
    expect(screen.getByText("5 Jan 2020")).toBeTruthy();
    const rows = screen.getAllByTestId("notification-row");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByTestId("unread-dot")).toBeTruthy();
    expect(within(rows[1]).queryByTestId("unread-dot")).toBeNull();
    expect(screen.getAllByTestId("unread-dot")).toHaveLength(1);
    expect(StyleSheet.flatten(within(rows[0]).getByText("Order ORD/26-27/00001 confirmed").props.style).fontWeight).toBe("700");
    expect(StyleSheet.flatten(within(rows[1]).getByText("Order ORD/26-27/00002 packed").props.style).fontWeight).toBe("400");
    expect(rows[0].props.accessibilityLabel).toBe(
      "Order ORD/26-27/00001 confirmed. The shop has confirmed your order.. Unread",
    );
  });

  it("marks an unread row read and opens its order", async () => {
    mockInbox.pages.set(null, page([item("1")], 1));
    await renderWithApp(<NotificationsScreen />);

    await act(async () => {
      await fireEvent.press(await screen.findByTestId("notification-row"));
    });

    expect(mockInbox.posts).toEqual([{ path: "/me/notifications/read", body: { ids: ["1"] } }]);
    expect(mockRouter.push).toHaveBeenCalledWith(`/order/${ORDER_ID}`);
  });

  it("only opens the order for a row that is already read", async () => {
    mockInbox.pages.set(null, page([item("1", { read_at: hoursAgo(0.1) })], 0));
    await renderWithApp(<NotificationsScreen />);

    await act(async () => {
      await fireEvent.press(await screen.findByTestId("notification-row"));
    });

    expect(mockInbox.posts).toEqual([]);
    expect(mockRouter.push).toHaveBeenCalledWith(`/order/${ORDER_ID}`);
  });

  it("only marks a row without an order read, and never opens an odd order id", async () => {
    mockInbox.pages.set(
      null,
      page([item("1", { kind: "account", order_id: null }), item("2", { order_id: "../account" })], 2),
    );
    await renderWithApp(<NotificationsScreen />);
    const rows = await screen.findAllByTestId("notification-row");

    await act(async () => {
      await fireEvent.press(rows[0]);
    });
    await act(async () => {
      await fireEvent.press(rows[1]);
    });

    expect(mockInbox.posts.map((post) => post.body)).toEqual([{ ids: ["1"] }, { ids: ["2"] }]);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("has Mark all read only while something is unread, and sends no ids", async () => {
    mockInbox.pages.set(null, page([item("1"), item("2")], 2));
    await renderWithApp(<NotificationsScreen />);
    const button = await screen.findByRole("button", { name: "Mark all read" });
    expect(StyleSheet.flatten(button.props.style).minHeight).toBeGreaterThanOrEqual(48);

    mockInbox.unreadAfterRead = 0;
    mockInbox.pages.set(null, page([item("1", { read_at: hoursAgo(0.1) }), item("2", { read_at: hoursAgo(0.1) })], 0));
    await act(async () => {
      await fireEvent.press(button);
    });

    expect(mockInbox.posts).toEqual([{ path: "/me/notifications/read", body: {} }]);
    expect(await screen.findByText("Order ORD/26-27/00001 confirmed")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Mark all read")).toBeNull());
  });

  it("asks for the next page by the last row's id at the end of the list", async () => {
    mockInbox.pages.set(null, page([item("1")], 2, "1"));
    mockInbox.pages.set("1", page([item("2", { title: "Order ORD/26-27/00002 packed" })], 2));
    await renderWithApp(<NotificationsScreen />);
    await screen.findByText("Order ORD/26-27/00001 confirmed");
    expect(mockInbox.calls).toEqual(["/me/notifications?limit=20"]);

    await act(async () => {
      await fireEvent(screen.getByTestId("notification-list-items"), "endReached");
    });

    expect(mockInbox.calls).toContain("/me/notifications?limit=20&before=1");
    expect(await screen.findByText("Order ORD/26-27/00002 packed")).toBeTruthy();
  });
});
