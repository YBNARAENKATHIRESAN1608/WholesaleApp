import { fireEvent, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";

import { colors, tokens } from "../theme/tokens";
import {
  Button,
  Callout,
  EmptyState,
  ErrorState,
  KeyValueRow,
  PasswordField,
  ScreenHeader,
  Skeleton,
  Text,
  TextField,
} from "./ui";

// The real icon font loads asynchronously and updates state outside act(); the icon names are not
// what these tests check, so a plain Text stands in for Ionicons.
jest.mock("@expo/vector-icons", () => {
  const { Text: NativeText } = jest.requireActual("react-native");
  return { Ionicons: ({ name, ...rest }: { name: string }) => <NativeText {...rest}>{name}</NativeText> };
});

describe("tokens", () => {
  it("uses the accessible accent, not the v5 brand orange, for small text", () => {
    expect(tokens.colors.accent).toBe("#c2410c");
    expect(colors.muted).toBe("#5f6b76");
    expect(colors.cartGreen).toBe("#117a55");
  });
});

describe("Text", () => {
  it("applies the role's size, weight and line height and caps font scaling at 1.3", () => {
    render(<Text role="heading">Shop by category</Text>);
    const node = screen.getByText("Shop by category");
    expect(node.props.maxFontSizeMultiplier).toBe(1.3);
    expect(node.props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ fontSize: 20, fontWeight: "700", lineHeight: 24 })]),
    );
  });

  it("lets a caller lower the cap to 1.15", () => {
    render(<Text role="label" maxScale={1.15}>Packed</Text>);
    expect(screen.getByText("Packed").props.maxFontSizeMultiplier).toBe(1.15);
  });

  it("uses the muted colour when asked", () => {
    render(<Text muted>Helper</Text>);
    expect(screen.getByText("Helper").props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ color: "#5f6b76" })]),
    );
  });
});

