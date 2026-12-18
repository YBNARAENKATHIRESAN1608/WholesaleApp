import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { AppState, BackHandler } from "react-native";

import AppLayout from "../../app/(app)/_layout";
import CartScreen from "../../app/(app)/(tabs)/cart";
import CheckoutScreen from "../../app/(app)/checkout";
import ConfirmationScreen from "../../app/(app)/confirmation/[orderId]";
import PaymentScreen from "../../app/(app)/payment/[orderId]";

import { ApiError } from "../lib/api";
import { isOnline, markOffline, onReconnect, resetOnlineForTests, startHealthPolling } from "../lib/online";
import { OfflineBanner, OfflineFrame } from "./OfflineBanner";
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
jest.mock("expo-router", () => {
  const Stack = ({ children }: { children?: ReactNode }) => <>{children}</>;
  Stack.Screen = () => null;
  return {
    useRouter: () => mockRouter,
    useLocalSearchParams: () => mockParams,
    Redirect: () => null,
    Stack,
  };
});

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
  payment_state: "pending",
  // A fixed far-future deadline: 11:10 UTC is 4:40 pm in India, shown as "10 Jan, 4:40 pm".
  payment_due_at: "2099-01-10T11:10:00+00:00",
  can_pay: true,
  paid_at: null,
  refunded_at: null,
  cancel_reason: null,
  needs_review: false,
  invoice: null,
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

const PAID = { ...ORDER, payment_status: "paid", payment_state: "paid", can_pay: false, paid_at: "2026-12-09T11:05:00+00:00" };
const CREDIT = {
  ...ORDER,
  id: "order-credit",
  order_no: "ORD/26-27/00002",
  payment_method: "credit",
  payment_state: "credit_unpaid",
  payment_due_at: null,
  can_pay: false,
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
  /** Makes every PUT fail with the error. */
  putError: unknown;
  /** GET /cart and POST /orders wait for these before answering (loading and "placing" states). */
  cartGate: Promise<void> | null;
  postGate: Promise<void> | null;
  /** DELETE /cart/items/{id} waits for this before answering (a removal still on its way). */
  deleteGate: Promise<void> | null;
  /** GET /me: whether the owner allows this member to order on credit. */
  creditAllowed: boolean;
  /** What GET /orders/order-1 answers (a paid order for Confirmation tests). */
  order: Record<string, unknown>;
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
    cartGate: null,
    postGate: null,
    deleteGate: null,
    creditAllowed: false,
    order: ORDER,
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

  if (path === "/me") return { id: "m1", username: "ramesh", role: "member", credit_allowed: world.creditAllowed };
  if (path === "/cart" && method === "GET") {
    if (world.cartGate) await world.cartGate;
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
      if (world.deleteGate) await world.deleteGate;
      world.entries = world.entries.filter((entry) => entry.product.id !== id);
    }
    return cartOf(world.entries);
  }
  if (path === "/orders" && method === "POST") {
    if (world.postGate) await world.postGate;
    const failure = world.postErrors.shift();
    if (failure) throw failure;
    world.entries = [];
    return (call.body as { payment_method?: string }).payment_method === "credit" ? CREDIT : ORDER;
  }
  if (path === `/orders/${ORDER.id}`) return world.order;
  if (path === `/orders/${CREDIT.id}`) return CREDIT;
  throw new Error(`unexpected request ${method} ${path}`);
});

async function renderWithApp(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
  const utils = await render(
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
  resetOnlineForTests();
});

// ---- Task 1: the tracer ------------------------------------------------------------------------

