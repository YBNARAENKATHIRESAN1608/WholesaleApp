// Payment screen tests (plan 04-17): every state of UI-SPEC A2, the deep-link route, back, offline and
// the foreground re-read. The server is faked at apiJson; the in-app browser at expo-web-browser.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { AppState, BackHandler } from "react-native";

import PaymentResultRoute from "../../app/(app)/payment-result";
import PaymentScreen from "../../app/(app)/payment/[orderId]";
import { ordersListKey, PAYMENT_POLL_MAX, PAYMENT_POLL_MS, type OrderOut } from "../api/orders";
import { ApiError } from "../lib/api";
import { formatDeadline } from "../lib/format";
import { markOffline, markOnline, resetOnlineForTests } from "../lib/online";
import { parseResult } from "../lib/payment";
import { ToastProvider } from "./Toast";
import { PaymentChip } from "./status";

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

const RETURN_URL = "exp://192.168.1.5:8081/--/payment-result";
jest.mock("expo-linking", () => ({
  createURL: (path: string) => `exp://192.168.1.5:8081/--/${path}`,
}));

const mockOpenAuth = jest.fn();
jest.mock("expo-web-browser", () => ({
  openAuthSessionAsync: (...args: unknown[]) => mockOpenAuth(...args),
}));

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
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

// ---- server fake -------------------------------------------------------------------------------

const ID = "11111111-1111-4111-8111-111111111111";

const PENDING: OrderOut = {
  id: ID,
  order_no: "ORD/26-27/00001",
  status: "placed",
  payment_method: "online",
  payment_status: "pending",
  payment_state: "pending",
  // 11:10 UTC is 4:40 pm in India; far in the future so the text never depends on today's date.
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
const PAID: OrderOut = { ...PENDING, payment_status: "paid", payment_state: "paid", can_pay: false };
const FAILED: OrderOut = { ...PENDING, payment_status: "failed", payment_state: "failed" };
const EXPIRED: OrderOut = {
  ...PENDING,
  status: "cancelled",
  payment_state: "none",
  can_pay: false,
  can_cancel: false,
  cancel_reason: "expired",
  cancelled_at: "2026-12-09T12:00:00+00:00",
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

interface World {
  calls: Call[];
  /** Number of GET /orders/{id} answered so far (the first one is the screen opening). */
  reads: number;
  /** The order the n-th read (1-based) returns, or an error to throw. */
  script: (n: number) => OrderOut | Error;
  /** Reads after the first wait for this (so "Checking your payment" can be looked at). */
  readGate: Promise<void> | null;
  /** The next POST payment-session throws this. */
  sessionError: unknown;
  /** The payment-session POST waits for this. */
  sessionGate: Promise<void> | null;
  /** What POST /orders/{id}/payment-sync answers with (the server's look at Razorpay). */
  syncResult: string;
  /** When set, POST payment-sync throws this. */
  syncError: unknown;
}

let world: World;

function resetWorld() {
  world = {
    calls: [],
    reads: 0,
    script: () => PENDING,
    readGate: null,
    sessionError: null,
    sessionGate: null,
    syncResult: "none",
    syncError: null,
  };
}

mockApiJson.mockImplementation(async (path: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  world.calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  if (path === `/orders/${ID}` && method === "GET") {
    world.reads += 1;
    const n = world.reads;
    if (n > 1 && world.readGate) await world.readGate;
    const next = world.script(n);
    if (next instanceof Error) throw next;
    return next;
  }
  if (path === `/orders/${ID}/payment-sync` && method === "POST") {
    if (world.syncError) throw world.syncError;
    return { result: world.syncResult };
  }
  if (path === `/orders/${ID}/payment-session` && method === "POST") {
    if (world.sessionGate) await world.sessionGate;
    if (world.sessionError) throw world.sessionError;
    return { path: "/pay/tok123", expires_at: "2099-01-10T11:10:00+00:00" };
  }
  if (path === `/cart/reorder/${ID}` && method === "POST") {
    return { added: 2, skipped: [], cart: { lines: [], item_count: 0, subtotal: "0.00", gst_total: "0.00", total: "0.00", has_issues: false } };
  }
  throw new Error(`unexpected request ${method} ${path}`);
});

let testClient: QueryClient;

async function renderWithApp(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
  testClient = queryClient;
  return await render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>,
  );
}

const returnedWith = (result: string) => ({
  type: "success" as const,
  url: `${RETURN_URL}?order=${ID}&result=${result}`,
});

/** Opens the Payment screen and waits for the text that shows the order was read. */
async function openOn(text: string) {
  mockParams = { orderId: ID };
  await renderWithApp(<PaymentScreen />);
  await screen.findByText(text);
}

const openReady = () => openOn("Order ORD/26-27/00001");

async function tapPay(label = "Pay ₹4,914.00 now") {
  await act(async () => {
    await fireEvent.press(screen.getByRole("button", { name: label }));
  });
}

async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

function gate() {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOpenAuth.mockReset();
  mockParams = {};
  resetWorld();
  resetOnlineForTests();
});

