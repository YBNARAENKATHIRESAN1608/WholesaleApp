import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { AccessibilityInfo } from "react-native";

import CartScreen from "../../app/(app)/(tabs)/cart";
import OrdersScreen from "../../app/(app)/(tabs)/orders";
import OrderDetailScreen from "../../app/(app)/order/[id]";

import { cartKey } from "../api/cart";
import { reorderNoticeKey, reorderNoticeText, type OrderOut } from "../api/orders";
import { ApiError } from "../lib/api";
import { markOffline, resetOnlineForTests } from "../lib/online";
import { ConfirmSheet } from "./ConfirmSheet";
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
const mockApiFetch = jest.fn();
jest.mock("../lib/api", () => {
  const actual = jest.requireActual("../lib/api");
  return {
    ...actual,
    apiJson: (...args: unknown[]) => mockApiJson(...args),
    apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  };
});

// The invoice is saved in the app cache and handed to the share sheet; both are faked here.
const mockWrite = jest.fn();
const mockCreate = jest.fn();
const mockFiles: { dir: string; name: string }[] = [];
jest.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache/" },
  File: class {
    uri: string;
    constructor(dir: string, name: string) {
      mockFiles.push({ dir, name });
      this.uri = `${dir}${name}`;
    }
    create(...args: unknown[]) {
      mockCreate(...args);
    }
    // SDK 58: File.write returns a Promise
    write(...args: unknown[]) {
      return mockWrite(...args);
    }
  },
}));
const mockShare = jest.fn();
const mockShareAvailable = jest.fn();
jest.mock("expo-sharing", () => ({
  isAvailableAsync: () => mockShareAvailable(),
  shareAsync: (...args: unknown[]) => mockShare(...args),
}));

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
  id: "11111111-1111-4111-8111-111111111111",
  order_no: "ORD/26-27/00001",
  status: "placed",
  payment_method: "online",
  payment_status: "pending",
  payment_state: "pending",
  payment_due_at: "2026-12-08T05:00:00+00:00",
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
  id: "22222222-2222-4222-8222-222222222222",
  order_no: "ORD/26-27/00002",
  status: "confirmed",
  placed_at: "2026-12-09T09:30:00+00:00",
  confirmed_at: "2026-12-09T11:00:00+00:00",
  can_pay: false, // the shop confirmed it: only a Placed order can still be paid
  can_cancel: false,
};

function summaryOf(order: OrderOut) {
  return {
    id: order.id,
    order_no: order.order_no,
    status: order.status,
    payment_method: order.payment_method,
    payment_status: order.payment_status,
    payment_state: order.payment_state,
    needs_review: order.needs_review,
    cancel_reason: order.cancel_reason,
    total: order.total,
    item_count: order.item_count,
    placed_at: order.placed_at,
  };
}

interface Call {
  method: string;
  path: string;
}

const MANGO_CART = {
  lines: [
    {
      product_id: "tea-id",
      sku: "TEA-250",
      name: "Premium Tea",
      unit: "250 g",
      pack_size: "Carton of 12",
      icon: null,
      thumb_url: null,
      price: "100.00",
      gst_rate: "5.00",
      moq: 12,
      qty_step: 12,
      quantity: 24,
      line_subtotal: "2400.00",
      line_gst: "120.00",
      line_total: "2520.00",
      stock_status: "in_stock",
      issues: [],
    },
  ],
  item_count: 1,
  subtotal: "2400.00",
  gst_total: "120.00",
  total: "2520.00",
  has_issues: false,
};

interface World {
  orders: OrderOut[];
  calls: Call[];
  /** GET /orders answers with this error while set. */
  listError: unknown;
  /** GET /orders waits for this before answering. */
  listGate: Promise<void> | null;
  /** Page 2 of GET /orders fails with this error while set. */
  page2Error: unknown;
  /** Total reported by GET /orders (default: the number of orders). */
  listTotal: number | null;
  /** POST /orders/{id}/cancel: the error to throw once, and a gate to wait for. */
  cancelError: unknown;
  cancelGate: Promise<void> | null;
  /** POST /cart/reorder/{id} answers with this. */
  reorder: { added: number; skipped: { product_id: string; name: string; reason: string }[]; cart: unknown };
  cart: unknown;
}

let world: World;

function resetWorld() {
  world = {
    orders: [{ ...NEWER }, { ...OLDER }],
    calls: [],
    listError: null,
    listGate: null,
    page2Error: null,
    listTotal: null,
    cancelError: null,
    cancelGate: null,
    reorder: { added: 1, skipped: [], cart: MANGO_CART },
    cart: MANGO_CART,
  };
}

mockApiJson.mockImplementation(async (path: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  world.calls.push({ method, path });
  const list = /^\/orders\?page=(\d+)&page_size=20$/.exec(path);
  if (list && method === "GET") {
    if (world.listGate) await world.listGate;
    if (world.listError) throw world.listError;
    const page = Number(list[1]);
    if (page === 2 && world.page2Error) throw world.page2Error;
    return {
      items: page === 1 ? world.orders.map(summaryOf) : [],
      page,
      page_size: 20,
      total: world.listTotal ?? world.orders.length,
    };
  }
  const cancel = /^\/orders\/([^/]+)\/cancel$/.exec(path);
  if (cancel && method === "POST") {
    if (world.cancelGate) await world.cancelGate;
    if (world.cancelError) throw world.cancelError;
    const order = world.orders.find((entry) => entry.id === cancel[1]);
    if (!order) throw new ApiError(404, "not_found", "Not found");
    Object.assign(order, { status: "cancelled", cancelled_at: "2026-12-09T11:00:00+00:00", can_cancel: false });
    return order;
  }
  const detail = /^\/orders\/([^/]+)$/.exec(path);
  if (detail && method === "GET") {
    const found = world.orders.find((order) => order.id === decodeURIComponent(detail[1]));
    if (!found) throw new ApiError(404, "not_found", "Not found");
    return found;
  }
  const reorder = /^\/cart\/reorder\/([^/]+)$/.exec(path);
  if (reorder && method === "POST") return world.reorder;
  if (path === "/cart" && method === "GET") return world.cart;
  throw new Error(`unexpected request ${method} ${path}`);
});

function newClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
}

async function renderWithApp(node: ReactNode, queryClient: QueryClient = newClient()) {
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
  mockFiles.length = 0;
  mockWrite.mockResolvedValue(undefined);
  mockShareAvailable.mockResolvedValue(true);
  mockShare.mockResolvedValue(undefined);
  mockApiFetch.mockImplementation(async (path: string) => {
    world.calls.push({ method: "GET", path });
    return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer };
  });
  resetWorld();
});

// ---- Task 1: the tracer ------------------------------------------------------------------------

describe("tracer: My orders and the order timeline", () => {
  it("lists the newest order first and opens it", async () => {
    await renderWithApp(<OrdersScreen />);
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

    await fireEvent.press(cards[0]);
    expect(mockRouter.push).toHaveBeenCalledWith("/order/22222222-2222-4222-8222-222222222222");
  });

  it("shows the saved snapshot and the timeline of a confirmed order", async () => {
    mockParams = { id: "22222222-2222-4222-8222-222222222222" };
    await renderWithApp(<OrderDetailScreen />);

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
    expect(world.calls.map((call) => call.path)).toEqual(["/orders/22222222-2222-4222-8222-222222222222"]);
  });

  it("goes back to My orders", async () => {
    mockParams = { id: "11111111-1111-4111-8111-111111111111" };
    await renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00001");
    await fireEvent.press(screen.getByRole("button", { name: "Back to My orders" }));
    expect(mockRouter.dismissTo).toHaveBeenCalledWith("/orders");
  });
});

const PAID_ID = "33333333-3333-4333-8333-333333333333";
const PAID: OrderOut = {
  ...OLDER,
  id: PAID_ID,
  order_no: "ORD/26-27/00003",
  payment_status: "paid",
  payment_state: "paid",
  can_pay: false,
  can_cancel: false,
  paid_at: "2026-12-09T09:35:00+00:00",
  invoice: { number: "INV/26-27/0001", date: "2026-12-09", total: "4914.00", printable: true },
};