describe("tracer: cart, checkout, payment placeholder, confirmation", () => {
  it("shows the reference totals, places the order with only address and notes, then payment and confirmation", async () => {
    // Cart: the server's strings, the sentence, and the way on.
    const cart = await renderWithApp(<CartScreen />);
    expect(await screen.findByText("Premium Tea 250 g")).toBeTruthy();
    expect(screen.getByText("Basmati Rice 5 kg")).toBeTruthy();
    expect(screen.getAllByText("₹4,680.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹234.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹4,914.00").length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByRole("button", { name: "Continue to checkout" }));
    expect(mockRouter.push).toHaveBeenCalledWith("/checkout");
    await cart.unmount();

    // Checkout: the address comes from the account; the key is created once.
    await renderWithApp(<CheckoutScreen />);
    const address = await screen.findByLabelText("Delivery address, required");
    expect(address.props.value).toBe("12 Market Road, Chennai 600001");
    expect(screen.getByText("Pay online")).toBeTruthy();
    expect(screen.queryByText("Coming soon")).toBeNull();
    expect(screen.getByText("Subtotal (2 items)")).toBeTruthy();
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Place order" }));
    });
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/payment/${ORDER.id}`));

    const post = world.calls.find((call) => call.method === "POST");
    expect(post).toBeDefined();
    expect(post?.path).toBe("/orders");
    expect(post?.headers["Idempotency-Key"]).toHaveLength(36);
    // SEC-04: nothing but the address, the notes and the payment method is sent.
    expect(Object.keys(post?.body as object).sort()).toEqual(["delivery_address", "notes", "payment_method"]);
    expect(post?.body).toEqual({ delivery_address: "12 Market Road, Chennai 600001", notes: null, payment_method: "online" });
  });

  it("a retailer with credit chooses 'Pay later on credit', places the order and lands on Confirmation with 'Credit · unpaid'", async () => {
    world.creditAllowed = true;
    await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    const credit = await screen.findByRole("radio", { name: /Pay later on credit/ });
    expect(screen.getByRole("radio", { name: /Pay online/ })).toBeTruthy();
    // Pay online is the default.
    expect(screen.getByRole("button", { name: "Place order" })).toBeTruthy();
    await fireEvent.press(credit);
    const place = screen.getByRole("button", { name: "Place order on credit" });
    expect(screen.getByText("The shop confirms credit orders before it sends them.")).toBeTruthy();
    await act(async () => {
      await fireEvent.press(place);
    });
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/confirmation/${CREDIT.id}`));
    expect(mockRouter.replace).not.toHaveBeenCalledWith(`/payment/${CREDIT.id}`);

    const post = postCalls()[0];
    expect(post.path).toBe("/orders");
    expect(post.headers["Idempotency-Key"]).toHaveLength(36);
    expect(post.body).toEqual({
      delivery_address: "12 Market Road, Chennai 600001",
      notes: null,
      payment_method: "credit",
    });

    // The Confirmation the member lands on.
    mockParams = { orderId: CREDIT.id };
    await renderWithApp(<ConfirmationScreen />);
    expect(await screen.findByText("Order placed")).toBeTruthy();
    expect(screen.getByText("Order ORD/26-27/00002")).toBeTruthy();
    expect(screen.getByText("Credit · unpaid")).toBeTruthy();
    expect(screen.getByText("The shop has your order. You will pay the shop later, as agreed.")).toBeTruthy();
  });

  it("Payment shows the order number, the total, the pending chip, the deadline and the Pay button", async () => {
    mockParams = { orderId: ORDER.id };
    await renderWithApp(<PaymentScreen />);
    expect(await screen.findByText("Order ORD/26-27/00001")).toBeTruthy();
    expect(screen.getByText("₹4,914.00")).toBeTruthy();
    expect(screen.getByText("Payment pending")).toBeTruthy();
    expect(
      screen.getByText("Pay before 10 Jan, 4:40 pm. After that the order is cancelled and the items go back on the shelf."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay ₹4,914.00 now" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Go to my orders" }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/orders");
  });

  it("Confirmation for a paid online order says Order placed, Paid, and offers View order and Continue shopping", async () => {
    world.order = PAID;
    mockParams = { orderId: ORDER.id };
    await renderWithApp(<ConfirmationScreen />);
    expect(await screen.findByText("Order placed")).toBeTruthy();
    expect(screen.getByText("Order ORD/26-27/00001")).toBeTruthy();
    expect(screen.getByText("₹4,914.00")).toBeTruthy();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("Payment received. The shop has your order. Your invoice is in My orders.")).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "View order" }));
    expect(mockRouter.replace).toHaveBeenCalledWith(`/order/${ORDER.id}`);
    await fireEvent.press(screen.getByRole("button", { name: "Continue shopping" }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/");
  });
});


// ---- Task 2: editing, line issues, states and the place-order errors ---------------------------------

