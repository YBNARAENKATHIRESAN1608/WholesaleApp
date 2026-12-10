import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";

import CartScreen from "../../app/(app)/(tabs)/cart";
import CheckoutScreen from "../../app/(app)/checkout";
import ConfirmationScreen from "../../app/(app)/confirmation/[orderId]";
import PaymentScreen from "../../app/(app)/payment/[orderId]";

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
jest.mock("expo-image", () => {
  const { View } = jest.requireActual("react-native");
  return { Image: View };
});
jest.mock("expo-crypto", () => ({
  randomUUID: () => jest.requireActual("crypto").randomUUID(),
}));
jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: "test-token" } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  },
}));

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
}));

jest.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({
    status: "member",
    me: { business_name: "Ramesh Traders", address: "12 Market Road, Chennai 600001" },
  }),
}));

const mockApiJson = jest.fn();
jest.mock("../lib/api", () => {
  const actual = jest.requireActual("../lib/api");
  return {
    ...actual,
    apiBaseUrl: () => "http://api.test",
    apiJson: (...args: unknown[]) => mockApiJson(...args),
  };
});

// ---- server fakes ----------------------------------------------------------------------------

interface Product {
  id: string;
  name: string;
  unit: string;
  price: string;
  gst_rate: string;
  moq: number;
  qty_step: number;
}

const TEA: Product = { id: "tea-id", name: "Premium Tea", unit: "250 g", price: "100.00", gst_rate: "5.00", moq: 12, qty_step: 12 };
const RICE: Product = { id: "rice-id", name: "Basmati Rice", unit: "5 kg", price: "95.00", gst_rate: "5.00", moq: 12, qty_step: 12 };

type Issue = "unavailable" | "out_of_stock" | "below_minimum" | "off_step" | "insufficient_stock";

interface CartEntry {
  product: Product;
  quantity: number;
  issues?: Issue[];
}

function cartOf(entries: CartEntry[]) {
  let sub = 0;
  let gst = 0;
  const lines = entries.map(({ product, quantity, issues }) => {
    const lineSub = Number(product.price) * quantity;
    const lineGst = (lineSub * Number(product.gst_rate)) / 100;
    sub += lineSub;
    gst += lineGst;
    return {
      product_id: product.id,
      sku: product.id.toUpperCase(),
      name: product.name,
      unit: product.unit,
      pack_size: "Carton of 12",
      icon: "🍵",
      thumb_url: null,
      price: product.price,
      gst_rate: product.gst_rate,
      moq: product.moq,
      qty_step: product.qty_step,
      quantity,
      line_subtotal: lineSub.toFixed(2),
      line_gst: lineGst.toFixed(2),
      line_total: (lineSub + lineGst).toFixed(2),
      stock_status: "in_stock",
      issues: issues ?? [],
    };
  });
  return {
    lines,
    item_count: lines.length,
    subtotal: sub.toFixed(2),
    gst_total: gst.toFixed(2),
    total: (sub + gst).toFixed(2),
    has_issues: lines.some((line) => line.issues.length > 0),
  };
}

const ORDER = {
  id: "order-1",
  order_no: "ORD/26-27/00001",
  status: "placed",
  payment_method: "online",
  payment_status: "pending",
  subtotal: "4680.00",
  gst_total: "234.00",
  total: "4914.00",
  delivery_address: "12 Market Road, Chennai 600001",
  notes: null,
  buyer_state_code: "33",
  item_count: 2,
  placed_at: "2026-12-09T11:00:00+00:00",
  confirmed_at: null,
  packed_at: null,
  dispatched_at: null,
  delivered_at: null,
  cancelled_at: null,
  can_cancel: true,
  items: [],
};

interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

interface World {
  entries: CartEntry[];
  calls: Call[];
  /** What the next POST /orders does: an error to throw, or undefined for success. */
  postErrors: unknown[];
  /** Answers GET /cart with this error while set. */
  cartError: unknown;
  /** Makes the PUT of this quantity fail with the error. */
  putError: unknown;
}

let world: World;

function resetWorld() {
  world = {
    entries: [
      { product: TEA, quantity: 24 },
      { product: RICE, quantity: 24 },
    ],
    calls: [],
    postErrors: [],
    cartError: null,
    putError: null,
  };
}

