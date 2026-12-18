import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import type { ReactNode } from "react";

import RequestAccountScreen from "../../app/(auth)/request-account";
import RequestStatusScreen, { POLL_MS } from "../../app/(auth)/request-status";
import LoginScreen from "../../app/(auth)/login";
import RootLayout from "../../app/_layout";
import { FORM_KEY, TOKEN_KEY, getSavedForm, getSavedToken } from "../api/requests";
import { ToastProvider } from "../components/Toast";
import { gstinCheckChar } from "../lib/gstStates";
import { markOffline, resetOnlineForTests } from "../lib/online";
import { chunkedSecureStorage } from "../lib/secureStorage";
import { SignInError, useAuth } from "./AuthProvider";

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
jest.mock("expo-image", () => ({ Image: {} }));
jest.mock("expo-splash-screen", () => ({
  preventAutoHideAsync: jest.fn(() => Promise.resolve()),
  hideAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("expo-crypto", () => ({
  randomUUID: () => jest.requireActual("crypto").randomUUID(),
}));
jest.mock("../lib/supabase", () => ({ supabase: { auth: {} }, toEmail: (u: string) => u }));

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => {
  const { View } = jest.requireActual("react-native");
  const Stack = () => <View testID="root-stack" />;
  Stack.Protected = () => null;
  Stack.Screen = () => null;
  return {
    Stack,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => mockParams,
    // "Focused" while mounted: run the effect on mount and clean it up on unmount.
    useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual("react").useEffect(effect, [effect]),
  };
});

jest.mock("./AuthProvider", () => {
  const actual = jest.requireActual("./AuthProvider");
  return { ...actual, AuthProvider: ({ children }: { children: ReactNode }) => children, useAuth: jest.fn() };
});

const mockFetch = jest.fn();
const useAuthMock = useAuth as jest.Mock;
const signIn = jest.fn();

const TOKEN = "status-token-0123456789abcdef";
const PASSWORD = "my-secret-pass-1";
const VALID_GSTIN = `33ABCDE1234F1Z${gstinCheckChar("33ABCDE1234F1Z")}`;

function reply(status: number, body: unknown) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
}

function secureStore(): Map<string, string> {
  return (SecureStore as unknown as { __store: Map<string, string> }).__store;
}

async function renderWithToasts(node: ReactNode) {
  return await render(<ToastProvider>{node}</ToastProvider>);
}

function postCalls() {
  return mockFetch.mock.calls.filter(([, init]) => init?.method === "POST");
}

function sentBody(): Record<string, unknown> {
  return JSON.parse(postCalls()[0][1].body as string) as Record<string, unknown>;
}

beforeEach(() => {
  jest.clearAllMocks();
  secureStore().clear();
  resetOnlineForTests();
  mockParams = {};
  globalThis.fetch = mockFetch as unknown as typeof fetch;
  mockFetch.mockReset();
  signIn.mockReset();
  useAuthMock.mockReturnValue({
    status: "signed-out",
    me: null,
    notice: null,
    signIn,
    signOut: jest.fn(),
    endSession: jest.fn(),
    recheck: jest.fn(),
  });
});

// ---- the Request account form -------------------------------------------------------------------

const FIELDS = {
  business_name: "Business name, required",
  contact_name: "Contact person, required",
  phone: "Mobile number, required",
  email: "E-mail, required",
  gstin: "GSTIN, required",
  address_line1: "Door number and street, required",
  area: "Area or locality, required",
  city: "City or town, required",
  district: "District, required",
  pincode: "PIN code, required",
  username: "Username, required",
  password: "Password, required",
  confirm: "Confirm password, required",
} as const;

const PRIVACY_BOX = "I agree to share these details with the shop.";

async function chooseOption(select: string, option: string) {
  await fireEvent.press(screen.getByRole("button", { name: select }));
  await fireEvent.press(await screen.findByRole("radio", { name: option }));
}

/** Fills every field. A GSTIN in `over` answers "Yes" to GST registered, otherwise "No". */
async function fillForm(over: Partial<Record<keyof typeof FIELDS, string>> = {}, { tick = true } = {}) {
  const values: Record<keyof typeof FIELDS, string> = {
    business_name: "Sri Lakshmi Stores",
    contact_name: "Lakshmi",
    phone: "+91 98400 00001",
    email: "lakshmi@example.com",
    gstin: "",
    address_line1: "12 Market Road",
    area: "T Nagar",
    city: "Chennai",
    district: "Chennai",
    pincode: "600017",
    username: "NewShop",
    password: PASSWORD,
    confirm: PASSWORD,
    ...over,
  };
  await chooseOption("GST registered?, required", values.gstin ? "Yes, GST registered" : "No, not GST registered");
  for (const key of Object.keys(FIELDS) as (keyof typeof FIELDS)[]) {
    if (key === "gstin" && !values.gstin) continue;
    await fireEvent.changeText(screen.getByLabelText(FIELDS[key]), values[key]);
  }
  if (tick) await fireEvent.press(screen.getByRole("checkbox", { name: PRIVACY_BOX }));
}

async function chooseState(name: string) {
  await fireEvent.press(screen.getByRole("button", { name: "State, required" }));
  await fireEvent.press(await screen.findByRole("radio", { name }));
}

async function send() {
  await act(async () => {
    await fireEvent.press(screen.getByRole("button", { name: "Send request" }));
  });
}

describe("Request an account: the tracer", () => {
  it("sends the ten fields without any session credential, keeps the token and the password-free form, and follows the request to acceptance", async () => {
    mockFetch.mockImplementation((url: string, init: RequestInit) =>
      init.method === "POST" ? reply(201, { status: "pending", token: TOKEN }) : reply(200, { status: "pending", reason: null }),
    );
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm();
    await chooseState("Tamil Nadu");
    await send();

    // the POST: ten fields, the honeypot empty, no bearer credential header
    expect(postCalls()).toHaveLength(1);
    const [url, init] = postCalls()[0];
    expect(url).toBe("http://api.test/account-requests");
    expect(Object.keys(sentBody()).sort()).toEqual(
      [
        "address_line1",
        "address_line2",
        "area",
        "business_name",
        "city",
        "contact_name",
        "district",
        "email",
        "gst_registered",
        "gstin",
        "password",
        "phone",
        "pincode",
        "privacy_accepted",
        "privacy_notice_version",
        "state_code",
        "username",
        "website",
      ].sort(),
    );
    expect(sentBody()).toMatchObject({
      business_name: "Sri Lakshmi Stores",
      phone: "9840000001",
      state_code: "33",
      gst_registered: false,
      gstin: null,
      address_line1: "12 Market Road",
      address_line2: null,
      pincode: "600017",
      privacy_accepted: true,
      privacy_notice_version: "2026-12-10",
      username: "newshop",
      password: PASSWORD,
      website: "",
    });
    const headerNames = Object.keys(init.headers as Record<string, string>).map((name) => name.toLowerCase());
    expect(headerNames).not.toContain("authorization");

    // the token first, the form without passwords next, then Request status opens
    expect(await chunkedSecureStorage.getItem(TOKEN_KEY)).toBe(TOKEN);
    const savedRaw = (await chunkedSecureStorage.getItem(FORM_KEY)) ?? "";
    expect(savedRaw).not.toContain(PASSWORD);
    expect(JSON.parse(savedRaw)).not.toHaveProperty("password");
    expect(JSON.parse(savedRaw)).not.toHaveProperty("confirm");
    expect(mockRouter.replace).toHaveBeenCalledWith("/request-status");
    expect([...secureStore().values()].some((value) => value.includes(PASSWORD))).toBe(false);

    // Request status: pending, then approved
    await renderWithToasts(<RequestStatusScreen />);
    expect(await screen.findByText("Request sent")).toBeTruthy();
    expect(screen.getByLabelText("Pending")).toBeTruthy();
    const statusCall = mockFetch.mock.calls.find(([target]) => String(target).endsWith("/account-requests/status"));
    expect(statusCall?.[1].headers).toMatchObject({ "X-Status-Token": TOKEN });
    expect(Object.keys(statusCall?.[1].headers as object).map((name) => name.toLowerCase())).not.toContain("authorization");

    mockFetch.mockImplementation(() => reply(200, { status: "approved", reason: null }));
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Check status again" }));
    });
    expect(await screen.findByText("Your account is ready")).toBeTruthy();
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Log in now" }));
    });
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: "/login", params: { username: "newshop" } });
    expect(await getSavedToken()).toBeNull();
    expect(await getSavedForm()).toBeNull();

    // Login opens with the username already filled in
    mockParams = { username: "newshop" };
    await renderWithToasts(<LoginScreen />);
    expect(screen.getByLabelText("Username").props.value).toBe("newshop");
  });

  it("never draws, focuses or announces the honeypot", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    expect(screen.queryByLabelText(/website/i)).toBeNull();
    expect(screen.queryByText(/website/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/website/i)).toBeNull();
  });
});