const putCalls = () => world.calls.filter((call) => call.method === "PUT");
const postCalls = () => world.calls.filter((call) => call.method === "POST");

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("Cart editing", () => {
  it("three fast plus presses send ONE PUT with the final quantity after about 400 ms", async () => {
    await renderWithApp(<CartScreen />);
    await screen.findByText("Premium Tea 250 g");
    const plus = screen.getByRole("button", { name: "Increase quantity of Premium Tea 250 g by 12" });

    jest.useFakeTimers();
    try {
      await fireEvent.press(plus);
      await fireEvent.press(plus);
      await fireEvent.press(plus);
      // The new quantity and its display-only line total show at once.
      expect(screen.getByText("60")).toBeTruthy();
      expect(screen.getByText("₹6,000.00")).toBeTruthy();
      await act(async () => {
        jest.advanceTimersByTime(399);
      });
      expect(putCalls()).toHaveLength(0);
      await act(async () => {
        jest.advanceTimersByTime(2);
      });
      await flush();
      await flush();
    } finally {
      jest.useRealTimers();
    }
    expect(putCalls()).toHaveLength(1);
    expect(putCalls()[0].path).toBe("/cart/items/tea-id");
    expect(putCalls()[0].body).toEqual({ quantity: 60 });
    // The server's figures replace the local ones.
    await waitFor(() => expect(screen.getAllByText("₹6,000.00").length).toBeGreaterThan(0));
  });

  it("a refused quantity (not enough stock) goes back to the last good one with the stock sentence", async () => {
    await renderWithApp(<CartScreen />);
    await screen.findByText("Premium Tea 250 g");
    world.putError = new ApiError(409, "insufficient_stock", "No");
    jest.useFakeTimers();
    try {
      await fireEvent.press(screen.getByRole("button", { name: "Increase quantity of Premium Tea 250 g by 12" }));
      await act(async () => {
        jest.advanceTimersByTime(450);
      });
      await flush();
      await flush();
    } finally {
      jest.useRealTimers();
    }
    expect(await screen.findByText("We do not have that much in stock. Try a smaller quantity.")).toBeTruthy();
    expect(screen.getAllByText("24").length).toBeGreaterThan(0);
    expect(screen.queryByText("36")).toBeNull();
  });

  it("minus at the minimum order shows the Remove hint and sends nothing", async () => {
    world.entries = [{ product: TEA, quantity: 12 }];
    await renderWithApp(<CartScreen />);
    await screen.findByText("Premium Tea 250 g");
    await fireEvent.press(screen.getByRole("button", { name: "Decrease quantity of Premium Tea 250 g by 12" }));
    expect(await screen.findByText("The minimum order is 12. Use Remove to take it out of your cart.")).toBeTruthy();
    expect(putCalls()).toHaveLength(0);
  });

  it("Remove sends DELETE, toasts 'Removed {name}.' and Undo removal puts the same quantity back", async () => {
    await renderWithApp(<CartScreen />);
    await screen.findByText("Premium Tea 250 g");
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Remove Premium Tea 250 g from cart" }));
    });
    expect(await screen.findByText("Removed Premium Tea 250 g.")).toBeTruthy();
    const deletes = world.calls.filter((call) => call.method === "DELETE");
    expect(deletes).toHaveLength(1);
    expect(deletes[0].path).toBe("/cart/items/tea-id");
    await waitFor(() => expect(screen.queryByText("Premium Tea 250 g")).toBeNull());

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Undo removal" }));
    });
    await waitFor(() => expect(putCalls()).toHaveLength(1));
    expect(putCalls()[0].path).toBe("/cart/items/tea-id");
    expect(putCalls()[0].body).toEqual({ quantity: 24 });
    expect(await screen.findByText("Premium Tea 250 g")).toBeTruthy();
  });

  it("Continue to checkout waits while a removal is still on its way (WR-01)", async () => {
    let open: () => void = () => undefined;
    world.deleteGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    await renderWithApp(<CartScreen />);
    await screen.findByText("Premium Tea 250 g");
    expect(screen.getByRole("button", { name: "Continue to checkout" }).props.accessibilityState.disabled).toBe(false);

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Remove Premium Tea 250 g from cart" }));
    });
    const next = screen.getByRole("button", { name: "Continue to checkout" });
    expect(next.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(next);
    expect(mockRouter.push).not.toHaveBeenCalled();

    await act(async () => {
      open();
    });
    expect(await screen.findByText("Removed Premium Tea 250 g.")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue to checkout" }).props.accessibilityState.disabled).toBe(false),
    );
  });

  it("has no clear-cart button", async () => {
    await renderWithApp(<CartScreen />);
    await screen.findByText("Premium Tea 250 g");
    expect(screen.queryByText(/clear/i)).toBeNull();
  });
});