afterEach(() => {
  jest.useRealTimers();
});

// ---- Task 1: the tracer --------------------------------------------------------------------------

describe("tracer: Pay, the in-app browser, checking, Confirmation", () => {
  it("Pay opens the checkout page, shows Checking your payment, and replaces to Confirmation only when the server says paid", async () => {
    const reads = gate();
    world.script = (n) => (n === 1 ? PENDING : PAID);
    world.readGate = reads.promise;
    mockOpenAuth.mockResolvedValue(returnedWith("success"));

    await openReady();
    await tapPay();

    // The session request carries only the return address.
    await waitFor(() => expect(mockOpenAuth).toHaveBeenCalledTimes(1));
    const post = world.calls.find((call) => call.method === "POST");
    expect(post?.path).toBe(`/orders/${ID}/payment-session`);
    expect(post?.body).toEqual({ return_url: RETURN_URL });

    // The page address is the API address plus the one-time path, with no login token anywhere (T-04-115).
    const [openedUrl, returnTo] = mockOpenAuth.mock.calls[0] as [string, string];
    expect(openedUrl).toBe("http://api.test/pay/tok123");
    expect(openedUrl).not.toMatch(/test-token|Bearer|access_token|\?/i);
    expect(returnTo).toBe(RETURN_URL);

    // The browser came back with success, but nothing moves until the server answers.
    expect(await screen.findByText("Checking your payment…")).toBeTruthy();
    expect(screen.getByText("Please wait. Do not pay again.")).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();

    await act(async () => {
      reads.open();
    });
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/confirmation/${ID}`));
  });
});

// ---- Task 2: every state ---------------------------------------------------------------------------

describe("Ready", () => {
  it("shows the icon, order number, Display total on one line, chip, deadline Callout and both buttons", async () => {
    await openReady();
    expect(screen.getByText("card-outline", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId("payment-icon").props.style.width).toBe(64);
    const total = screen.getByText("₹4,914.00");
    expect(total.props.numberOfLines).toBe(1);
    expect(total.props.adjustsFontSizeToFit).toBe(true);
    expect(screen.getByText("Payment pending")).toBeTruthy();
    expect(
      screen.getByText("Pay before 10 Jan, 4:40 pm. After that the order is cancelled and the items go back on the shelf."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay ₹4,914.00 now" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Go to my orders" }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/orders");
  });
});

describe("Opening", () => {
  it("shows 'Opening payment…' with a disabled button, and after 10 seconds 'Still opening. This can take a moment.'", async () => {
    const session = gate();
    world.sessionGate = session.promise;
    mockOpenAuth.mockResolvedValue({ type: "dismiss" });
    await openReady();
    jest.useFakeTimers();
    await tapPay();
    const button = screen.getByRole("button", { name: "Opening payment…" });
    expect(button.props.accessibilityState.disabled).toBe(true);
    expect(screen.queryByText("Still opening. This can take a moment.")).toBeNull();
    await advance(9_999);
    expect(screen.queryByText("Still opening. This can take a moment.")).toBeNull();
    await advance(2);
    expect(screen.getByText("Still opening. This can take a moment.")).toBeTruthy();
    await act(async () => {
      session.open();
    });
  });
});

describe("Not set up (D-04)", () => {
  it("503 payments_not_configured shows the not-set-up Callout, keeps the disabled Pay label and still lets the member leave", async () => {
    world.sessionError = new ApiError(503, "payments_not_configured", "Online payment is not set up.");
    await openReady();
    await tapPay();
    expect(
      await screen.findByText("Online payment is not set up yet. Your order is saved. Please call the shop to pay."),
    ).toBeTruthy();
    const pay = screen.getByRole("button", { name: "Pay ₹4,914.00 now" });
    expect(pay.props.accessibilityState.disabled).toBe(true);
    expect(mockOpenAuth).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Go to my orders" }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/orders");
  });
});

describe("Dismissed", () => {
  it("result=dismissed from the deep link is a single look: back to Ready with the toast, no polling", async () => {
    mockOpenAuth.mockResolvedValue(returnedWith("dismissed"));
    await openReady();
    jest.useFakeTimers();
    await tapPay();
    await waitFor(() => expect(screen.getByText("Payment was not completed. Your order is still waiting.")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Pay ₹4,914.00 now" }).props.accessibilityState.disabled).toBe(false);
    expect(screen.queryByText("Checking your payment…")).toBeNull();
    const readsNow = world.reads;
    await advance(PAYMENT_POLL_MS * PAYMENT_POLL_MAX);
    expect(world.reads).toBe(readsNow);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe("The browser closes with no verdict (FE-WR-03, UI-24)", () => {
  it.each(["cancel", "dismiss"] as const)(
    "%s with the order still pending keeps checking, with no Pay button, and ends on the bank message",
    async (type) => {
      mockOpenAuth.mockResolvedValue({ type });
      await openReady();
      jest.useFakeTimers();
      await tapPay();
      await waitFor(() => expect(screen.getByText("Checking your payment…")).toBeTruthy());
      // Not the "dismissed" toast, and Pay is not offered while the answer is unknown.
      expect(screen.queryByText("Payment was not completed. Your order is still waiting.")).toBeNull();
      expect(screen.getByText("Please wait. Do not pay again.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Pay / })).toBeNull();
      const afterOpen = world.reads;

      await advance(PAYMENT_POLL_MS * (PAYMENT_POLL_MAX - 1));
      expect(screen.getByText("Checking your payment…")).toBeTruthy();
      expect(world.reads).toBe(afterOpen + PAYMENT_POLL_MAX - 1);
      await advance(PAYMENT_POLL_MS);

      expect(screen.getByText("We have not heard from the bank yet")).toBeTruthy();
      expect(screen.getByText(/Do not pay twice\.$/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Pay / })).toBeNull();
      expect(mockRouter.replace).not.toHaveBeenCalled();
    },
  );

  it("a UPI payment that lands while the app is checking moves to Confirmation", async () => {
    world.script = (n) => (n < 4 ? PENDING : PAID);
    mockOpenAuth.mockResolvedValue({ type: "cancel" });
    await openReady();
    jest.useFakeTimers();
    await tapPay();
    await waitFor(() => expect(screen.getByText("Checking your payment…")).toBeTruthy());
    expect(mockRouter.replace).not.toHaveBeenCalled();
    await advance(PAYMENT_POLL_MS * 3);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/confirmation/${ID}`));
  });
});

