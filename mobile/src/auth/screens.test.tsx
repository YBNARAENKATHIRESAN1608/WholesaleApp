import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { BackHandler, Text as RNText } from "react-native";

import ChangePasswordScreen from "../../app/change-password";
import LoginScreen from "../../app/(auth)/login";
import { ToastProvider, useToast } from "../components/Toast";
import { ApiError } from "../lib/api";
import { SignInError, useAuth } from "./AuthProvider";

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
jest.mock("../lib/supabase", () => ({ supabase: { auth: {} }, toEmail: (u: string) => u }));
jest.mock("expo-image", () => ({ Image: {} }));

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({}),
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual("react").useEffect(effect, [effect]),
}));
// No request is saved on the phone in these tests (the request Callout has its own tests).
jest.mock("../api/requests", () => ({ getSavedToken: () => Promise.resolve(null) }));

const mockApiFetch = jest.fn();
jest.mock("../lib/api", () => {
  const actual = jest.requireActual("../lib/api");
  return { ...actual, apiFetch: (...args: unknown[]) => mockApiFetch(...args) };
});

jest.mock("./AuthProvider", () => {
  const actual = jest.requireActual("./AuthProvider");
  return { ...actual, useAuth: jest.fn() };
});

const useAuthMock = useAuth as jest.Mock;
const signIn = jest.fn();
const signOut = jest.fn();
const recheck = jest.fn();

function auth(status: string, notice: string | null = null) {
  useAuthMock.mockReturnValue({ status, me: null, notice, signIn, signOut, endSession: jest.fn(), recheck });
}

async function renderWithToasts(node: React.ReactNode) {
  return await render(<ToastProvider>{node}</ToastProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  recheck.mockResolvedValue(true);
  signOut.mockResolvedValue(undefined);
});

describe("Login (A1)", () => {
  async function submit(username: string, password: string) {
    await fireEvent.changeText(screen.getByLabelText("Username"), username);
    await fireEvent.changeText(screen.getByLabelText("Password"), password);
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Log in" }));
    });
  }

  it("shows a neutral error in a Callout, empties the password and keeps the username", async () => {
    auth("signed-out");
    signIn.mockRejectedValue(new SignInError("That username or password is not right. Check both and try again."));
    await renderWithToasts(<LoginScreen />);
    await submit("ramesh", "wrong-password-1");
    expect(screen.getByText("That username or password is not right. Check both and try again.")).toBeTruthy();
    expect(screen.getByTestId("callout")).toBeTruthy();
    expect(screen.getByLabelText("Username").props.value).toBe("ramesh");
    expect(screen.getByLabelText("Password").props.value).toBe("");
    expect(screen.queryByTestId("toast")).toBeNull(); // never a toast
  });

  it("shows the not-active message from a banned account and the network message", async () => {
    auth("signed-out");
    await renderWithToasts(<LoginScreen />);
    signIn.mockRejectedValueOnce(
      new SignInError(
        "This account is not active yet. If you applied for an account, check your request status. Otherwise call the shop.",
      ),
    );
    await submit("newshop", "some-password-1");
    expect(screen.getByText(/This account is not active yet/)).toBeTruthy();

    signIn.mockRejectedValueOnce(
      new SignInError("Cannot reach the server. Check your internet connection and try again."),
    );
    await submit("newshop", "some-password-1");
    expect(
      screen.getByText("Cannot reach the server. Check your internet connection and try again."),
    ).toBeTruthy();
  });

  it("asks for both fields under the fields without calling the server", async () => {
    auth("signed-out");
    await renderWithToasts(<LoginScreen />);
    await submit("", "");
    expect(screen.getByText("Enter username.")).toBeTruthy();
    expect(screen.getByText("Enter password.")).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("shows why the last session ended in an info Callout", async () => {
    auth("signed-out", "Your session ended. Please log in again.");
    await renderWithToasts(<LoginScreen />);
    expect(screen.getByText("Your session ended. Please log in again.")).toBeTruthy();
  });

  it("shows the Logging in… label while the request runs", async () => {
    auth("signed-out");
    let finish: () => void = () => undefined;
    signIn.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await renderWithToasts(<LoginScreen />);
    await submit("ramesh", "a-long-password");
    expect(screen.getByRole("button", { name: "Logging in…" })).toBeTruthy();
    await act(async () => finish());
  });
});