describe("Cart line problems", () => {
  const SENTENCES: [Issue, string][] = [
    ["unavailable", "This item is no longer sold. Remove it to continue."],
    ["out_of_stock", "Out of stock right now. Remove it or check again later."],
    ["below_minimum", "The minimum order is 12. Raise the quantity or remove it."],
    ["off_step", "This item is sold in steps of 12, starting at 12. Change the quantity."],
    ["insufficient_stock", "We do not have that much in stock. Try a smaller quantity."],
  ];

  it.each(SENTENCES)("%s shows its sentence and blocks checkout", async (issue, sentence) => {
    world.entries = [{ product: TEA, quantity: 24, issues: [issue] }];
    await renderWithApp(<CartScreen />);
    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(screen.getByText("Fix the items marked in red to continue.")).toBeTruthy();
    const next = screen.getByRole("button", { name: "Continue to checkout" });
    expect(next.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(next);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("an off-step line moves to the next valid quantity", async () => {
    world.entries = [{ product: TEA, quantity: 25, issues: ["off_step"] }];
    await renderWithApp(<CartScreen />);
    await screen.findByText("Premium Tea 250 g");
    jest.useFakeTimers();
    try {
      await fireEvent.press(screen.getByRole("button", { name: "Increase quantity of Premium Tea 250 g by 12" }));
      await act(async () => {
        jest.advanceTimersByTime(450);
      });
      await flush();
      await flush();
    } finally {
      jest.useRealTimers();
    }
    expect(putCalls()[0].body).toEqual({ quantity: 36 });
  });

  it("after a refused order the Cart shows the changed-cart notice with the lines marked", async () => {
    mockParams = { notice: "cart_changed" };
    world.entries = [{ product: TEA, quantity: 24, issues: ["out_of_stock"] }];
    await renderWithApp(<CartScreen />);
    expect(await screen.findByText("Some items in your cart changed. Check the items marked in red.")).toBeTruthy();
  });
});

describe("Cart states", () => {
  it("empty: 'Your cart is empty' with Browse products", async () => {
    world.entries = [];
    await renderWithApp(<CartScreen />);
    expect(await screen.findByText("Your cart is empty")).toBeTruthy();
    expect(screen.getByText("Add products in bulk quantities.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Browse products" }));
    expect(mockRouter.push).toHaveBeenCalledWith("/products");
    expect(screen.queryByRole("button", { name: "Continue to checkout" })).toBeNull();
  });

  it("loading: 3 skeleton lines and a skeleton totals area", async () => {
    let open: () => void = () => undefined;
    world.cartGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    await renderWithApp(<CartScreen />);
    expect(screen.getAllByTestId("skeleton-row")).toHaveLength(3);
    expect(screen.getByTestId("skeleton-totals")).toBeTruthy();
    await act(async () => {
      open();
    });
    expect(await screen.findByText("Premium Tea 250 g")).toBeTruthy();
  });

  it("error: 'We could not load your cart' with Try loading again", async () => {
    world.cartError = new ApiError(500, "http_500", "boom");
    await renderWithApp(<CartScreen />);
    expect(await screen.findByText("We could not load your cart")).toBeTruthy();
    world.cartError = null;
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Try loading again" }));
    });
    expect(await screen.findByText("Premium Tea 250 g")).toBeTruthy();
  });

  it("the header reads '1 item' or '2 items'", async () => {
    const first = await renderWithApp(<CartScreen />);
    expect(await screen.findByText("2 items")).toBeTruthy();
    await first.unmount();
    world.entries = [{ product: TEA, quantity: 24 }];
    await renderWithApp(<CartScreen />);
    expect(await screen.findByText("1 item")).toBeTruthy();
  });
});

describe("Checkout fields", () => {
  it("a blank address says 'Enter a delivery address.' and sends nothing", async () => {
    await renderWithApp(<CheckoutScreen />);
    const address = await screen.findByLabelText("Delivery address, required");
    await fireEvent.changeText(address, "   ");
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Place order" }));
    });
    expect(screen.getAllByText("Enter a delivery address.").length).toBeGreaterThan(0);
    expect(postCalls()).toHaveLength(0);
  });

  it("address and notes allow 500 characters and the counter starts at 400", async () => {
    await renderWithApp(<CheckoutScreen />);
    const address = await screen.findByLabelText("Delivery address, required");
    const notes = screen.getByLabelText("Notes");
    expect(address.props.maxLength).toBe(500);
    expect(notes.props.maxLength).toBe(500);
    expect(address.props.multiline).toBe(true);
    expect(notes.props.multiline).toBe(true);
    expect(screen.queryByText(/ \/ 500$/)).toBeNull();
    await fireEvent.changeText(notes, "n".repeat(399));
    expect(screen.queryByText("399 / 500")).toBeNull();
    await fireEvent.changeText(notes, "n".repeat(400));
    expect(screen.getByText("400 / 500")).toBeTruthy();
    await fireEvent.changeText(address, "a".repeat(450));
    expect(screen.getByText("450 / 500")).toBeTruthy();
  });

  it("sends the edited address and the notes", async () => {
    await renderWithApp(<CheckoutScreen />);
    const address = await screen.findByLabelText("Delivery address, required");
    await fireEvent.changeText(address, "Godown 4, Mount Road");
    await fireEvent.changeText(screen.getByLabelText("Notes"), "Deliver before noon");
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Place order" }));
    });
    await waitFor(() => expect(postCalls()).toHaveLength(1));
    expect(postCalls()[0].body).toEqual({
      delivery_address: "Godown 4, Mount Road",
      notes: "Deliver before noon",
      payment_method: "online",
    });
  });
});