describe("tracer: a paid order, its payment details and its invoice (PAY-03, INV-04)", () => {
  it("shows Paid with the invoice number and opens the invoice PDF in the share sheet", async () => {
    world.orders = [{ ...PAID }];
    mockParams = { id: PAID_ID };
    await renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00003");

    // The Payment card: method, status chip, paid time and invoice number.
    const card = screen.getByTestId("payment-card");
    expect(within(card).getByText("Online")).toBeTruthy();
    expect(within(card).getByText("Paid")).toBeTruthy();
    expect(within(card).getByText("9 Dec 2026, 3:05 pm")).toBeTruthy();
    expect(within(card).getByText("INV/26-27/0001")).toBeTruthy();
    // The "Status" heading no longer carries the payment chip.
    expect(screen.getAllByTestId("payment-chip")).toHaveLength(1);

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Download invoice" }));
    });
    await waitFor(() => expect(mockShare).toHaveBeenCalledTimes(1));
    expect(world.calls.filter((call) => call.path.endsWith("/invoice"))).toEqual([
      { method: "GET", path: `/orders/${PAID_ID}/invoice` },
    ]);
    expect(mockFiles).toEqual([{ dir: "file:///cache/", name: "Invoice-INV-26-27-0001.pdf" }]);
    expect(mockWrite).toHaveBeenCalledWith(new Uint8Array([37, 80, 68, 70]));
    expect(mockShare).toHaveBeenCalledWith("file:///cache/Invoice-INV-26-27-0001.pdf", {
      mimeType: "application/pdf",
      UTI: "com.adobe.pdf",
      dialogTitle: "INV/26-27/0001",
    });
    // Reorder items stays, and the button is idle again.
    expect(screen.getByRole("button", { name: "Reorder items" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download invoice" })).toBeTruthy();
  });

  it("shows the Paid chip on the paid order's row in My orders", async () => {
    world.orders = [{ ...PAID }];
    await renderWithApp(<OrdersScreen />);
    const card = (await screen.findAllByTestId("order-card"))[0];
    expect(within(card).getByText("Paid")).toBeTruthy();
    expect(within(card).getByText("Placed")).toBeTruthy();
    expect(within(card).getByText("8 Dec 2026 · 2 items")).toBeTruthy();
  });
});

// ---- Task 2: cancel, reorder, states ---------------------------------------------------------------

const postCalls = () => world.calls.filter((call) => call.method === "POST");
const sheet = () => screen.getByTestId("confirm-sheet");

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe("Cancel order (ORD-03, D-09)", () => {
  beforeEach(() => {
    mockParams = { id: "11111111-1111-4111-8111-111111111111" };
  });

  it("asks first, with Keep order first, and cancels only after the destructive choice", async () => {
    await renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00001");
    expect(screen.getByRole("button", { name: "Reorder items" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Cancel order" }));
    expect(screen.getByText("Cancel order ORD/26-27/00001?")).toBeTruthy();
    expect(screen.getByText("The items go back on the shop's shelf. You can place a new order any time.")).toBeTruthy();
    expect(postCalls()).toHaveLength(0);

    // Keep order is the first button of the sheet, Cancel order the second.
    const buttons = within(sheet()).getAllByRole("button");
    expect(buttons.map((button) => button.props.accessibilityLabel)).toEqual(["Keep order", "Cancel order"]);
    expect(sheet().props.accessibilityViewIsModal).toBe(true);

    await act(async () => {
      await fireEvent.press(within(sheet()).getByRole("button", { name: "Cancel order" }));
    });
    await waitFor(() => expect(screen.getByText("Order cancelled.")).toBeTruthy());
    expect(postCalls()).toEqual([{ method: "POST", path: "/orders/11111111-1111-4111-8111-111111111111/cancel" }]);
    expect(screen.queryByTestId("confirm-sheet")).toBeNull();
    // The detail now shows the cancelled order, with no Cancel button.
    await waitFor(() => expect(screen.getByTestId("timeline-cancelled")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull();
    // And the orders list is fetched again the next time it is opened.
  });

  it("Keep order, the scrim and Android back all close the sheet without cancelling", async () => {
    await renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00001");

    await fireEvent.press(screen.getByRole("button", { name: "Cancel order" }));
    await fireEvent.press(within(sheet()).getByRole("button", { name: "Keep order" }));
    expect(screen.queryByTestId("confirm-sheet")).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: "Cancel order" }));
    await fireEvent.press(screen.getByTestId("confirm-scrim", { includeHiddenElements: true }));
    expect(screen.queryByTestId("confirm-sheet")).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: "Cancel order" }));
    await fireEvent(screen.getByTestId("confirm-modal"), "requestClose");
    expect(screen.queryByTestId("confirm-sheet")).toBeNull();

    expect(postCalls()).toHaveLength(0);
    expect(screen.queryByText("Order cancelled.")).toBeNull();
  });

  it("disables both buttons and ignores back and scrim while the cancel is on its way", async () => {
    const hold = gate();
    world.cancelGate = hold.promise;
    await renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00001");

    await fireEvent.press(screen.getByRole("button", { name: "Cancel order" }));
    await act(async () => {
      await fireEvent.press(within(sheet()).getByRole("button", { name: "Cancel order" }));
    });
    await waitFor(() => expect(within(sheet()).getByRole("button", { name: "Cancelling order" })).toBeTruthy());
    const keep = within(sheet()).getByRole("button", { name: "Keep order" });
    const cancelling = within(sheet()).getByRole("button", { name: "Cancelling order" });
    expect(keep.props.accessibilityState.disabled).toBe(true);
    expect(cancelling.props.accessibilityState.disabled).toBe(true);
    await fireEvent(screen.getByTestId("confirm-modal"), "requestClose");
    await fireEvent.press(screen.getByTestId("confirm-scrim", { includeHiddenElements: true }));
    expect(screen.getByTestId("confirm-sheet")).toBeTruthy();

    await act(async () => {
      hold.open();
    });
    await waitFor(() => expect(screen.getByText("Order cancelled.")).toBeTruthy());
    expect(postCalls()).toHaveLength(1);
  });

  it("shows no Cancel button once the shop has confirmed the order", async () => {
    mockParams = { id: "22222222-2222-4222-8222-222222222222" };
    await renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00002");
    expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reorder items" })).toBeTruthy();
  });

  it("explains a 409 (the shop confirmed it a moment ago) and refreshes the detail", async () => {
    world.cancelError = new ApiError(409, "invalid_transition", "Cannot cancel");
    await renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00001");
    // The shop confirms the order just before the retailer taps.
    Object.assign(world.orders[1], { status: "confirmed", confirmed_at: "2026-12-09T11:00:00+00:00", can_cancel: false });

    await fireEvent.press(screen.getByRole("button", { name: "Cancel order" }));
    await act(async () => {
      await fireEvent.press(within(sheet()).getByRole("button", { name: "Cancel order" }));
    });
    await waitFor(() =>
      expect(
        screen.getByText("The shop has already confirmed this order, so it cannot be cancelled here. Please call the shop."),
      ).toBeTruthy(),
    );
    expect(screen.queryByTestId("confirm-sheet")).toBeNull();
    // The detail was fetched again and now shows Confirmed with no Cancel button.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull());
    expect(world.calls.filter((call) => call.path === "/orders/11111111-1111-4111-8111-111111111111")).toHaveLength(2);
  });

  it("toasts the offline sentence when the app is offline", async () => {
    world.cancelError = new ApiError(0, "offline", "offline");
    await renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00001");
    await fireEvent.press(screen.getByRole("button", { name: "Cancel order" }));
    await act(async () => {
      await fireEvent.press(within(sheet()).getByRole("button", { name: "Cancel order" }));
    });
    await waitFor(() => expect(screen.getByText("You are offline. Connect to the internet and try again.")).toBeTruthy());
  });
});

describe("ConfirmSheet", () => {
  it("moves accessibility focus to the safe button when it opens", async () => {
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    jest.useFakeTimers();
    try {
      await render(
        <ConfirmSheet
          visible
          title="Cancel order X?"
          body="Body"
          safeLabel="Keep order"
          destructiveLabel="Cancel order"
          pending={false}
          onSafe={() => undefined}
          onDestructive={() => undefined}
        />,
      );
      await act(async () => {
        jest.advanceTimersByTime(500);
      });
      expect(focus).toHaveBeenCalledTimes(1);
      // Focus goes to the first button of the sheet, "Keep order".
      expect(focus.mock.calls[0][1]).toBe("focus");
      expect((focus.mock.calls[0][0] as unknown as { props: { accessibilityLabel: string } }).props.accessibilityLabel).toBe("Keep order");
    } finally {
      jest.useRealTimers();
      focus.mockRestore();
    }
  });

  it("renders nothing while hidden", async () => {
    await render(
      <ConfirmSheet
        visible={false}
        title="Cancel order X?"
        body="Body"
        safeLabel="Keep order"
        destructiveLabel="Cancel order"
        pending={false}
        onSafe={() => undefined}
        onDestructive={() => undefined}
      />,
    );
    expect(screen.queryByTestId("confirm-sheet")).toBeNull();
  });
});