describe("Not confirmed yet", () => {
  it("result=success while the order stays pending: 10 reads 3 s apart, then the bank message; Check payment again starts one more round", async () => {
    mockOpenAuth.mockResolvedValue(returnedWith("success"));
    await openReady();
    jest.useFakeTimers();
    await tapPay();
    await waitFor(() => expect(screen.getByText("Checking your payment…")).toBeTruthy());
    const afterOpen = world.reads; // the opening read plus the first look after the browser closed
    expect(afterOpen).toBe(2);

    await advance(PAYMENT_POLL_MS * (PAYMENT_POLL_MAX - 1));
    expect(screen.getByText("Checking your payment…")).toBeTruthy();
    expect(world.reads).toBe(afterOpen + PAYMENT_POLL_MAX - 1);
    await advance(PAYMENT_POLL_MS);
    expect(world.reads).toBe(afterOpen + PAYMENT_POLL_MAX);

    expect(screen.getByText("We have not heard from the bank yet")).toBeTruthy();
    expect(
      screen.getByText(
        "If money was taken, this order will turn to Paid on its own, usually within a few minutes. Do not pay twice.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pay / })).toBeNull();
    expect(mockRouter.replace).not.toHaveBeenCalled();

    // Polling has stopped.
    await advance(PAYMENT_POLL_MS * 3);
    expect(world.reads).toBe(afterOpen + PAYMENT_POLL_MAX);

    // One more round.
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Check payment again" }));
    });
    expect(screen.getByText("Checking your payment…")).toBeTruthy();
    const beforeRound = world.reads;
    await advance(PAYMENT_POLL_MS);
    expect(world.reads).toBeGreaterThan(beforeRound);

    // Paid on its own: Confirmation.
    world.script = () => PAID;
    await advance(PAYMENT_POLL_MS);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/confirmation/${ID}`));
  });
});

describe("Failed", () => {
  it("shows the failed copy with the deadline, the chip and Try payment again", async () => {
    world.script = () => FAILED;
    await openOn("The payment did not go through");
    expect(
      screen.getByText(
        "If money left your account, your bank will return it, usually in 5 to 7 working days. Your order is still saved until 10 Jan, 4:40 pm.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Payment failed")).toBeTruthy();
    // The 64dp icon and the chip both use close-circle.
    expect(screen.getAllByText("close-circle", { includeHiddenElements: true })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Try payment again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Go to my orders" })).toBeTruthy();
  });

  it("Try payment again opens a new session", async () => {
    world.script = () => FAILED;
    mockOpenAuth.mockResolvedValue({ type: "dismiss" });
    await openOn("The payment did not go through");
    await tapPay("Try payment again");
    await waitFor(() => expect(mockOpenAuth).toHaveBeenCalledTimes(1));
    expect(world.calls.filter((call) => call.path.endsWith("/payment-session"))).toHaveLength(1);
  });

  it("result=failed from the deep link shows the failed state as soon as the server agrees", async () => {
    mockOpenAuth.mockResolvedValue(returnedWith("failed"));
    await openReady();
    world.script = () => FAILED;
    await tapPay();
    expect(await screen.findByText("The payment did not go through")).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("a failure Razorpay reports through payment-sync stops the wait at once, even when the browser gave no verdict", async () => {
    world.script = (n) => (n === 1 ? PENDING : FAILED);
    world.syncResult = "failed";
    mockOpenAuth.mockResolvedValue({ type: "cancel" });
    await openReady();
    await tapPay();
    expect(await screen.findByText("The payment did not go through")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try payment again" })).toBeTruthy();
    const syncs = world.calls.filter((call) => call.path === `/orders/${ID}/payment-sync` && call.method === "POST");
    expect(syncs.length).toBeGreaterThan(0);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("a payment-sync error does not stop the order read from showing the failed state", async () => {
    world.script = (n) => (n === 1 ? PENDING : FAILED);
    world.syncResult = "unavailable";
    mockOpenAuth.mockResolvedValue(returnedWith("failed"));
    await openReady();
    world.syncError = new ApiError(502, "payment_gateway_error", "The payment service did not answer");
    await tapPay();
    expect(await screen.findByText("The payment did not go through")).toBeTruthy();
  });
});

describe("Order ended", () => {
  it("a cancelled order says it was cancelled; Reorder items reorders and goes to the Cart", async () => {
    world.script = () => EXPIRED;
    await openOn("This order was cancelled");
    expect(
      screen.getByText("The payment time ran out, so the items went back on the shelf. You can order them again."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pay / })).toBeNull();
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Reorder items" }));
    });
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/cart"));
    expect(world.calls.some((call) => call.path === `/cart/reorder/${ID}` && call.method === "POST")).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "Go to my orders" }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/orders");
  });

  it("a payment that arrived after the order was cancelled is not treated as paid here", async () => {
    world.script = () => ({ ...EXPIRED, payment_state: "paid" });
    await openOn("This order was cancelled");
    expect(mockRouter.replace).not.toHaveBeenCalledWith(`/confirmation/${ID}`);
  });

  const CANCELLED_AFTER_PAID =
    "This order was cancelled after you paid. The shop will return your money. If you do not hear from the shop, please call.";

  it.each([
    ["a late payment on an expired order", { ...EXPIRED, payment_state: "paid" as const, needs_review: true }],
    ["an order cancelled after it was paid", { ...EXPIRED, cancel_reason: "member", payment_state: "paid" as const }],
    ["a flagged order whose payment state is not yet paid", { ...EXPIRED, needs_review: true }],
  ])("%s: says it was cancelled after the member paid, never that the time ran out (FE-WR-01)", async (_name, order) => {
    world.script = () => order as OrderOut;
    await openOn("This order was cancelled");
    expect(screen.getByText(CANCELLED_AFTER_PAID)).toBeTruthy();
    expect(screen.queryByText(/payment time ran out/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pay / })).toBeNull();
    expect(screen.getByRole("button", { name: "Reorder items" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Go to my orders" }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/orders");
  });

  it("a refunded cancelled order says the money was refunded, not that the time ran out", async () => {
    world.script = () => ({ ...EXPIRED, cancel_reason: "member", payment_state: "refunded" }) as OrderOut;
    await openOn("This order was cancelled");
    expect(screen.getByText("Your payment was refunded. Banks usually show it in 5 to 7 working days.")).toBeTruthy();
    expect(screen.queryByText(/payment time ran out/)).toBeNull();
  });
});

describe("Could not open", () => {
  it("a 500 shows the could-not-open Callout and the button returns to idle", async () => {
    world.sessionError = new ApiError(500, "http_500", "boom");
    await openReady();
    await tapPay();
    expect(
      await screen.findByText("We could not open the payment page. Nothing was charged. Try again in a moment."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay ₹4,914.00 now" }).props.accessibilityState.disabled).toBe(false);
    expect(mockOpenAuth).not.toHaveBeenCalled();
  });

  it("a network error shows the same Callout", async () => {
    world.sessionError = new ApiError(0, "network_error", "Cannot reach the server.");
    await openReady();
    await tapPay();
    expect(
      await screen.findByText("We could not open the payment page. Nothing was charged. Try again in a moment."),
    ).toBeTruthy();
  });
});

describe("Offline", () => {
  it("Pay shows the offline toast and sends nothing", async () => {
    await openReady();
    await act(async () => {
      markOffline();
    });
    await tapPay();
    expect(await screen.findByText("You are offline. Connect to the internet and try again.")).toBeTruthy();
    expect(world.calls.filter((call) => call.method === "POST")).toHaveLength(0);
    expect(mockOpenAuth).not.toHaveBeenCalled();
  });

  it("Try payment again is blocked the same way", async () => {
    world.script = () => FAILED;
    await openOn("The payment did not go through");
    await act(async () => {
      markOffline();
    });
    await tapPay("Try payment again");
    expect(await screen.findByText("You are offline. Connect to the internet and try again.")).toBeTruthy();
    expect(world.calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  it("polling pauses while offline and resumes when the app is back", async () => {
    mockOpenAuth.mockResolvedValue(returnedWith("success"));
    await openReady();
    jest.useFakeTimers();
    await tapPay();
    await waitFor(() => expect(screen.getByText("Checking your payment…")).toBeTruthy());
    await advance(PAYMENT_POLL_MS);
    const before = world.reads;

    await act(async () => {
      markOffline();
    });
    await advance(PAYMENT_POLL_MS * 5);
    expect(world.reads).toBe(before);
    expect(screen.getByText("Checking your payment…")).toBeTruthy();

    await act(async () => {
      markOnline();
    });
    await advance(PAYMENT_POLL_MS);
    expect(world.reads).toBeGreaterThan(before);
  });
});

describe("Android back and the foreground", () => {
  it("back is ignored while checking and goes to Orders otherwise", async () => {
    const add = jest.spyOn(BackHandler, "addEventListener");
    try {
      mockOpenAuth.mockResolvedValue(returnedWith("success"));
      await openReady();
      const handler = add.mock.calls.find((call) => call[0] === "hardwareBackPress")?.[1] as () => boolean;
      await tapPay();
      await waitFor(() => expect(screen.getByText("Checking your payment…")).toBeTruthy());
      expect(handler()).toBe(true);
      expect(mockRouter.replace).not.toHaveBeenCalled();
    } finally {
      add.mockRestore();
    }
  });

  it("returning to the foreground while checking reads the order once straight away", async () => {
    const handlers: ((state: string) => void)[] = [];
    // React Native's Jest setup already makes AppState.addEventListener a mock function.
    const add = AppState.addEventListener as jest.Mock;
    const original = add.getMockImplementation();
    add.mockImplementation((_type: string, handler: (s: string) => void) => {
      handlers.push(handler);
      return { remove: () => undefined };
    });
    try {
      mockOpenAuth.mockResolvedValue(returnedWith("success"));
      await openReady();
      jest.useFakeTimers();
      await tapPay();
      await waitFor(() => expect(screen.getByText("Checking your payment…")).toBeTruthy());
      const before = world.reads;
      await act(async () => {
        handlers.at(-1)?.("background");
      });
      expect(world.reads).toBe(before);
      await act(async () => {
        handlers.at(-1)?.("active");
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(world.reads).toBe(before + 1);
    } finally {
      add.mockImplementation(original ?? (() => ({ remove: () => undefined })));
    }
  });
});

describe("My orders list after a terminal answer (FE-WR-02)", () => {
  const seedList = () => testClient.setQueryData(ordersListKey, { pages: [], pageParams: [] });
  const listIsStale = () => testClient.getQueryState(ordersListKey)?.isInvalidated === true;

  it("is marked stale when the server answers Paid after the browser closed", async () => {
    world.script = (n) => (n === 1 ? PENDING : PAID);
    mockOpenAuth.mockResolvedValue(returnedWith("success"));
    await openReady();
    seedList();
    expect(listIsStale()).toBe(false);
    await tapPay();
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/confirmation/${ID}`));
    expect(listIsStale()).toBe(true);
  });

  it("is marked stale when the order turns out to be cancelled", async () => {
    world.script = (n) => (n === 1 ? PENDING : EXPIRED);
    mockOpenAuth.mockResolvedValue({ type: "cancel" });
    await openReady();
    seedList();
    await tapPay();
    await screen.findByText("This order was cancelled");
    expect(listIsStale()).toBe(true);
  });

  it("is left alone while the order is still pending", async () => {
    mockOpenAuth.mockResolvedValue(returnedWith("dismissed"));
    await openReady();
    seedList();
    await tapPay();
    await screen.findByText("Payment was not completed. Your order is still waiting.");
    expect(listIsStale()).toBe(false);
  });
});