describe("Place order errors", () => {
  async function place() {
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Place order" }));
    });
  }

  it("cart_invalid returns to the Cart with the changed-cart notice", async () => {
    world.postErrors = [new ApiError(409, "cart_invalid", "x", { items: [{ product_id: "tea-id", reason: "off_step" }] })];
    await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    await place();
    await waitFor(() =>
      expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: "/cart", params: { notice: "cart_changed" } }),
    );
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("cart_empty says 'Your cart is empty.' with Browse products", async () => {
    world.postErrors = [new ApiError(409, "cart_empty", "x")];
    await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    await place();
    expect(await screen.findByText("Your cart is empty.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Browse products" }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/products");
  });

  it("busy_try_again keeps the order unplaced and the retry reuses the same key", async () => {
    world.postErrors = [new ApiError(503, "busy_try_again", "x")];
    await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    await place();
    expect(await screen.findByText("The shop is busy right now. Nothing was ordered. Try placing the order again.")).toBeTruthy();
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Try placing order again" }));
    });
    await waitFor(() => expect(postCalls()).toHaveLength(2));
    expect(postCalls()[1].headers["Idempotency-Key"]).toBe(postCalls()[0].headers["Idempotency-Key"]);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/payment/${ORDER.id}`));
  });

  it("a network error points to My orders and the safe retry uses the same key", async () => {
    world.postErrors = [new ApiError(0, "network_error", "Cannot reach the server.")];
    await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    await place();
    expect(await screen.findByText("We could not confirm your order. Check My orders before you try again.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "View my orders" }));
    expect(mockRouter.push).toHaveBeenCalledWith("/orders");
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Try placing order again" }));
    });
    await waitFor(() => expect(postCalls()).toHaveLength(2));
    expect(postCalls()[1].headers["Idempotency-Key"]).toBe(postCalls()[0].headers["Idempotency-Key"]);
    expect(postCalls()[0].headers["Idempotency-Key"]).toHaveLength(36);
  });

  it("while placing the button reads 'Placing order…' and Android back is ignored", async () => {
    let open: () => void = () => undefined;
    world.postGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const add = jest.spyOn(BackHandler, "addEventListener");
    try {
      await renderWithApp(<CheckoutScreen />);
      await screen.findByLabelText("Delivery address, required");
      const latest = () =>
        add.mock.calls.filter((call) => call[0] === "hardwareBackPress").at(-1)?.[1] as () => boolean;
      expect(latest()()).toBe(false);
      await place();
      // The overlay is a modal view, so the button behind it is hidden from the accessibility tree.
      expect(screen.getByLabelText("Placing order…", { includeHiddenElements: true })).toBeTruthy();
      expect(screen.getByLabelText("Placing order")).toBeTruthy();
      expect(screen.getByTestId("placing-overlay")).toBeTruthy();
      expect(latest()()).toBe(true);
      await act(async () => {
        open();
      });
      await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/payment/${ORDER.id}`));
    } finally {
      add.mockRestore();
    }
  });
});