describe("Request an account: checks before sending", () => {
  it("empty form: asks for each field, names the state, sends nothing", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await send();
    for (const text of [
      "Enter business name.",
      "Enter contact person.",
      "Enter mobile number.",
      "Enter e-mail.",
      "Choose Yes or No.",
      "Enter door number and street.",
      "Enter area or locality.",
      "Enter city or town.",
      "Enter district.",
      "Choose state.",
      "Enter PIN code.",
      "Enter username.",
      "Enter password.",
      "Tick the box to agree before sending.",
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("phone: 12345 is refused, +91 98400 00001 is accepted", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm({ phone: "12345" });
    await send();
    expect(screen.getByText("A mobile number has exactly 10 digits. You typed 5.")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(FIELDS.phone), "+91 98400 00001");
    expect(screen.queryByText(/A mobile number has exactly 10 digits/)).toBeNull(); // cleared while typing
  });

  it("a field is checked as soon as the person leaves it", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    const phone = screen.getByLabelText(FIELDS.phone);
    await fireEvent.changeText(phone, "98400");
    await fireEvent(phone, "blur");
    expect(screen.getByText("A mobile number has exactly 10 digits. You typed 5.")).toBeTruthy();
    const contact = screen.getByLabelText(FIELDS.contact_name);
    await fireEvent.changeText(contact, "9840012345");
    await fireEvent(contact, "blur");
    expect(screen.getByText("Use letters only. Spaces, dots ( . ), apostrophes and hyphens are fine.")).toBeTruthy();
    const pincode = screen.getByLabelText(FIELDS.pincode);
    await fireEvent.changeText(pincode, "60001");
    await fireEvent(pincode, "blur");
    expect(screen.getByText("A PIN code has exactly 6 digits and does not start with 0.")).toBeTruthy();
    const username = screen.getByLabelText(FIELDS.username);
    await fireEvent.changeText(username, "my shop");
    await fireEvent(username, "blur");
    expect(screen.getByText("A username cannot have spaces.")).toBeTruthy();
    await fireEvent.changeText(username, "9shop");
    expect(screen.getByText("A username must start with a letter.")).toBeTruthy();
    await fireEvent.changeText(username, "abc");
    expect(screen.getByText("A username has 4 to 30 characters. You typed 3.")).toBeTruthy();
    await fireEvent.changeText(username, "Kumar_Store");
    expect(screen.queryByText(/A username/)).toBeNull(); // capitals are fine
    const email = screen.getByLabelText(FIELDS.email);
    await fireEvent.changeText(email, "rebuild6774@gmail.comHHHHHH");
    await fireEvent(email, "blur");
    expect(screen.getByText("Did you mean rebuild6774@gmail.com?")).toBeTruthy();
  });

  it("GST registered Yes without a GSTIN asks for it; No hides the field", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm();
    await chooseState("Tamil Nadu");
    await chooseOption("GST registered?, required", "Yes, GST registered");
    await send();
    expect(screen.getByText("Enter your GSTIN, or choose No for GST registered.")).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
    await chooseOption("GST registered?, required", "No, not GST registered");
    expect(screen.queryByLabelText(FIELDS.gstin)).toBeNull();
  });

  it("nothing is sent until the privacy box is ticked", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm({}, { tick: false });
    await chooseState("Tamil Nadu");
    await send();
    expect(screen.getByText("Tick the box to agree before sending.")).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("a business name with symbols like @ is refused, & and . are fine", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    const name = screen.getByLabelText(FIELDS.business_name);
    await fireEvent.changeText(name, "Shop@Home");
    await fireEvent(name, "blur");
    expect(screen.getByText("Use letters, numbers, spaces and & . - ' / , ( ) only.")).toBeTruthy();
    await fireEvent.changeText(name, "S.K. Wholesale & Distributors");
    expect(screen.queryByText(/Use letters, numbers, spaces/)).toBeNull();
  });

  it("a number that does not start with 6 to 9 is refused", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm({ phone: "1234567890" });
    await send();
    expect(screen.getByText("A mobile number starts with 6, 7, 8 or 9.")).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("a random GSTIN gets a clear message and a valid one fills in the state", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await chooseOption("GST registered?, required", "Yes, GST registered");
    const gstin = screen.getByLabelText(FIELDS.gstin);
    await fireEvent.changeText(gstin, "64368368763875");
    await fireEvent(gstin, "blur");
    expect(screen.getByText("A GSTIN has exactly 15 letters and numbers. You typed 14.")).toBeTruthy();
    await fireEvent.changeText(gstin, VALID_GSTIN);
    expect(screen.getByRole("button", { name: /State, required/ })).toBeTruthy();
    expect(screen.getByText("Tamil Nadu")).toBeTruthy();
  });

  it("e-mail: name@ shows the e-mail message", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm({ email: "name@" });
    await send();
    expect(screen.getByText("Enter an e-mail address like name@example.com.")).toBeTruthy();
  });

  it("GSTIN: a wrong check letter shows the check-letter message, a right one passes", async () => {
    mockFetch.mockImplementation(() => reply(201, { status: "pending", token: TOKEN }));
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm({ gstin: "33ABCDE1234F1Z5" });
    await chooseState("Tamil Nadu");
    await send();
    expect(screen.getByText("This GSTIN's last character does not match the rest. Check each character for a typo.")).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText(FIELDS.gstin), VALID_GSTIN.toLowerCase()); // upper-cased by the field
    expect(screen.getByLabelText(FIELDS.gstin).props.value).toBe(VALID_GSTIN);
    await send();
    expect(sentBody().gstin).toBe(VALID_GSTIN);
  });

  it("GSTIN whose first two digits are not the chosen state is refused", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm({ gstin: VALID_GSTIN });
    await chooseState("Karnataka");
    await send();
    expect(
      screen.getByText(
        "This GSTIN is registered in Tamil Nadu, but you chose Karnataka. Choose the right state or check the GSTIN.",
      ),
    ).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("passwords: a mismatch and a 9-character password get their own messages", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm({ password: "abcdefghi", confirm: "abcdefghi" });
    await send();
    expect(screen.getByText("At least 10 characters.")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(FIELDS.password), PASSWORD);
    await fireEvent.changeText(screen.getByLabelText(FIELDS.confirm), "something-else-1");
    await send();
    expect(screen.getByText("The two passwords do not match.")).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("the State list has 38 states and a search box", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "State, required" }));
    expect(await screen.findAllByRole("radio")).toHaveLength(38);
    await fireEvent.changeText(screen.getByLabelText("Search states"), "tamil");
    expect(screen.getAllByRole("radio")).toHaveLength(1);
  });

  it("offline: Send request is blocked with the offline toast and nothing is sent", async () => {
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm();
    await chooseState("Tamil Nadu");
    await act(async () => {
      markOffline();
    });
    await send();
    expect(screen.getByText("You are offline. Connect to the internet and try again.")).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(screen.getByLabelText(FIELDS.business_name).props.value).toBe("Sri Lakshmi Stores");
  });
});