mockApiJson.mockImplementation(async (path: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  const call: Call = {
    method,
    path,
    headers: (init?.headers ?? {}) as Record<string, string>,
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  };
  world.calls.push(call);

  if (path === "/cart" && method === "GET") {
    if (world.cartError) throw world.cartError;
    return cartOf(world.entries);
  }
  const itemMatch = /^\/cart\/items\/(.+)$/.exec(path);
  if (itemMatch) {
    const id = decodeURIComponent(itemMatch[1]);
    if (method === "PUT") {
      if (world.putError) throw world.putError;
      const quantity = (call.body as { quantity: number }).quantity;
      const existing = world.entries.find((entry) => entry.product.id === id);
      if (existing) existing.quantity = quantity;
      else world.entries.push({ product: id === TEA.id ? TEA : RICE, quantity });
    } else if (method === "DELETE") {
      world.entries = world.entries.filter((entry) => entry.product.id !== id);
    }
    return cartOf(world.entries);
  }
  if (path === "/orders" && method === "POST") {
    const failure = world.postErrors.shift();
    if (failure) throw failure;
    world.entries = [];
    return ORDER;
  }
  if (path === `/orders/${ORDER.id}`) return ORDER;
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

describe("tracer: cart, checkout, payment placeholder, confirmation", () => {
  it("shows the reference totals, places the order with only address and notes, then payment and confirmation", async () => {
    // Cart: the server's strings, the sentence, and the way on.
    const cart = renderWithApp(<CartScreen />);
    expect(await screen.findByText("Premium Tea 250 g")).toBeTruthy();
    expect(screen.getByText("Basmati Rice 5 kg")).toBeTruthy();
    expect(screen.getAllByText("₹4,680.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹234.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹4,914.00").length).toBeGreaterThan(0);
    fireEvent.press(screen.getByRole("button", { name: "Continue to checkout" }));
    expect(mockRouter.push).toHaveBeenCalledWith("/checkout");
    cart.unmount();

    // Checkout: the address comes from the account; the key is created once.
    renderWithApp(<CheckoutScreen />);
    const address = await screen.findByLabelText("Delivery address, required");
    expect(address.props.value).toBe("12 Market Road, Chennai 600001");
    expect(screen.getByText("Pay online")).toBeTruthy();
    expect(screen.getByText("Coming soon")).toBeTruthy();
    expect(screen.getByText("Subtotal (2 items)")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole("button", { name: "Place order" }));
    });
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/payment/${ORDER.id}`));

    const post = world.calls.find((call) => call.method === "POST");
    expect(post).toBeDefined();
    expect(post?.path).toBe("/orders");
    expect(post?.headers["Idempotency-Key"]).toHaveLength(36);
    // SEC-04: nothing but the address and the notes is sent.
    expect(Object.keys(post?.body as object).sort()).toEqual(["delivery_address", "notes"]);
    expect(post?.body).toEqual({ delivery_address: "12 Market Road, Chennai 600001", notes: null });
  });

  it("Payment shows the order number, the total, the pending chip and the placeholder sentence", async () => {
    mockParams = { orderId: ORDER.id };
    renderWithApp(<PaymentScreen />);
    expect(await screen.findByText("Order ORD/26-27/00001")).toBeTruthy();
    expect(screen.getByText("₹4,914.00")).toBeTruthy();
    expect(screen.getByText("Payment pending")).toBeTruthy();
    expect(screen.getByText("Online payment will be enabled soon. Your order is saved and the shop can see it.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "See order confirmation" }));
    expect(mockRouter.replace).toHaveBeenCalledWith(`/confirmation/${ORDER.id}`);
  });

  it("Confirmation says Order placed and offers View order and Continue shopping", async () => {
    mockParams = { orderId: ORDER.id };
    renderWithApp(<ConfirmationScreen />);
    expect(await screen.findByText("Order placed")).toBeTruthy();
    expect(screen.getByText("Order ORD/26-27/00001")).toBeTruthy();
    expect(screen.getByText("₹4,914.00")).toBeTruthy();
    expect(screen.getByText("The shop has your order. You can follow it in My orders.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "View order" }));
    expect(mockRouter.replace).toHaveBeenCalledWith(`/order/${ORDER.id}`);
    fireEvent.press(screen.getByRole("button", { name: "Continue shopping" }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/");
  });
});