describe("Payment options", () => {
  it("without credit: one selected read-only 'Pay online' row, no radio group, 'Place order', online, then Payment", async () => {
    await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    expect(await screen.findByTestId("payment-option-readonly")).toBeTruthy();
    expect(screen.getByText("Pay online")).toBeTruthy();
    expect(screen.getByText("UPI, cards and net banking")).toBeTruthy();
    expect(screen.queryByText("Pay later on credit")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(
      screen.getByText("You pay on the next screen. If you do not pay in time, the order is cancelled and the items go back on the shelf."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Place order on credit" })).toBeNull();

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Place order" }));
    });
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/payment/${ORDER.id}`));
    expect(postCalls()[0].body).toMatchObject({ payment_method: "online" });
  });

  it("with credit: two radio rows, Pay online selected by default, checked state follows the choice, the note changes", async () => {
    world.creditAllowed = true;
    await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    const online = await screen.findByRole("radio", { name: /Pay online/ });
    const credit = screen.getByRole("radio", { name: /Pay later on credit/ });
    expect(screen.getByText("You pay the shop yourself later. The shop will tell you how.")).toBeTruthy();
    expect(screen.queryByTestId("payment-option-readonly")).toBeNull();
    expect(online.props.accessibilityState.checked).toBe(true);
    expect(credit.props.accessibilityState.checked).toBe(false);
    expect(
      screen.getByText("You pay on the next screen. If you do not pay in time, the order is cancelled and the items go back on the shelf."),
    ).toBeTruthy();

    await fireEvent.press(credit);
    expect(screen.getByRole("radio", { name: /Pay later on credit/ }).props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole("radio", { name: /Pay online/ }).props.accessibilityState.checked).toBe(false);
    expect(screen.getByText("The shop confirms credit orders before it sends them.")).toBeTruthy();
    expect(screen.queryByText(/You pay on the next screen/)).toBeNull();

    await fireEvent.press(screen.getByRole("radio", { name: /Pay online/ }));
    expect(screen.getByRole("button", { name: "Place order" })).toBeTruthy();
  });

  it("the choice survives editing the address and the notes", async () => {
    world.creditAllowed = true;
    await renderWithApp(<CheckoutScreen />);
    const address = await screen.findByLabelText("Delivery address, required");
    await fireEvent.press(await screen.findByRole("radio", { name: /Pay later on credit/ }));
    await fireEvent.changeText(address, "Godown 4, Mount Road");
    await fireEvent.changeText(screen.getByLabelText("Notes"), "Deliver before noon");
    expect(screen.getByRole("radio", { name: /Pay later on credit/ }).props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole("button", { name: "Place order on credit" })).toBeTruthy();
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Place order on credit" }));
    });
    await waitFor(() => expect(postCalls()).toHaveLength(1));
    expect(postCalls()[0].body).toEqual({
      delivery_address: "Godown 4, Mount Road",
      notes: "Deliver before noon",
      payment_method: "credit",
    });
  });

  it("while placing on credit the button reads 'Placing order…'", async () => {
    world.creditAllowed = true;
    let open: () => void = () => undefined;
    world.postGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    await fireEvent.press(await screen.findByRole("radio", { name: /Pay later on credit/ }));
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Place order on credit" }));
    });
    expect(screen.getByLabelText("Placing order…", { includeHiddenElements: true })).toBeTruthy();
    await act(async () => {
      open();
    });
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/confirmation/${CREDIT.id}`));
  });

  it("403 credit_not_allowed shows the refusal, resets to Pay online and the retry keeps the key and asks for online", async () => {
    world.creditAllowed = true;
    world.postErrors = [new ApiError(403, "credit_not_allowed", "Credit is not allowed")];
    await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    await fireEvent.press(await screen.findByRole("radio", { name: /Pay later on credit/ }));
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Place order on credit" }));
    });
    expect(
      await screen.findByText("Pay later on credit is not available for your account. Choose Pay online."),
    ).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Pay online/ }).props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole("radio", { name: /Pay later on credit/ }).props.accessibilityState.checked).toBe(false);
    expect(mockRouter.replace).not.toHaveBeenCalled();

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Place order" }));
    });
    await waitFor(() => expect(postCalls()).toHaveLength(2));
    expect(postCalls()[0].body).toMatchObject({ payment_method: "credit" });
    expect(postCalls()[1].body).toMatchObject({ payment_method: "online" });
    expect(postCalls()[1].headers["Idempotency-Key"]).toBe(postCalls()[0].headers["Idempotency-Key"]);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/payment/${ORDER.id}`));
  });

  it("when /me later says credit is off, the credit row goes and a credit choice falls back to online", async () => {
    world.creditAllowed = true;
    const { queryClient } = await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    await fireEvent.press(await screen.findByRole("radio", { name: /Pay later on credit/ }));
    expect(screen.getByRole("button", { name: "Place order on credit" })).toBeTruthy();
    world.creditAllowed = false;
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["me"] });
      // Let react-query's batched notification reach the screen inside act.
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    await waitFor(() => expect(screen.queryByText("Pay later on credit")).toBeNull());
    expect(screen.getByRole("button", { name: "Place order" })).toBeTruthy();
  });
});

describe("Confirmation variants", () => {
  it("an online order still unpaid goes to the Payment screen", async () => {
    mockParams = { orderId: ORDER.id };
    await renderWithApp(<ConfirmationScreen />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/payment/${ORDER.id}`));
    expect(screen.queryByText("Order placed")).toBeNull();
  });

  it("an online order whose payment failed also goes to the Payment screen", async () => {
    world.order = { ...ORDER, payment_status: "failed", payment_state: "failed" };
    mockParams = { orderId: ORDER.id };
    await renderWithApp(<ConfirmationScreen />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/payment/${ORDER.id}`));
  });

  it("a paid online order stays on Confirmation with the Paid chip and no redirect", async () => {
    world.order = PAID;
    mockParams = { orderId: ORDER.id };
    await renderWithApp(<ConfirmationScreen />);
    expect(await screen.findByText("Paid")).toBeTruthy();
    expect(screen.getByText("Payment received. The shop has your order. Your invoice is in My orders.")).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("a credit order shows 'Credit · unpaid' and never redirects to Payment", async () => {
    mockParams = { orderId: CREDIT.id };
    await renderWithApp(<ConfirmationScreen />);
    expect(await screen.findByText("Credit · unpaid")).toBeTruthy();
    expect(screen.getByText("The shop has your order. You will pay the shop later, as agreed.")).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe("Android back after placing", () => {
  it.each([
    ["Payment", PaymentScreen],
    ["Confirmation", ConfirmationScreen],
  ])("%s: back goes to the Orders tab, never into Checkout", async (name, Screen) => {
    // A paid order, so Confirmation stays on screen instead of sending the member to Payment.
    if (name === "Confirmation") world.order = PAID;
    mockParams = { orderId: ORDER.id };
    const add = jest.spyOn(BackHandler, "addEventListener");
    try {
      await renderWithApp(<Screen />);
      await screen.findByText("Order ORD/26-27/00001");
      const handler = add.mock.calls.find((call) => call[0] === "hardwareBackPress")?.[1] as () => boolean;
      expect(handler()).toBe(true);
      expect(mockRouter.replace).toHaveBeenCalledWith("/orders");
      expect(mockRouter.back).not.toHaveBeenCalled();
    } finally {
      add.mockRestore();
    }
  });

  it("Payment has no back button", async () => {
    mockParams = { orderId: ORDER.id };
    await renderWithApp(<PaymentScreen />);
    await screen.findByText("Order ORD/26-27/00001");
    expect(screen.queryByRole("button", { name: /^Back/ })).toBeNull();
  });
});

// ---- Task 3: offline banner, health polling and blocked actions ---------------------------------------

// The real API client (the mocked module above replaces only apiJson) talking to a fake fetch.
const realApi = jest.requireActual("../lib/api") as typeof import("../lib/api");
const realFetch = globalThis.fetch;
const mockFetch = jest.fn();

function okResponse(status = 200, body: unknown = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

describe("Offline", () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_BASE_URL = "http://api.test";
    mockFetch.mockReset();
    globalThis.fetch = mockFetch as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    jest.useRealTimers();
  });

  it("a network failure marks the app offline, shows the banner and keeps the cart on screen", async () => {
    await renderWithApp(
      <>
        <OfflineBanner />
        <CartScreen />
      </>,
    );
    await screen.findByText("Premium Tea 250 g");
    expect(screen.queryByTestId("offline-banner")).toBeNull();

    mockFetch.mockRejectedValueOnce(new TypeError("Network request failed"));
    await act(async () => {
      await expect(realApi.apiFetch("/cart")).rejects.toMatchObject({ code: "network_error", status: 0 });
    });
    expect(isOnline()).toBe(false);
    expect(screen.getByText("No internet. You are seeing the last information we loaded.")).toBeTruthy();
    expect(screen.getByText("Premium Tea 250 g")).toBeTruthy();
    expect(screen.getByText("Basmati Rice 5 kg")).toBeTruthy();
  });

  it("a request that takes longer than 10 seconds marks the app offline", async () => {
    mockFetch.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    jest.useFakeTimers();
    const outcome = realApi.apiFetch("/cart").catch((error: unknown) => error);
    await jest.advanceTimersByTimeAsync(0);
    expect(isOnline()).toBe(true);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(await outcome).toMatchObject({ code: "network_error" });
    expect(isOnline()).toBe(false);
  });

  it("while offline a PUT, POST or DELETE is refused before any request, with the offline sentence", async () => {
    markOffline();
    for (const method of ["PUT", "POST", "DELETE"]) {
      const error = await realApi.apiFetch("/cart/items/x", { method }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 0, code: "offline" });
      expect(realApi.errorMessage(error)).toBe("You are offline. Connect to the internet and try again.");
    }
    expect(mockFetch).not.toHaveBeenCalled();

    // A read is still tried, and an answer brings the app back online.
    mockFetch.mockResolvedValueOnce(okResponse(200, { lines: [] }));
    await realApi.apiFetch("/cart");
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(isOnline()).toBe(true);
  });

  it("429 and 5xx answers keep their messages and do not mark the app offline", async () => {
    mockFetch.mockResolvedValueOnce(okResponse(429, { detail: "slow" }));
    const tooFast = await realApi.apiFetch("/cart").catch((e: unknown) => e);
    expect(realApi.errorMessage(tooFast)).toBe("You are doing that too fast. Wait a minute and try again.");
    mockFetch.mockResolvedValueOnce(okResponse(503, { detail: "down" }));
    const server = await realApi.apiFetch("/cart").catch((e: unknown) => e);
    expect(realApi.errorMessage(server)).toBe(
      "Something went wrong on our side. Nothing was changed. Try again in a moment.",
    );
    expect(isOnline()).toBe(true);
  });

  it("offline, GET /health runs every 10 s with a 5 s timeout; the first 200 clears the banner", async () => {
    jest.useFakeTimers();
    await renderWithApp(<OfflineBanner />);
    const reconnected = jest.fn();
    onReconnect(reconnected);
    const stop = startHealthPolling();
    try {
      await act(async () => {
        markOffline();
      });
      expect(screen.getByTestId("offline-banner")).toBeTruthy();

      await act(async () => {
        await jest.advanceTimersByTimeAsync(9_999);
      });
      expect(mockFetch).not.toHaveBeenCalled();

      // First check: no answer in time. It is cut off after 5 seconds and the banner stays.
      mockFetch.mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      );
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1);
      });
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][0]).toBe("http://api.test/health");
      const firstSignal = (mockFetch.mock.calls[0][1] as RequestInit).signal as AbortSignal;
      expect(firstSignal.aborted).toBe(false);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      expect(firstSignal.aborted).toBe(true);
      expect(screen.getByTestId("offline-banner")).toBeTruthy();

      // Next tick (10 s after the first): 200 brings the app back.
      mockFetch.mockResolvedValueOnce(okResponse(200));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(screen.queryByTestId("offline-banner")).toBeNull();
      expect(isOnline()).toBe(true);
      expect(reconnected).toHaveBeenCalledTimes(1);

      // Polling stops once online.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30_000);
      });
      expect(mockFetch).toHaveBeenCalledTimes(2);
    } finally {
      stop();
    }
  });

  it("returning to the foreground triggers one immediate check", async () => {
    let onChange: (state: string) => void = () => undefined;
    // React Native's Jest setup already makes AppState.addEventListener a mock function.
    (AppState.addEventListener as jest.Mock).mockImplementationOnce((_type: string, handler: unknown) => {
      onChange = handler as (state: string) => void;
      return { remove: () => undefined };
    });
    markOffline();
    mockFetch.mockResolvedValue(okResponse(200));
    const stop = startHealthPolling();
    try {
      onChange("background");
      expect(mockFetch).not.toHaveBeenCalled();
      await act(async () => {
        onChange("active");
        await Promise.resolve();
      });
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
      expect(mockFetch.mock.calls[0][0]).toBe("http://api.test/health");
      await waitFor(() => expect(isOnline()).toBe(true));
    } finally {
      stop();
    }
  });

  it("the member layout polls while offline and refetches the screens when the server answers", async () => {
    jest.useFakeTimers();
    // The banner frame now lives in the root layout (03-16), so the test supplies it around the member layout.
    const { queryClient } = await renderWithApp(
      <OfflineFrame>
        <AppLayout />
      </OfflineFrame>,
    );
    const refetch = jest.spyOn(queryClient, "refetchQueries");
    await act(async () => {
      markOffline();
    });
    expect(screen.getByText("No internet. You are seeing the last information we loaded.")).toBeTruthy();
    mockFetch.mockResolvedValue(okResponse(200));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(mockFetch).toHaveBeenCalledWith("http://api.test/health", expect.anything());
    expect(screen.queryByText("No internet. You are seeing the last information we loaded.")).toBeNull();
    expect(refetch).toHaveBeenCalledWith({ type: "active" });
  });

  it("Cart: Continue to checkout is disabled with 'You are offline.'", async () => {
    await renderWithApp(<CartScreen />);
    await screen.findByText("Premium Tea 250 g");
    await act(async () => {
      markOffline();
    });
    expect(screen.getByText("You are offline.")).toBeTruthy();
    const next = screen.getByRole("button", { name: "Continue to checkout" });
    expect(next.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(next);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("Checkout: Place order is disabled with the offline sentence and sends nothing", async () => {
    await renderWithApp(<CheckoutScreen />);
    await screen.findByLabelText("Delivery address, required");
    await act(async () => {
      markOffline();
    });
    expect(screen.getByText("You are offline. Connect to the internet to place your order.")).toBeTruthy();
    const place = screen.getByRole("button", { name: "Place order" });
    expect(place.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(place);
    expect(postCalls()).toHaveLength(0);
  });

  it("a stepper change refused as offline shows the offline toast", async () => {
    await renderWithApp(<CartScreen />);
    await screen.findByText("Premium Tea 250 g");
    world.putError = new ApiError(0, "offline", "You are offline. Connect to the internet and try again.");
    jest.useFakeTimers();
    try {
      await fireEvent.press(screen.getByRole("button", { name: "Increase quantity of Premium Tea 250 g by 12" }));
      await act(async () => {
        jest.advanceTimersByTime(450);
      });
      await flush();
      await flush();
    } finally {
      jest.useRealTimers();
    }
    expect(await screen.findByText("You are offline. Connect to the internet and try again.")).toBeTruthy();
  });
});