describe("Reorder items (ORD-04)", () => {
  it("copies the order into the cart, toasts, opens Cart and leaves a dismissible notice", async () => {
    mockParams = { id: "11111111-1111-4111-8111-111111111111" };
    world.reorder = {
      added: 2,
      skipped: [{ product_id: "mango-id", name: "Mango Juice", reason: "unavailable" }],
      cart: MANGO_CART,
    };
    const queryClient = newClient();
    const detail = await renderWithApp(<OrderDetailScreen />, queryClient);
    await screen.findByText("ORD/26-27/00001");

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Reorder items" }));
    });
    await waitFor(() => expect(mockRouter.dismissTo).toHaveBeenCalledWith("/cart"));
    expect(postCalls()).toEqual([{ method: "POST", path: "/cart/reorder/11111111-1111-4111-8111-111111111111" }]);
    expect(screen.getByText("Added 2 items to your cart. 1 could not be added.")).toBeTruthy();
    // Only the order id travels: the cart cache is the server's answer.
    expect(queryClient.getQueryData(cartKey)).toEqual(MANGO_CART);
    expect(queryClient.getQueryData(reorderNoticeKey)).toEqual([
      { product_id: "mango-id", name: "Mango Juice", reason: "unavailable" },
    ]);
    await detail.unmount();

    // The Cart tab shows what was skipped.
    mockParams = {};
    await renderWithApp(<CartScreen />, queryClient);
    expect(await screen.findByText("Not added: Mango Juice (no longer sold).")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Hide notice" }));
    await waitFor(() => expect(screen.queryByText("Not added: Mango Juice (no longer sold).")).toBeNull());
    expect(queryClient.getQueryData(reorderNoticeKey)).toEqual([]);
  });

  it("says plainly when everything was added, with no notice", async () => {
    mockParams = { id: "22222222-2222-4222-8222-222222222222" };
    world.reorder = { added: 1, skipped: [], cart: MANGO_CART };
    const queryClient = newClient();
    await renderWithApp(<OrderDetailScreen />, queryClient);
    await screen.findByText("ORD/26-27/00002");
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Reorder items" }));
    });
    await waitFor(() => expect(screen.getByText("Added 1 item to your cart.")).toBeTruthy());
    expect(queryClient.getQueryData(reorderNoticeKey)).toEqual([]);
  });

  it("lists every skipped item with its reason in the Cart notice", async () => {
    const queryClient = newClient();
    queryClient.setQueryData(reorderNoticeKey, [
      { product_id: "a", name: "Mango Juice", reason: "out_of_stock" },
      { product_id: "b", name: "Basmati Rice", reason: "quantity_rules_changed" },
      { product_id: "c", name: "Premium Tea", reason: "reduced" },
    ]);
    await renderWithApp(<CartScreen />, queryClient);
    expect(
      await screen.findByText(
        "Not added: Mango Juice (out of stock), Basmati Rice (quantity rules changed). Added in a smaller quantity (not enough stock): Premium Tea.",
      ),
    ).toBeTruthy();
  });

  it("says a reduced line was added in a smaller quantity, with no stock number", async () => {
    mockParams = { id: "22222222-2222-4222-8222-222222222222" };
    world.reorder = {
      added: 1,
      skipped: [{ product_id: "tea-id", name: "Premium Tea", reason: "reduced" }],
      cart: MANGO_CART,
    };
    await renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00002");
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Reorder items" }));
    });
    await waitFor(() => expect(screen.getByText("Added 1 item to your cart. 1 added in a smaller quantity.")).toBeTruthy());
    expect(reorderNoticeText([{ product_id: "tea-id", name: "Premium Tea", reason: "reduced" }])).toBe(
      "Added in a smaller quantity (not enough stock): Premium Tea.",
    );
  });

  it("refreshes the cart after a reorder", async () => {
    mockParams = { id: "22222222-2222-4222-8222-222222222222" };
    const queryClient = newClient();
    const spy = jest.spyOn(queryClient, "invalidateQueries");
    await renderWithApp(<OrderDetailScreen />, queryClient);
    await screen.findByText("ORD/26-27/00002");
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Reorder items" }));
    });
    await waitFor(() => expect(mockRouter.dismissTo).toHaveBeenCalledWith("/cart"));
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: cartKey }));
  });

  it("toasts the error and stays on the order when the reorder fails", async () => {
    mockParams = { id: "11111111-1111-4111-8111-111111111111" };
    const failing = mockApiJson.getMockImplementation();
    mockApiJson.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/cart/reorder/")) throw new ApiError(500, "http_500", "boom");
      return failing?.(path, init);
    });
    try {
      await renderWithApp(<OrderDetailScreen />);
      await screen.findByText("ORD/26-27/00001");
      await act(async () => {
        await fireEvent.press(screen.getByRole("button", { name: "Reorder items" }));
      });
      await waitFor(() =>
        expect(screen.getByText("Something went wrong on our side. Nothing was changed. Try again in a moment.")).toBeTruthy(),
      );
      expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    } finally {
      mockApiJson.mockImplementation(failing);
    }
  });
});

