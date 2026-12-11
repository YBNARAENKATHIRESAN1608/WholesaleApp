// Payment screen tests (plan 04-17). Task 1: the tracer. Task 2 adds every state of UI-SPEC A2. The server is faked at apiJson; the in-app browser at expo-web-browser.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";

import PaymentScreen from "../../app/(app)/payment/[orderId]";
import type { OrderOut } from "../api/orders";
import { resetOnlineForTests } from "../lib/online";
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

function renderWithApp(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
  return render(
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
  renderWithApp(<PaymentScreen />);
  await screen.findByText(text);
}

const openReady = () => openOn("Order ORD/26-27/00001");

async function tapPay(label = "Pay ₹4,914.00 now") {
  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name: label }));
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