describe("Request an account: what the server refuses", () => {
  async function submitWith(status: number, body: unknown) {
    mockFetch.mockImplementation(() => reply(status, body));
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm();
    await chooseState("Tamil Nadu");
    await send();
  }

  function expectValuesKept() {
    expect(screen.getByLabelText(FIELDS.business_name).props.value).toBe("Sri Lakshmi Stores");
    expect(screen.getByLabelText(FIELDS.username).props.value).toBe("NewShop");
    expect(screen.getByLabelText(FIELDS.password).props.value).toBe(PASSWORD);
    expect(screen.getByRole("button", { name: "Send request" })).toBeTruthy(); // editable and sendable again
    expect(mockRouter.replace).not.toHaveBeenCalled();
  }

  it("409 puts 'That username is already taken. Choose another.' on the username field", async () => {
    await submitWith(409, { detail: "Username already exists", code: "username_taken" });
    expect(screen.getByText("That username is already taken. Choose another.")).toBeTruthy();
    expectValuesKept();
  });

  it("422 shows the e-mail typo suggestion under E-mail", async () => {
    await submitWith(422, {
      code: "validation_error",
      detail: [{ loc: ["body", "email"], msg: "Value error, Did you mean lakshmi@gmail.com?", type: "value_error" }],
    });
    expect(screen.getByText("Did you mean lakshmi@gmail.com?")).toBeTruthy();
    expectValuesKept();
  });

  it("422 weak_password puts the stronger-password message on the Password field (WR-04)", async () => {
    const message = "Choose a stronger password: at least 10 characters, not easy to guess.";
    await submitWith(422, { detail: message, code: "weak_password", fields: { password: message } });
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByText(/Something went wrong on our side/)).toBeNull();
    expect(screen.queryByTestId("callout")).toBeNull();
    expectValuesKept();
  });

  it("503 shows the requests-closed Callout", async () => {
    await submitWith(503, { detail: "Requests are closed", code: "requests_closed" });
    expect(screen.getByText("We cannot take new requests right now. Please call the shop.")).toBeTruthy();
    expect(screen.getByTestId("callout")).toBeTruthy();
    expectValuesKept();
  });

  it.each([
    [{ detail: "Database not configured", code: "db_unavailable" }],
    [{ detail: "Rate limiting unavailable", code: "rate_limit_unavailable" }],
    ["<html>proxy error</html>"],
  ])("any other 503 shows the server message, not requests-closed (IN-09): %j", async (body) => {
    await submitWith(503, body);
    expect(screen.queryByText("We cannot take new requests right now. Please call the shop.")).toBeNull();
    expect(screen.getByText("Something went wrong on our side. Nothing was changed. Try again in a moment.")).toBeTruthy();
    expectValuesKept();
  });

  it("429 shows the too-many-requests Callout", async () => {
    await submitWith(429, { detail: "Too many requests", code: "rate_limited" });
    expect(screen.getByText("You have sent too many requests. Try again in an hour.")).toBeTruthy();
    expectValuesKept();
  });

  it("a retry after a lost answer sends the same Idempotency-Key and keeps the new token (WR-03)", async () => {
    mockFetch.mockImplementationOnce(() => Promise.reject(new TypeError("Network request failed")));
    mockFetch.mockImplementation(() => reply(201, { status: "pending", token: TOKEN }));
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm();
    await chooseState("Tamil Nadu");
    await send();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    resetOnlineForTests(); // the server can be reached again (the health poll does this in the app)
    await send();

    expect(postCalls()).toHaveLength(2);
    const keys = postCalls().map(([, init]) => (init.headers as Record<string, string>)["Idempotency-Key"]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(await chunkedSecureStorage.getItem(TOKEN_KEY)).toBe(TOKEN);
    expect(mockRouter.replace).toHaveBeenCalledWith("/request-status");
  });

  it("a network failure shows the network sentence and keeps the form", async () => {
    mockFetch.mockRejectedValue(new TypeError("Network request failed"));
    await renderWithToasts(<RequestAccountScreen />);
    await fillForm();
    await chooseState("Tamil Nadu");
    await send();
    expect(screen.getByText("Cannot reach the server. Check your internet connection and try again.")).toBeTruthy();
    expectValuesKept();
  });
});

