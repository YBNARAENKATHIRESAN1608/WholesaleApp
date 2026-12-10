import { fireEvent, render, screen } from "@testing-library/react-native";

import { colors, tokens } from "../theme/tokens";
import { Button } from "./ui";

describe("tokens", () => {
  it("uses the accessible accent, not the v5 brand orange, for small text", () => {
    expect(tokens.colors.accent).toBe("#c2410c");
    expect(colors.muted).toBe("#5f6b76");
    expect(colors.cartGreen).toBe("#117a55");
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
});