describe("Reorder from My orders", () => {
  it("puts a Reorder button on every row that adds the order to the cart and opens the Cart", async () => {
    await renderWithApp(<OrdersScreen />);
    const cards = await screen.findAllByTestId("order-card");
    expect(cards).toHaveLength(2);
    const newest = screen.getByRole("button", { name: "Reorder items from ORD/26-27/00002" });
    expect(within(newest).getByText("Reorder")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reorder items from ORD/26-27/00001" })).toBeTruthy();

    await act(async () => {
      await fireEvent.press(newest);
    });
    await waitFor(() => expect(mockRouter.navigate).toHaveBeenCalledWith("/cart"));
    expect(postCalls()).toEqual([{ method: "POST", path: "/cart/reorder/22222222-2222-4222-8222-222222222222" }]);
    expect(screen.getByText("Added 1 item to your cart.")).toBeTruthy();
    expect(mockRouter.push).not.toHaveBeenCalled(); // the card itself did not open
  });

  it("shows Adding to cart on the pressed row, blocks the other row and sends one request", async () => {
    const hold = gate();
    const original = mockApiJson.getMockImplementation();
    mockApiJson.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/cart/reorder/")) await hold.promise;
      return original?.(path, init);
    });
    try {
      await renderWithApp(<OrdersScreen />);
      await screen.findAllByTestId("order-card");
      await act(async () => {
        await fireEvent.press(screen.getByRole("button", { name: "Reorder items from ORD/26-27/00002" }));
      });
      await waitFor(() => expect(screen.getByRole("button", { name: "Adding to cart" })).toBeTruthy());
      expect(screen.getByRole("button", { name: "Reorder items from ORD/26-27/00001" }).props.accessibilityState.disabled).toBe(true);
      await fireEvent.press(screen.getByRole("button", { name: "Reorder items from ORD/26-27/00001" }));
      await act(async () => {
        hold.open();
      });
      await waitFor(() => expect(mockRouter.navigate).toHaveBeenCalledWith("/cart"));
      expect(postCalls()).toHaveLength(1);
    } finally {
      mockApiJson.mockImplementation(original);
    }
  });

  it("toasts the error and stays on My orders when the reorder fails", async () => {
    const original = mockApiJson.getMockImplementation();
    mockApiJson.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/cart/reorder/")) throw new ApiError(500, "http_500", "boom");
      return original?.(path, init);
    });
    try {
      await renderWithApp(<OrdersScreen />);
      await screen.findAllByTestId("order-card");
      await act(async () => {
        await fireEvent.press(screen.getByRole("button", { name: "Reorder items from ORD/26-27/00002" }));
      });
      await waitFor(() =>
        expect(screen.getByText("Something went wrong on our side. Nothing was changed. Try again in a moment.")).toBeTruthy(),
      );
      expect(mockRouter.navigate).not.toHaveBeenCalled();
    } finally {
      mockApiJson.mockImplementation(original);
    }
  });
});

describe("Order detail states", () => {
  it("shows the same not-found state for an unknown or another member's order (404)", async () => {
    mockParams = { id: "99999999-9999-4999-8999-999999999999" };
    await renderWithApp(<OrderDetailScreen />);
    expect(await screen.findByText("We could not find that order")).toBeTruthy();
    expect(screen.getByText("It may have been removed.")).toBeTruthy();
    expect(screen.queryByText("12 Market Road, Chennai 600001")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "View my orders" }));
    expect(mockRouter.dismissTo).toHaveBeenCalledWith("/orders");
    // A 404 is the answer: the order was asked for once, not retried.
    expect(world.calls.filter((call) => call.path === "/orders/99999999-9999-4999-8999-999999999999")).toHaveLength(1);
  });

  it.each(["not-a-uuid", "o1", "../account", "11111111-1111-4111-8111-11111111111"])(
    "shows not-found for the non-UUID id %s without asking the server (IN-07)",
    async (id) => {
      mockParams = { id };
      await renderWithApp(<OrderDetailScreen />);
      expect(await screen.findByText("We could not find that order")).toBeTruthy();
      expect(screen.queryByText("Try again")).toBeNull();
      expect(world.calls.filter((call) => call.path.startsWith("/orders/"))).toHaveLength(0);
    },
  );

  it("shows a load error with retry for other failures", async () => {
    mockParams = { id: "11111111-1111-4111-8111-111111111111" };
    world.orders = [];
    const failing = mockApiJson.getMockImplementation();
    mockApiJson.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/orders/11111111-1111-4111-8111-111111111111") throw new ApiError(0, "network_error", "down");
      return failing?.(path, init);
    });
    try {
      await renderWithApp(<OrderDetailScreen />);
      // The query retries once (about a second) before it gives up.
      expect(await screen.findByText("We could not load this order", {}, { timeout: 4000 })).toBeTruthy();
    } finally {
      mockApiJson.mockImplementation(failing);
    }
  });

  it("shows one red row for a cancelled order, no timeline and no Cancel button", async () => {
    mockParams = { id: "11111111-1111-4111-8111-111111111111" };
    Object.assign(world.orders[1], {
      status: "cancelled",
      cancelled_at: "2026-12-09T11:00:00+00:00",
      can_cancel: false,
    });
    await renderWithApp(<OrderDetailScreen />);
    expect(await screen.findByText("Cancelled · 9 Dec 2026, 4:30 pm")).toBeTruthy();
    expect(screen.queryByTestId("order-timeline")).toBeNull();
    expect(screen.queryByTestId("timeline-placed")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reorder items" })).toBeTruthy();
  });

  it("shows the full timeline and only Reorder items for a delivered order", async () => {
    mockParams = { id: "22222222-2222-4222-8222-222222222222" };
    Object.assign(world.orders[0], {
      status: "delivered",
      packed_at: "2026-12-09T12:00:00+00:00",
      dispatched_at: "2026-12-10T04:00:00+00:00",
      delivered_at: "2026-12-10T10:00:00+00:00",
    });
    await renderWithApp(<OrderDetailScreen />);
    expect(await screen.findByText("10 Dec 2026, 3:30 pm")).toBeTruthy();
    expect(screen.getAllByTestId("timeline-dot-done")).toHaveLength(5);
    expect(screen.queryByTestId("timeline-dot-future")).toBeNull();
    expect(screen.getAllByRole("button").map((button) => button.props.accessibilityLabel)).toEqual([
      "Back to My orders",
      "Reorder items",
    ]);
  });

  it("wraps a long address and notes without truncating them", async () => {
    mockParams = { id: "11111111-1111-4111-8111-111111111111" };
    const address = "Flat 4B, Sri Lakshmi Apartments, 27th Cross Street, Gandhi Nagar, Adyar, Chennai, Tamil Nadu 600020";
    Object.assign(world.orders[1], { delivery_address: address, notes: "Call the watchman first. ".repeat(10).trim() });
    await renderWithApp(<OrderDetailScreen />);
    const text = await screen.findByText(address);
    expect(text.props.numberOfLines).toBeUndefined();
    expect(screen.getByText(/Call the watchman first\./).props.numberOfLines).toBeUndefined();
  });

  it("omits the Notes row when the order has no notes", async () => {
    mockParams = { id: "11111111-1111-4111-8111-111111111111" };
    world.orders[1].notes = null;
    await renderWithApp(<OrderDetailScreen />);
    await screen.findByText("ORD/26-27/00001");
    expect(screen.queryByText("Notes")).toBeNull();
    expect(screen.getByText("Deliver to")).toBeTruthy();
  });
});