// ---- Request status -----------------------------------------------------------------------------

async function saveRequest() {
  await chunkedSecureStorage.setItem(TOKEN_KEY, TOKEN);
  await chunkedSecureStorage.setItem(
    FORM_KEY,
    JSON.stringify({
      business_name: "Sri Lakshmi Stores",
      contact_name: "Lakshmi",
      phone: "9840000001",
      email: "lakshmi@example.com",
      gst_registered: true,
      gstin: VALID_GSTIN,
      address_line1: "12 Market Road",
      address_line2: null,
      area: "T Nagar",
      city: "Chennai",
      district: "Chennai",
      state_code: "33",
      pincode: "600017",
      username: "newshop",
    }),
  );
}

describe("Request status", () => {
  it("rejected with a reason: the reason card, Apply again, and the long reason wraps", async () => {
    await saveRequest();
    const reason = "We could not match your GSTIN with the register. ".repeat(12).trim();
    mockFetch.mockImplementation(() => reply(200, { status: "rejected", reason }));
    await renderWithToasts(<RequestStatusScreen />);
    expect(await screen.findByText("Request not accepted")).toBeTruthy();
    expect(screen.getByText("Reason from the shop")).toBeTruthy();
    expect(screen.getByText(reason).props.numberOfLines).toBeUndefined(); // wraps, never cut off
    await fireEvent.press(screen.getByRole("button", { name: "Apply again" }));
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/request-account", params: { prefill: "1" } });
    expect(await getSavedToken()).toBe(TOKEN); // kept: the shop may still be asked about it
  });

  it("rejected without a reason says so", async () => {
    await saveRequest();
    mockFetch.mockImplementation(() => reply(200, { status: "rejected", reason: null }));
    await renderWithToasts(<RequestStatusScreen />);
    expect(await screen.findByText("No reason was given.")).toBeTruthy();
  });

  it("Apply again opens the form filled from the phone with both passwords blank", async () => {
    await saveRequest();
    mockParams = { prefill: "1" };
    await renderWithToasts(<RequestAccountScreen />);
    await waitFor(() => expect(screen.getByLabelText(FIELDS.business_name).props.value).toBe("Sri Lakshmi Stores"));
    expect(screen.getByLabelText(FIELDS.contact_name).props.value).toBe("Lakshmi");
    expect(screen.getByLabelText(FIELDS.phone).props.value).toBe("9840000001");
    expect(screen.getByLabelText(FIELDS.email).props.value).toBe("lakshmi@example.com");
    expect(screen.getByLabelText(FIELDS.gstin).props.value).toBe(VALID_GSTIN);
    expect(screen.getByLabelText(FIELDS.address_line1).props.value).toBe("12 Market Road");
    expect(screen.getByLabelText(FIELDS.pincode).props.value).toBe("600017");
    expect(screen.getByRole("checkbox", { name: PRIVACY_BOX }).props.accessibilityState.checked).toBe(false);
    expect(screen.getByLabelText(FIELDS.username).props.value).toBe("newshop");
    expect(screen.getByRole("button", { name: "State, required" }).props.accessibilityValue.text).toBe("Tamil Nadu");
    expect(screen.getByLabelText(FIELDS.password).props.value).toBe("");
    expect(screen.getByLabelText(FIELDS.confirm).props.value).toBe("");
  });

  it("after Apply again the box is ticked by hand and the privacy notice version is sent with it (D-20)", async () => {
    await saveRequest();
    mockParams = { prefill: "1" };
    mockFetch.mockImplementation(() => reply(201, { status: "pending", token: TOKEN }));
    await renderWithToasts(<RequestAccountScreen />);
    await waitFor(() => expect(screen.getByLabelText(FIELDS.business_name).props.value).toBe("Sri Lakshmi Stores"));
    expect(screen.getByRole("checkbox", { name: PRIVACY_BOX }).props.accessibilityState.checked).toBe(false);

    // Sending with the box still blank sends nothing.
    await fireEvent.changeText(screen.getByLabelText(FIELDS.password), PASSWORD);
    await fireEvent.changeText(screen.getByLabelText(FIELDS.confirm), PASSWORD);
    await send();
    expect(postCalls()).toHaveLength(0);

    await fireEvent.press(screen.getByRole("checkbox", { name: PRIVACY_BOX }));
    await send();
    expect(postCalls()).toHaveLength(1);
    expect(sentBody()).toMatchObject({ privacy_accepted: true, privacy_notice_version: "2026-12-10" });
  });

  it("without Apply again the form starts empty", async () => {
    await saveRequest();
    await renderWithToasts(<RequestAccountScreen />);
    await act(async () => undefined);
    expect(screen.getByLabelText(FIELDS.business_name).props.value).toBe("");
  });

  it("unknown token (401): says so, removes the token, and Request an account opens a new form", async () => {
    await saveRequest();
    mockFetch.mockImplementation(() => reply(401, { detail: "Invalid status token", code: "invalid_status_token" }));
    await renderWithToasts(<RequestStatusScreen />);
    expect(await screen.findByText("We could not find your request")).toBeTruthy();
    expect(screen.getByText("Please send a new request.")).toBeTruthy();
    expect(await getSavedToken()).toBeNull();
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Request an account" }));
    });
    expect(mockRouter.replace).toHaveBeenCalledWith("/request-account");
  });

  it("network failure: the error state, and Try loading again asks again", async () => {
    await saveRequest();
    mockFetch.mockRejectedValue(new TypeError("Network request failed"));
    await renderWithToasts(<RequestStatusScreen />);
    expect(await screen.findByText("We could not check your request")).toBeTruthy();
    mockFetch.mockImplementation(() => reply(200, { status: "pending", reason: null }));
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Try loading again" }));
    });
    expect(await screen.findByText("Request sent")).toBeTruthy();
  });

  it("a server error shows the same error state", async () => {
    await saveRequest();
    mockFetch.mockImplementation(() => reply(500, { detail: "Internal server error", code: "internal_error" }));
    await renderWithToasts(<RequestStatusScreen />);
    expect(await screen.findByText("We could not check your request")).toBeTruthy();
  });

  it("no saved token: goes to Login without asking the server", async () => {
    await renderWithToasts(<RequestStatusScreen />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/login"));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("asks every 60 seconds while the screen is open and stops when it closes", async () => {
    await saveRequest();
    jest.useFakeTimers();
    try {
      mockFetch.mockImplementation(() => reply(200, { status: "pending", reason: null }));
      const view = await renderWithToasts(<RequestStatusScreen />);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(mockFetch).toHaveBeenCalledTimes(1);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(POLL_MS);
      });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      await view.unmount();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(POLL_MS * 3);
      });
      expect(mockFetch).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it("a failed 60-second check does not replace what is on screen", async () => {
    await saveRequest();
    jest.useFakeTimers();
    try {
      mockFetch.mockImplementationOnce(() => reply(200, { status: "pending", reason: null }));
      await renderWithToasts(<RequestStatusScreen />);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText("Request sent")).toBeTruthy();
      mockFetch.mockRejectedValue(new TypeError("Network request failed"));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(POLL_MS);
      });
      expect(screen.getByText("Request sent")).toBeTruthy();
      expect(screen.queryByText("We could not check your request")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});