describe("Button", () => {
  it("renders a button with its label and calls onPress", () => {
    const onPress = jest.fn();
    render(<Button label="Log in" onPress={onPress} />);
    const button = screen.getByRole("button", { name: "Log in" });
    fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("is busy and shows the -ing label while pending, and ignores presses", () => {
    const onPress = jest.fn();
    render(<Button label="Log in" pendingLabel="Logging in" pending onPress={onPress} />);
    const button = screen.getByRole("button", { name: "Logging in" });
    expect(button.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    expect(screen.queryByText("Log in")).toBeNull();
    fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("is disabled when disabled", () => {
    const onPress = jest.fn();
    render(<Button label="Log in" disabled onPress={onPress} />);
    const button = screen.getByRole("button", { name: "Log in" });
    expect(button.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("is 52 high with radius 16", () => {
    render(<Button label="Place order" onPress={() => {}} />);
    const style = screen.getByRole("button", { name: "Place order" }).props.style;
    expect(JSON.stringify(style)).toContain('"height":52');
    expect(JSON.stringify(style)).toContain('"borderRadius":16');
  });
});

describe("TextField", () => {
  it("shows the label above and passes the hint as the accessibility hint", () => {
    render(
      <TextField label="Username" value="" onChangeText={() => {}} hint="Given to you by the owner" />,
    );
    expect(screen.getByText("Username")).toBeTruthy();
    expect(screen.getByText("Given to you by the owner")).toBeTruthy();
    const input = screen.getByLabelText("Username");
    expect(input.props.accessibilityHint).toBe("Given to you by the owner");
  });

  it("on error shows an alert icon and the message, and marks the field invalid", () => {
    render(<TextField label="Username" value="" onChangeText={() => {}} error="Enter your username." />);
    expect(screen.getByText("Enter your username.")).toBeTruthy();
    expect(screen.getByTestId("field-error-icon")).toBeTruthy();
    expect(screen.getByLabelText("Username").props.accessibilityState).toMatchObject({ invalid: true });
  });

  it("hides the visible required star from TalkBack and says required in the label", () => {
    render(<TextField label="Business name" required value="" onChangeText={() => {}} />);
    expect(screen.getByLabelText("Business name, required")).toBeTruthy();
    const star = screen.getByText("*", { includeHiddenElements: true });
    expect(star.props.accessibilityElementsHidden).toBe(true);
    expect(star.props.importantForAccessibility).toBe("no-hide-descendants");
  });

  it("forwards typing", () => {
    const onChangeText = jest.fn();
    render(<TextField label="Username" value="" onChangeText={onChangeText} />);
    fireEvent.changeText(screen.getByLabelText("Username"), "ramesh");
    expect(onChangeText).toHaveBeenCalledWith("ramesh");
  });
});

describe("PasswordField", () => {
  it("never reveals on its own and toggles Show password / Hide password", () => {
    render(<PasswordField label="Password" value="secret" onChangeText={() => {}} />);
    expect(screen.getByLabelText("Password").props.secureTextEntry).toBe(true);
    fireEvent.press(screen.getByRole("button", { name: "Show password" }));
    expect(screen.getByLabelText("Password").props.secureTextEntry).toBe(false);
    fireEvent.press(screen.getByRole("button", { name: "Hide password" }));
    expect(screen.getByLabelText("Password").props.secureTextEntry).toBe(true);
  });
});

describe("Callout", () => {
  it("is an alert for errors", () => {
    render(<Callout tone="error">Wrong password.</Callout>);
    expect(screen.getByTestId("callout").props.accessibilityRole).toBe("alert");
    expect(screen.getByText("Wrong password.")).toBeTruthy();
  });

  it("uses a polite live region for the other tones", () => {
    render(<Callout tone="info">Your request was sent.</Callout>);
    expect(screen.getByTestId("callout").props.accessibilityRole).toBeUndefined();
    expect(screen.getByTestId("callout").props.accessibilityLiveRegion).toBe("polite");
  });

  it("renders an optional action", () => {
    const onPress = jest.fn();
    render(
      <Callout tone="warning" action={<Button variant="text" label="Hide notice" onPress={onPress} />}>
        Heads up
      </Callout>,
    );
    fireEvent.press(screen.getByRole("button", { name: "Hide notice" }));
    expect(onPress).toHaveBeenCalled();
  });
});

describe("ScreenHeader", () => {
  it("has a header title and a back button labelled with the previous screen", () => {
    const onBack = jest.fn();
    render(<ScreenHeader title="Your cart" backLabel="Home" onBack={onBack} />);
    expect(screen.getByRole("header", { name: "Your cart" })).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Back to Home" }));
    expect(onBack).toHaveBeenCalled();
  });

  it("shows no back button without onBack", () => {
    render(<ScreenHeader title="Home" />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("KeyValueRow", () => {
  it("shows the label and the value", () => {
    render(<KeyValueRow label="Subtotal" value="₹1,000.00" />);
    expect(screen.getByText("Subtotal")).toBeTruthy();
    expect(screen.getByText("₹1,000.00")).toBeTruthy();
  });
});

describe("EmptyState", () => {
  it("renders the icon, title, body and optional button", () => {
    const onPress = jest.fn();
    render(
      <EmptyState
        icon="cart-outline"
        title="Your cart is empty"
        body="Add something to get started."
        action={<Button label="Browse products" onPress={onPress} />}
      />,
    );
    expect(screen.getByTestId("empty-state-icon")).toBeTruthy();
    expect(screen.getByText("Your cart is empty")).toBeTruthy();
    expect(screen.getByText("Add something to get started.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Browse products" }));
    expect(onPress).toHaveBeenCalled();
  });
});

describe("ErrorState", () => {
  it("names the things, explains, and retries", () => {
    const onRetry = jest.fn();
    render(<ErrorState things="your orders" onRetry={onRetry} />);
    expect(screen.getByText("We could not load your orders")).toBeTruthy();
    expect(screen.getByText("Check your internet connection and try again.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Try loading again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("Skeleton", () => {
  afterEach(() => jest.restoreAllMocks());

  it("renders 5 rows by default and honours rows", async () => {
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
    const first = render(<Skeleton />);
    expect(await first.findAllByTestId("skeleton-row")).toHaveLength(5);
    first.unmount();
    const second = render(<Skeleton rows={2} />);
    expect(await second.findAllByTestId("skeleton-row")).toHaveLength(2);
  });

  it("animates when reduce motion is off", async () => {
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
    render(<Skeleton rows={1} />);
    expect(await screen.findByTestId("skeleton-animated")).toBeTruthy();
    expect(screen.queryByTestId("skeleton-static")).toBeNull();
  });

  it("is static when reduce motion is on", async () => {
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
    render(<Skeleton rows={1} />);
    expect(await screen.findByTestId("skeleton-static")).toBeTruthy();
    expect(screen.queryByTestId("skeleton-animated")).toBeNull();
  });
});
