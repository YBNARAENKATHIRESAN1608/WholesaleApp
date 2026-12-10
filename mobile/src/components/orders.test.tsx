import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react-native";
import type { ReactNode } from "react";

import OrdersScreen from "../../app/(app)/(tabs)/orders";
import OrderDetailScreen from "../../app/(app)/order/[id]";

import type { OrderOut } from "../api/orders";
import { ToastProvider } from "./Toast";

// The real icon font loads asynchronously and updates state outside act().
jest.mock("@expo/vector-icons", () => {
  const { Text: NativeText } = jest.requireActual("react-native");
  return { Ionicons: ({ name, ...rest }: { name: string }) => <NativeText {...rest}>{name}</NativeText> };
});
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaInsetsContext: jest.requireActual("react").createContext(null),
}));

jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: "test-token" } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  },
}));

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), navigate: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
}));

const mockApiJson = jest.fn();
jest.mock("../lib/api", () => {
  const actual = jest.requireActual("../lib/api");
  return { ...actual, apiJson: (...args: unknown[]) => mockApiJson(...args) };
});

// ---- server fakes ----------------------------------------------------------------------------

const TEA_LINE = {
  product_id: "tea-id",
  sku: "TEA-250",
  product_name: "Premium Tea",
  unit: "250 g",
  hsn_code: "0902",
  unit_price: "100.00",
  quantity: 24,
  gst_rate: "5.00",
  line_subtotal: "2400.00",
  line_gst: "120.00",
  line_total: "2520.00",
};
const RICE_LINE = {
  product_id: "rice-id",
  sku: "RICE-5",
  product_name: "Basmati Rice",
  unit: "5 kg",
  hsn_code: "1006",
  unit_price: "95.00",
  quantity: 24,
  gst_rate: "5.00",
  line_subtotal: "2280.00",
  line_gst: "114.00",
  line_total: "2394.00",
};

const OLDER: OrderOut = {
  id: "order-1",
  order_no: "ORD/26-27/00001",
  status: "placed",
  payment_method: "online",
  payment_status: "pending",
  subtotal: "4680.00",
  gst_total: "234.00",
  total: "4914.00",
  delivery_address: "12 Market Road, Chennai 600001",
  notes: "Deliver before noon",
  buyer_state_code: "33",
  item_count: 2,
  placed_at: "2026-12-08T04:00:00+00:00",
  confirmed_at: null,
  packed_at: null,
  dispatched_at: null,
  delivered_at: null,
  cancelled_at: null,
  can_cancel: true,
  items: [TEA_LINE, RICE_LINE],
};

// Newest first: order 2 was confirmed at 9 Dec 2026, 4:30 pm India time (11:00 UTC).
const NEWER = {
  ...OLDER,
  id: "order-2",
  order_no: "ORD/26-27/00002",
  status: "confirmed",
  placed_at: "2026-12-09T09:30:00+00:00",
  confirmed_at: "2026-12-09T11:00:00+00:00",
  can_cancel: false,
};

function summaryOf(order: OrderOut) {
  return {
    id: order.id,
    order_no: order.order_no,
    status: order.status,
    payment_status: order.payment_status,
    total: order.total,
    item_count: order.item_count,
    placed_at: order.placed_at,
  };
}

interface Call {
  method: string;
  path: string;
}

interface World {
  orders: (OrderOut)[];
  calls: Call[];
}

let world: World;

function resetWorld() {
  world = { orders: [{ ...NEWER }, { ...OLDER }], calls: [] };
}

mockApiJson.mockImplementation(async (path: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  world.calls.push({ method, path });
  if (path.startsWith("/orders?") && method === "GET") {
    return { items: world.orders.map(summaryOf), page: 1, page_size: 20, total: world.orders.length };
  }
  const detail = /^\/orders\/([^/]+)$/.exec(path);
  if (detail && method === "GET") {
    const found = world.orders.find((order) => order.id === decodeURIComponent(detail[1]));
    if (found) return found;
  }
  throw new Error(`unexpected request ${method} ${path}`);
});