// ---- Login and the offline banner ---------------------------------------------------------------

describe("Login and the request", () => {
  it("shows the request Callout only when the phone holds a token", async () => {
    await renderWithToasts(<LoginScreen />);
    await act(async () => undefined);
    expect(screen.queryByText("You have an account request waiting.")).toBeNull();
    expect(screen.getByText("New shop? Ask for an account here.")).toBeTruthy();

    await chunkedSecureStorage.setItem(TOKEN_KEY, TOKEN);
    const second = await renderWithToasts(<LoginScreen />);
    expect(await screen.findByText("You have an account request waiting.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Check request status" }));
    expect(mockRouter.push).toHaveBeenCalledWith("/request-status");
    await second.unmount();
  });

  it("'Request an account' opens the form", async () => {
    await renderWithToasts(<LoginScreen />);
    await act(async () => undefined);
    await fireEvent.press(screen.getByRole("button", { name: "Request an account" }));
    expect(mockRouter.push).toHaveBeenCalledWith("/request-account");
  });

  it("a not-active sign-in with a saved token opens Request status; without one it stays on Login", async () => {
    const notActive =
      "This account is not active yet. If you applied for an account, check your request status. Otherwise call the shop.";
    signIn.mockRejectedValue(new SignInError(notActive));
    await renderWithToasts(<LoginScreen />);
    const submit = async () => {
      await fireEvent.changeText(screen.getByLabelText("Username"), "newshop");
      await fireEvent.changeText(screen.getByLabelText("Password"), PASSWORD);
      await act(async () => {
        await fireEvent.press(screen.getByRole("button", { name: "Log in" }));
      });
    };
    await submit();
    expect(screen.getByText(notActive)).toBeTruthy();
    expect(mockRouter.push).not.toHaveBeenCalled();

    await chunkedSecureStorage.setItem(TOKEN_KEY, TOKEN);
    await submit();
    expect(mockRouter.push).toHaveBeenCalledWith("/request-status");
  });
});

describe("Offline banner on the signed-out screens", () => {
  it("is mounted in the root layout and clears when the server answers", async () => {
    jest.useFakeTimers();
    try {
      await render(<RootLayout />);
      expect(screen.getByTestId("root-stack")).toBeTruthy();
      expect(screen.queryByTestId("offline-banner")).toBeNull();
      await act(async () => {
        markOffline();
      });
      expect(screen.getByText("No internet. You are seeing the last information we loaded.")).toBeTruthy();
      mockFetch.mockImplementation(() => reply(200, {}));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      expect(mockFetch).toHaveBeenCalledWith("http://api.test/health", expect.anything());
      expect(screen.queryByTestId("offline-banner")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