describe("Change password (A2)", () => {
  async function fill(current: string, next: string, confirm: string, currentLabel = "Current (temporary) password") {
    await fireEvent.changeText(screen.getByLabelText(`${currentLabel}, required`), current);
    await fireEvent.changeText(screen.getByLabelText("New password, required"), next);
    await fireEvent.changeText(screen.getByLabelText("Confirm new password, required"), confirm);
  }
  async function save() {
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Save new password" }));
    });
  }

  it("forced: shows the first-login copy, the checklist and Log out of the app", async () => {
    auth("needs-password-change");
    await renderWithToasts(<ChangePasswordScreen />);
    expect(screen.getByText("Set your password")).toBeTruthy();
    expect(screen.getByText("At least 10 characters")).toBeTruthy();
    expect(screen.getByText("Different from your temporary password")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Log out of the app" })).toBeTruthy();
  });

  it("forced: mismatch shows the field error and does not call the API", async () => {
    auth("needs-password-change");
    await renderWithToasts(<ChangePasswordScreen />);
    await fill("temp-password-1", "brand-new-pass-1", "brand-new-pass-2");
    await save();
    expect(screen.getByText("The two passwords do not match.")).toBeTruthy();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("forced: more than 72 bytes is refused before the call", async () => {
    auth("needs-password-change");
    await renderWithToasts(<ChangePasswordScreen />);
    const long = "é".repeat(40); // 40 characters, 80 bytes
    await fill("temp-password-1", long, long);
    await save();
    expect(screen.getByText("That password is too long. Use 72 characters or fewer.")).toBeTruthy();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it.each([
    [403, "invalid_current_password", "The temporary password is not right. Check it and try again."],
    [422, "password_unchanged", "Choose a password different from your temporary one."],
    [422, "weak_password", "That password is too easy to guess. Add more letters, numbers or symbols."],
  ])("forced: %s %s shows the shop's wording and empties all three fields", async (status, code, text) => {
    auth("needs-password-change");
    mockApiFetch.mockRejectedValue(new ApiError(status, code, "x"));
    await renderWithToasts(<ChangePasswordScreen />);
    await fill("temp-password-1", "brand-new-pass-1", "brand-new-pass-1");
    await save();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByLabelText("Current (temporary) password, required").props.value).toBe("");
    expect(screen.getByLabelText("New password, required").props.value).toBe("");
    expect(screen.getByLabelText("Confirm new password, required").props.value).toBe("");
    expect(recheck).not.toHaveBeenCalled();
  });

  it("forced success: POSTs, rechecks, toasts and opens Home", async () => {
    auth("needs-password-change");
    mockApiFetch.mockResolvedValue({ status: 204 });
    await renderWithToasts(<ChangePasswordScreen />);
    await fill("temp-password-1", "brand-new-pass-1", "brand-new-pass-1");
    await save();
    const [path, init] = mockApiFetch.mock.calls[0];
    expect(path).toBe("/me/password");
    expect(JSON.parse(init.body)).toEqual({
      current_password: "temp-password-1",
      new_password: "brand-new-pass-1",
    });
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Password changed. You are all set.")).toBeTruthy();
    expect(mockRouter.replace).toHaveBeenCalledWith("/");
  });

  it("forced success but the recheck does not confirm a member: stays put (recheck already moved the app)", async () => {
    auth("needs-password-change");
    mockApiFetch.mockResolvedValue({ status: 204 });
    recheck.mockResolvedValue(false);
    await renderWithToasts(<ChangePasswordScreen />);
    await fill("temp-password-1", "brand-new-pass-1", "brand-new-pass-1");
    await save();
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("voluntary: header, back to Account, its own wrong-password wording, returns to Account", async () => {
    auth("member");
    mockApiFetch.mockRejectedValueOnce(new ApiError(403, "invalid_current_password", "x"));
    await renderWithToasts(<ChangePasswordScreen />);
    expect(screen.getByText("Change password")).toBeTruthy();
    expect(screen.getByText("Choose a new password")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log out of the app" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Back to Account" }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);

    await fill("old-password-1", "brand-new-pass-1", "brand-new-pass-1", "Current password");
    await save();
    expect(screen.getByText("Your current password is not right. Check it and try again.")).toBeTruthy();

    mockApiFetch.mockResolvedValueOnce({ status: 204 });
    mockRouter.back.mockClear();
    await fill("old-password-1", "brand-new-pass-1", "brand-new-pass-1", "Current password");
    await save();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(recheck).not.toHaveBeenCalled();
  });

  it("forced: the Android back button does nothing and Log out of the app ends the session", async () => {
    auth("needs-password-change");
    const add = jest.spyOn(BackHandler, "addEventListener");
    await renderWithToasts(<ChangePasswordScreen />);
    const handler = add.mock.calls.find((call) => call[0] === "hardwareBackPress")?.[1] as () => boolean;
    expect(handler()).toBe(true); // true = handled, so the screen stays
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Log out of the app" }));
    });
    expect(signOut).toHaveBeenCalledTimes(1);
    add.mockRestore();
  });

  it("voluntary: does not capture the Android back button", async () => {
    auth("member");
    const add = jest.spyOn(BackHandler, "addEventListener");
    await renderWithToasts(<ChangePasswordScreen />);
    expect(add.mock.calls.find((call) => call[0] === "hardwareBackPress")).toBeUndefined();
    add.mockRestore();
  });
});

describe("Toast queue", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function Trigger() {
    const toast = useToast();
    return (
      <RNText
        testID="go"
        onPress={() => {
          toast.show("First message", { tone: "success" });
          toast.show("Second message", { tone: "error" });
        }}
      >
        go
      </RNText>
    );
  }

  it("shows one at a time, success for 4 s then the error for 8 s", async () => {
    await renderWithToasts(<Trigger />);
    await fireEvent.press(screen.getByTestId("go"));
    expect(screen.getByText("First message")).toBeTruthy();
    expect(screen.queryByText("Second message")).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(3900);
    });
    expect(screen.getByText("First message")).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(screen.queryByText("First message")).toBeNull();
    expect(screen.getByText("Second message")).toBeTruthy();
    expect(screen.getByTestId("toast").props.accessibilityLiveRegion).toBe("assertive");

    await act(async () => {
      jest.advanceTimersByTime(7900);
    });
    expect(screen.getByText("Second message")).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(screen.queryByText("Second message")).toBeNull();
    expect(screen.queryByTestId("toast")).toBeNull();
  });

  it("Close message dismisses the current toast and the next one shows", async () => {
    await renderWithToasts(<Trigger />);
    await fireEvent.press(screen.getByTestId("go"));
    await fireEvent.press(screen.getByRole("button", { name: "Close message" }));
    await waitFor(() => expect(screen.getByText("Second message")).toBeTruthy());
    expect(screen.queryByText("First message")).toBeNull();
  });

  it("an action button runs its handler and dismisses", async () => {
    const onPress = jest.fn();
    function WithAction() {
      const toast = useToast();
      return (
        <RNText
          testID="go"
          onPress={() => toast.show("Removed Tea.", { action: { label: "Undo removal", onPress } })}
        >
          go
        </RNText>
      );
    }
    await renderWithToasts(<WithAction />);
    await fireEvent.press(screen.getByTestId("go"));
    await fireEvent.press(screen.getByRole("button", { name: "Undo removal" }));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Removed Tea.")).toBeNull();
  });
});
