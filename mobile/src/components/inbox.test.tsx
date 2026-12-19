import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";

import HomeScreen from "../../app/(app)/(tabs)/index";
import { NotificationBell, badgeText } from "./inbox";
import { ToastProvider } from "./Toast";

// The real icon font loads asynchronously and updates state outside act().
jest.mock("@expo/vector-icons", () => {
  const { Text: NativeText } = jest.requireActual("react-native");
  return { Ionicons: ({ name, ...rest }: { name: string }) => <NativeText {...rest}>{name}</NativeText> };
});
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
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
const mockApiJson = jest.fn();
jest.mock("../lib/api", () => {
  const actual = jest.requireActual("../lib/api");
  return {
    ...actual,
    apiBaseUrl: () => "http://api.test",
    apiJson: (...args: unknown[]) => mockApiJson(...args),
  };
});

mockApiJson.mockImplementation(async (path: string) => {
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