describe("Orders list states", () => {
  it("shows the empty state with Browse products", async () => {
    world.orders = [];
    await renderWithApp(<OrdersScreen />);
    expect(await screen.findByText("No orders yet")).toBeTruthy();
    expect(screen.getByText("Your orders will appear here after you place one.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Browse products" }));
    expect(mockRouter.push).toHaveBeenCalledWith("/products");
  });

  it("shows 5 skeleton cards while loading", async () => {
    const hold = gate();
    world.listGate = hold.promise;
    await renderWithApp(<OrdersScreen />);
    expect(screen.getAllByTestId("skeleton-row")).toHaveLength(5);
    await act(async () => {
      hold.open();
    });
    await screen.findAllByTestId("order-card");
  });

  it("shows the error state and loads again on retry", async () => {
    world.listError = new ApiError(0, "network_error", "down");
    await renderWithApp(<OrdersScreen />);
    expect(await screen.findByText("We could not load your orders")).toBeTruthy();
    world.listError = null;
    await fireEvent.press(screen.getByRole("button", { name: "Try loading again" }));
    expect(await screen.findAllByTestId("order-card")).toHaveLength(2);
  });

  it("keeps the rows at 60% while a refresh is on its way", async () => {
    await renderWithApp(<OrdersScreen />);
    await screen.findAllByTestId("order-card");
    expect(screen.getByTestId("order-list").props.style.opacity).toBe(1);
    const hold = gate();
    world.listGate = hold.promise;
    await act(async () => {
      await fireEvent(screen.getByTestId("order-list-items"), "refresh");
    });
    await waitFor(() => expect(screen.getByTestId("order-list").props.style.opacity).toBe(0.6));
    expect(screen.getAllByTestId("order-card")).toHaveLength(2);
    await act(async () => {
      hold.open();
    });
    await waitFor(() => expect(screen.getByTestId("order-list").props.style.opacity).toBe(1));
  });

  it("pages 20 at a time, and offers a retry row when the next page fails", async () => {
    world.listTotal = 40;
    world.page2Error = new ApiError(0, "network_error", "down");
    await renderWithApp(<OrdersScreen />);
    await screen.findAllByTestId("order-card");
    expect(world.calls.map((call) => call.path)).toEqual(["/orders?page=1&page_size=20"]);

    await act(async () => {
      await fireEvent(screen.getByTestId("order-list-items"), "endReached");
    });
    expect(await screen.findByText("We could not load more orders.")).toBeTruthy();
    expect(screen.getAllByTestId("order-card")).toHaveLength(2);

    world.page2Error = null;
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Load more orders" }));
    });
    await waitFor(() => expect(screen.queryByText("We could not load more orders.")).toBeNull());
    expect(world.calls.map((call) => call.path)).toContain("/orders?page=2&page_size=20");
  });

  it("does not ask for a second page when everything is already loaded", async () => {
    await renderWithApp(<OrdersScreen />);
    await screen.findAllByTestId("order-card");
    await act(async () => {
      await fireEvent(screen.getByTestId("order-list-items"), "endReached");
    });
    expect(world.calls).toHaveLength(1);
  });
});

// ---- Plan 04-19 Task 2: every payment state of UI-SPEC A5 -------------------------------------------

const INVOICE = { number: "INV/26-27/0001", date: "2026-12-09", total: "4914.00", printable: true };
const OLDER_ID = "11111111-1111-4111-8111-111111111111";

/** Opens the detail of OLDER (a Placed online order) with `patch` applied. */
async function openDetail(patch: Partial<OrderOut>) {
  world.orders = [{ ...OLDER, ...patch }];
  mockParams = { id: OLDER_ID };
  await renderWithApp(<OrderDetailScreen />);
  await screen.findByText("ORD/26-27/00001");
}

const buttonNames = () => screen.getAllByRole("button").map((button) => button.props.accessibilityLabel);