function renderWithApp(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>,
  );
  return { ...utils, queryClient };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  resetWorld();
});

// ---- Task 1: the tracer ------------------------------------------------------------------------

describe("tracer: My orders and the order timeline", () => {
  it("lists the newest order first and opens it", async () => {
    renderWithApp(<OrdersScreen />);
    expect(await screen.findByText("My orders")).toBeTruthy();

    const cards = await screen.findAllByTestId("order-card");
    expect(cards).toHaveLength(2);
    // Newest first, with "9 Dec 2026 · 2 items", the total and the status chip.
    expect(within(cards[0]).getByText("ORD/26-27/00002")).toBeTruthy();
    expect(within(cards[0]).getByText("9 Dec 2026 · 2 items")).toBeTruthy();
    expect(within(cards[0]).getByText("₹4,914.00")).toBeTruthy();
    expect(within(cards[0]).getByText("Confirmed")).toBeTruthy();
    expect(within(cards[1]).getByText("ORD/26-27/00001")).toBeTruthy();
    expect(within(cards[1]).getByText("8 Dec 2026 · 2 items")).toBeTruthy();
    expect(within(cards[1]).getByText("Placed")).toBeTruthy();
    expect(world.calls[0].path).toBe("/orders?page=1&page_size=20");

    fireEvent.press(cards[0]);
    expect(mockRouter.push).toHaveBeenCalledWith("/order/order-2");
  });

  it("shows the saved snapshot and the timeline of a confirmed order", async () => {
    mockParams = { id: "order-2" };
    renderWithApp(<OrderDetailScreen />);

    // Header: the order number and the status chip.
    expect(await screen.findByText("ORD/26-27/00002")).toBeTruthy();
    expect(screen.getByText("Payment pending")).toBeTruthy();

    // Placed and Confirmed are done and carry their date and time; the rest are not reached.
    const placed = screen.getByTestId("timeline-placed");
    expect(within(placed).getByTestId("timeline-dot-done")).toBeTruthy();
    expect(within(placed).getByText("9 Dec 2026, 3:00 pm")).toBeTruthy();
    const confirmed = screen.getByTestId("timeline-confirmed");
    expect(within(confirmed).getByTestId("timeline-dot-done")).toBeTruthy();
    expect(within(confirmed).getByText("9 Dec 2026, 4:30 pm")).toBeTruthy();
    for (const step of ["packed", "dispatched", "delivered"]) {
      const row = screen.getByTestId(`timeline-${step}`);
      expect(within(row).getByTestId("timeline-dot-future")).toBeTruthy();
      expect(within(row).queryByText(/20\d\d/)).toBeNull();
    }

    // The saved lines, the totals, the address and the notes.
    expect(screen.getByText("Premium Tea 250 g × 24")).toBeTruthy();
    expect(screen.getByText("₹2,520.00")).toBeTruthy();
    expect(screen.getByText("Basmati Rice 5 kg × 24")).toBeTruthy();
    expect(screen.getByText("₹2,394.00")).toBeTruthy();
    expect(screen.getByText("₹4,680.00")).toBeTruthy();
    expect(screen.getByText("₹234.00")).toBeTruthy();
    expect(screen.getByText("₹4,914.00")).toBeTruthy();
    expect(screen.getByText("12 Market Road, Chennai 600001")).toBeTruthy();
    expect(screen.getByText("Deliver before noon")).toBeTruthy();
    expect(world.calls.map((call) => call.path)).toEqual(["/orders/order-2"]);
  });

  it("goes back to My orders", async () => {
    mockParams = { id: "order-1" };
    renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00001");
    fireEvent.press(screen.getByRole("button", { name: "Back to My orders" }));
    expect(mockRouter.dismissTo).toHaveBeenCalledWith("/orders");
  });
});