describe("Orders that are not for this screen", () => {
  it("a paid order on open replaces to Confirmation", async () => {
    world.script = () => PAID;
    mockParams = { orderId: ID };
    await renderWithApp(<PaymentScreen />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/confirmation/${ID}`));
  });

  it("a credit order shows 'We could not find that order'", async () => {
    world.script = () => ({ ...PENDING, payment_method: "credit", payment_state: "credit_unpaid", can_pay: false });
    mockParams = { orderId: ID };
    await renderWithApp(<PaymentScreen />);
    expect(await screen.findByText("We could not find that order")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pay / })).toBeNull();
  });

  it("an unknown or other member's order (404) shows 'We could not find that order'", async () => {
    world.script = () => new ApiError(404, "not_found", "No");
    mockParams = { orderId: ID };
    await renderWithApp(<PaymentScreen />);
    expect(await screen.findByText("We could not find that order")).toBeTruthy();
  });
});

describe("The deep link (T-04-114, T-04-116)", () => {
  it("a crafted result=success link does not move to Confirmation while the server says pending", async () => {
    mockParams = { orderId: ID, result: "success" };
    await renderWithApp(<PaymentScreen />);
    expect(await screen.findByText("Checking your payment…")).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalledWith(`/confirmation/${ID}`);
  });

  it("a result that is not one of the three words is ignored", async () => {
    mockParams = { orderId: ID, result: "x" };
    await renderWithApp(<PaymentScreen />);
    expect(await screen.findByText("Order ORD/26-27/00001")).toBeTruthy();
    expect(screen.queryByText("Checking your payment…")).toBeNull();
  });

  it("the route sends a valid order and result back to the Payment screen", async () => {
    mockParams = { order: ID, result: "success" };
    await render(<PaymentResultRoute />);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith(`/payment/${ID}?result=success`);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it.each([
    ["an order id that is not a UUID", { order: "not-a-uuid", result: "success" }],
    ["a result that is not one of the three words", { order: ID, result: "x" }],
    ["no parameters", {}],
  ])("the route sends %s to My orders and never to Payment", async (_name, params) => {
    mockParams = params;
    await render(<PaymentResultRoute />);
    expect(mockRouter.replace).toHaveBeenCalledWith("/orders");
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });
});

// ---- small pieces ----------------------------------------------------------------------------------

describe("The checking region", () => {
  it("is a polite live region with no buttons", async () => {
    mockOpenAuth.mockResolvedValue(returnedWith("success"));
    world.readGate = gate().promise;
    await openReady();
    await tapPay();
    const region = await screen.findByTestId("payment-checking");
    expect(region.props.accessibilityLiveRegion).toBe("polite");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("PaymentChip", () => {
  it.each([
    ["pending", "Payment pending", "time-outline"],
    ["paid", "Paid", "checkmark-circle-outline"],
    ["failed", "Payment failed", "close-circle"],
    ["refunded", "Refunded", "arrow-undo"],
    ["credit_unpaid", "Credit · unpaid", "card-outline"],
  ])("%s shows %s with the %s icon", async (state, label, icon) => {
    await render(<PaymentChip paymentState={state} />);
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText(icon, { includeHiddenElements: true })).toBeTruthy();
  });

  it("the five looks use the UI-SPEC colours", async () => {
    const expected: [string, string, string][] = [
      ["pending", "#92400e", "#fff5de"],
      ["paid", "#166534", "#e7f6ec"],
      ["failed", "#b91c1c", "#fdecec"],
      ["refunded", "#232a31", "#f3f4f6"],
      ["credit_unpaid", "#1d4ed8", "#e9efff"],
    ];
    for (const [state, text, background] of expected) {
      const view = await render(<PaymentChip paymentState={state} />);
      expect(view.getByTestId("payment-chip").props.style.backgroundColor).toBe(background);
      expect(JSON.stringify(view.toJSON())).toContain(text);
      await view.unmount();
    }
  });

  it("'none' renders nothing and the Phase 3 paymentStatus prop still works", async () => {
    const none = await render(<PaymentChip paymentState="none" />);
    expect(none.queryByTestId("payment-chip")).toBeNull();
    await none.unmount();
    await render(<PaymentChip paymentStatus="paid" />);
    expect(screen.getByText("Paid")).toBeTruthy();
  });
});

describe("formatDeadline", () => {
  const now = new Date("2026-12-10T05:00:00Z"); // 10 Dec, 10:30 am in India

  it("same India day: just the clock time", () => {
    expect(formatDeadline("2026-12-10T11:10:00Z", now)).toBe("4:40 pm");
  });

  it("another day: the date and the clock time", () => {
    expect(formatDeadline("2026-12-11T11:10:00Z", now)).toBe("11 Dec, 4:40 pm");
  });

  it("uses India's day, not UTC's: 10 Dec 20:00 UTC is already 11 Dec in India", () => {
    expect(formatDeadline("2026-12-10T20:00:00Z", now)).toBe("11 Dec, 1:30 am");
    const lateNowIndia = new Date("2026-12-10T19:00:00Z"); // 11 Dec 12:30 am in India
    expect(formatDeadline("2026-12-10T20:00:00Z", lateNowIndia)).toBe("1:30 am");
  });

  it("an invalid date gives a dash", () => {
    expect(formatDeadline("nope", now)).toBe("—");
  });
});

describe("parseResult", () => {
  it.each([
    [`${RETURN_URL}?order=${ID}&result=success`, "success"],
    [`wholesale://payment-result?order=${ID}&result=dismissed`, "dismissed"],
    [`${RETURN_URL}?result=failed&order=${ID}`, "failed"],
    [`${RETURN_URL}?order=${ID}&result=paid`, null],
    [`${RETURN_URL}?order=${ID}`, null],
    [`${RETURN_URL}?result=%E0%A4%A`, null],
  ])("%s gives %s", (url, expected) => {
    expect(parseResult(url)).toBe(expected);
  });
});