describe("Order detail payment states (UI-SPEC A5)", () => {
  it("online, pending, before the deadline: warning, Pay now first, Reorder second, Cancel unchanged", async () => {
    await openDetail({ payment_due_at: "2099-01-10T11:10:00+00:00" });
    expect(screen.getByText("Pay before 10 Jan, 4:40 pm. After that the order is cancelled.")).toBeTruthy();
    expect(buttonNames()).toEqual(["Back to My orders", "Pay ₹4,914.00 now", "Reorder items", "Cancel order"]);
    await fireEvent.press(screen.getByRole("button", { name: "Pay ₹4,914.00 now" }));
    expect(mockRouter.push).toHaveBeenCalledWith(`/payment/${OLDER_ID}`);
  });

  it("online, payment failed, still payable: the same warning and Pay now", async () => {
    await openDetail({ payment_state: "failed", payment_status: "failed", payment_due_at: "2099-01-10T11:10:00+00:00" });
    expect(screen.getByText("Payment failed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay ₹4,914.00 now" })).toBeTruthy();
  });

  it("online, pending, past the deadline: no Pay now and a time-ran-out warning", async () => {
    await openDetail({ can_pay: false });
    expect(screen.queryByRole("button", { name: /^Pay / })).toBeNull();
    expect(screen.queryByText(/^Pay before/)).toBeNull();
    expect(
      screen.getByText("The payment time ran out. This order is being cancelled and the items go back on the shelf."),
    ).toBeTruthy();
  });

  it("online, confirmed while still unpaid: no Pay now and a message that online payment is closed", async () => {
    await openDetail({
      can_pay: false,
      status: "confirmed",
      confirmed_at: "2026-12-09T11:00:00+00:00",
      can_cancel: false,
    });
    expect(screen.queryByRole("button", { name: /^Pay / })).toBeNull();
    expect(
      screen.getByText(
        "Online payment is closed because the shop has confirmed this order. Pay the shop directly; the shop will mark it paid.",
      ),
    ).toBeTruthy();
  });

  it("online, paid: no callout, Reorder items and Download invoice, with the paid time", async () => {
    await openDetail({
      payment_state: "paid",
      payment_status: "paid",
      can_pay: false,
      paid_at: "2026-12-08T04:10:00+00:00",
      invoice: INVOICE,
    });
    expect(screen.queryByTestId("callout")).toBeNull();
    expect(screen.getByText("8 Dec 2026, 9:40 am")).toBeTruthy();
    expect(buttonNames()).toEqual(["Back to My orders", "Reorder items", "Download invoice", "Cancel order"]);
  });

  it("credit, unpaid, not confirmed yet: info callout and the invoice sentence instead of the button", async () => {
    await openDetail({
      payment_method: "credit",
      payment_state: "credit_unpaid",
      payment_status: "pending",
      can_pay: false,
      payment_due_at: null,
    });
    expect(screen.getByText("You will pay the shop later, as agreed. The shop will tell you how.")).toBeTruthy();
    expect(screen.getByText("Your invoice will be ready when the shop confirms this order.")).toBeTruthy();
    expect(screen.getByText("On credit")).toBeTruthy();
    expect(screen.getByText("Credit · unpaid")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download invoice" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pay / })).toBeNull();
  });

  it("credit, unpaid, confirmed with an invoice: the Download invoice button replaces the sentence", async () => {
    await openDetail({
      payment_method: "credit",
      payment_state: "credit_unpaid",
      payment_status: "pending",
      can_pay: false,
      payment_due_at: null,
      status: "confirmed",
      confirmed_at: "2026-12-09T11:00:00+00:00",
      can_cancel: false,
      invoice: INVOICE,
    });
    expect(screen.getByText("You will pay the shop later, as agreed. The shop will tell you how.")).toBeTruthy();
    expect(screen.queryByText("Your invoice will be ready when the shop confirms this order.")).toBeNull();
    expect(screen.getByRole("button", { name: "Download invoice" })).toBeTruthy();
    expect(screen.getByText("INV/26-27/0001")).toBeTruthy();
  });

  it("credit, the shop marked it paid: as an online paid order, no callout", async () => {
    await openDetail({
      payment_method: "credit",
      payment_state: "paid",
      payment_status: "paid",
      can_pay: false,
      payment_due_at: null,
      paid_at: "2026-12-10T05:00:00+00:00",
      status: "confirmed",
      can_cancel: false,
      invoice: INVOICE,
    });
    expect(screen.getByText("On credit")).toBeTruthy();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.queryByTestId("callout")).toBeNull();
    expect(screen.getByRole("button", { name: "Download invoice" })).toBeTruthy();
  });

  it("cancelled because it was not paid in time: info callout, Reorder items, no payment status and no invoice", async () => {
    await openDetail({
      status: "cancelled",
      cancelled_at: "2026-12-08T05:00:00+00:00",
      cancel_reason: "expired",
      payment_state: "none",
      can_pay: false,
      can_cancel: false,
    });
    expect(screen.getByText("This order was cancelled because it was not paid in time.")).toBeTruthy();
    expect(screen.queryByTestId("payment-chip")).toBeNull();
    expect(buttonNames()).toEqual(["Back to My orders", "Reorder items"]);
  });

  it("cancelled after paying: warning, Reorder items and the invoice when there is one", async () => {
    await openDetail({
      status: "cancelled",
      cancelled_at: "2026-12-09T05:00:00+00:00",
      cancel_reason: "admin",
      payment_state: "paid",
      payment_status: "paid",
      needs_review: true,
      can_pay: false,
      can_cancel: false,
      paid_at: "2026-12-08T04:10:00+00:00",
      invoice: INVOICE,
    });
    expect(
      screen.getByText(
        "This order was cancelled after you paid. The shop will return your money. If you do not hear from the shop, please call.",
      ),
    ).toBeTruthy();
    expect(buttonNames()).toEqual(["Back to My orders", "Reorder items", "Download invoice"]);
  });

  it("refunded: info callout with the date, the Refunded on row and the invoice button", async () => {
    await openDetail({
      status: "cancelled",
      cancelled_at: "2026-12-09T05:00:00+00:00",
      cancel_reason: "admin",
      payment_state: "refunded",
      payment_status: "refunded",
      can_pay: false,
      can_cancel: false,
      paid_at: "2026-12-08T04:10:00+00:00",
      refunded_at: "2026-12-12T05:00:00+00:00",
      invoice: INVOICE,
    });
    expect(
      screen.getByText("Your payment was refunded on 12 Dec 2026. Banks usually show it in 5 to 7 working days."),
    ).toBeTruthy();
    expect(screen.getByText("12 Dec 2026, 10:30 am")).toBeTruthy();
    expect(screen.getByText("Refunded")).toBeTruthy();
    expect(buttonNames()).toEqual(["Back to My orders", "Reorder items", "Download invoice"]);
  });
});

describe("Invoice download errors (D-14, UI-43)", () => {
  const PAID_FIELDS = { payment_state: "paid", payment_status: "paid", can_pay: false, invoice: INVOICE } as const;
  const press = async () => {
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Download invoice" }));
    });
  };

  afterEach(() => resetOnlineForTests());

  it.each([
    [new ApiError(409, "business_details_missing", "Open Settings and add the shop's GST number"), "The invoice is not ready yet. Please call the shop."],
    [new ApiError(404, "not_found", "Not found"), "We could not find that invoice."],
    [new ApiError(500, "http_500", "boom"), "We could not download the invoice. Check your internet connection and try again."],
    [new ApiError(0, "network_error", "Cannot reach the server."), "We could not download the invoice. Check your internet connection and try again."],
  ])("maps %p to the member's sentence and leaves the button idle", async (error, sentence) => {
    mockApiFetch.mockRejectedValueOnce(error);
    await openDetail(PAID_FIELDS);
    await press();
    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(screen.queryByText(/Settings/)).toBeNull();
    expect(screen.getByRole("button", { name: "Download invoice" }).props.accessibilityState.disabled).toBe(false);
    expect(mockShare).not.toHaveBeenCalled();
  });

  it("shows Preparing invoice while the PDF is on its way, and ignores a second tap", async () => {
    const hold = gate();
    mockApiFetch.mockImplementationOnce(async () => {
      await hold.promise;
      return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(4) };
    });
    await openDetail(PAID_FIELDS);
    await press();
    const preparing = await screen.findByRole("button", { name: "Preparing invoice…" });
    expect(preparing.props.accessibilityState.disabled).toBe(true);
    await act(async () => {
      hold.open();
    });
    await waitFor(() => expect(mockShare).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Download invoice" })).toBeTruthy();
  });

  it("waits for the asynchronous file write before it opens the share sheet", async () => {
    const hold = gate();
    mockWrite.mockReturnValueOnce(hold.promise);
    await openDetail(PAID_FIELDS);
    await press();
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1));
    await act(async () => {}); // let anything that is not waiting for the write run first
    expect(mockShare).not.toHaveBeenCalled();
    await act(async () => {
      hold.open();
    });
    await waitFor(() => expect(mockShare).toHaveBeenCalledTimes(1));
    expect(mockShare).toHaveBeenCalledWith("file:///cache/Invoice-INV-26-27-0001.pdf", {
      mimeType: "application/pdf",
      UTI: "com.adobe.pdf",
      dialogTitle: "INV/26-27/0001",
    });
  });

  it("offline: the standard offline toast and no request", async () => {
    await openDetail(PAID_FIELDS);
    markOffline();
    await press();
    expect(await screen.findByText("You are offline. Connect to the internet and try again.")).toBeTruthy();
    expect(world.calls.filter((call) => call.path.endsWith("/invoice"))).toHaveLength(0);
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("says the invoice could not be opened when this phone cannot share files", async () => {
    mockShareAvailable.mockResolvedValue(false);
    await openDetail(PAID_FIELDS);
    await press();
    expect(
      await screen.findByText("We could not download the invoice. Check your internet connection and try again."),
    ).toBeTruthy();
    expect(mockShare).not.toHaveBeenCalled();
  });
});

describe("Cancel order sheet for a paid order", () => {
  const PAID_LINE = "You have already paid for this order. The shop will return your money. This can take a few days.";

  it("adds the refund line when the order is already paid", async () => {
    await openDetail({ payment_state: "paid", payment_status: "paid", can_pay: false, paid_at: "2026-12-08T04:10:00+00:00" });
    await fireEvent.press(screen.getByRole("button", { name: "Cancel order" }));
    expect(within(sheet()).getByText(/The items go back on the shop's shelf\./)).toBeTruthy();
    expect(within(sheet()).getByText(new RegExp(PAID_LINE.replace(/\./g, "\\.")))).toBeTruthy();
  });

  it("does not add it for an unpaid order", async () => {
    await openDetail({});
    await fireEvent.press(screen.getByRole("button", { name: "Cancel order" }));
    expect(within(sheet()).queryByText(/You have already paid/)).toBeNull();
    expect(screen.getByText("The items go back on the shop's shelf. You can place a new order any time.")).toBeTruthy();
  });
});

describe("Orders list payment chips (D-06)", () => {
  it("shows no payment chip on a cancelled order that was never paid, and Credit · unpaid on a credit order", async () => {
    world.orders = [
      { ...NEWER, id: "44444444-4444-4444-8444-444444444444", order_no: "ORD/26-27/00004", payment_method: "credit", payment_state: "credit_unpaid", payment_status: "pending" },
      { ...OLDER, status: "cancelled", cancel_reason: "expired", payment_state: "none", can_pay: false, can_cancel: false },
    ];
    await renderWithApp(<OrdersScreen />);
    const cards = await screen.findAllByTestId("order-card");
    expect(within(cards[0]).getByText("Credit · unpaid")).toBeTruthy();
    expect(within(cards[1]).getByText("Cancelled")).toBeTruthy();
    expect(within(cards[1]).queryByTestId("payment-chip")).toBeNull();
  });
});
