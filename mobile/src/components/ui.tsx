// Shared UI kit for the member app (UI-SPEC "Surface A: In-House Component Contract").
// Every colour, size and radius comes from tokens. No component reads data or calls the API.
import {
  ActivityIndicator,
  Pressable,
  Text as RNText,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { colors, radius, space, type TypeRole, type } from "../theme/tokens";

/** Text scales with the phone's font setting up to 1.3 (chips, tabs and the cart bar use 1.15). */
export const MAX_FONT_SCALE = 1.3;

export type TextRole = TypeRole;

export interface UiTextProps extends Omit<TextProps, "role"> {
  role?: TextRole;
  muted?: boolean;
  /** Overrides the 1.3 default, for example 1.15 for tab labels, chips and the cart bar. */
  maxScale?: number;
  color?: string;
}

export function Text({
  role = "body",
  muted = false,
  maxScale = MAX_FONT_SCALE,
  color,
  style,
  children,
  ...rest
}: UiTextProps) {
  const textStyle: TextStyle = {
    ...type[role],
    color: color ?? (muted ? colors.muted : colors.ink),
  };
  return (
    <RNText
      {...rest}
      allowFontScaling
      maxFontSizeMultiplier={maxScale}
      style={[textStyle, style]}
    >
      {children}
    </RNText>
  );
}

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outlineAccent"
  | "destructiveOutline"
  | "destructive"
  | "text";

export interface ButtonProps {
  variant?: ButtonVariant;
  label: string;
  /** The "-ing" form of the label, shown while pending (for example "Logging in"). */
  pendingLabel?: string;
  pending?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

const BUTTON_HEIGHT = 52;

const buttonLook: Record<
  ButtonVariant,
  { background: string; border?: string; text: string; ripple: string }
> = {
  primary: { background: colors.accent, text: colors.white, ripple: colors.accentPressed },
  secondary: { background: colors.card, border: colors.fieldBorder, text: colors.ink, ripple: colors.hairline },
  outlineAccent: { background: colors.card, border: colors.accent, text: colors.accent, ripple: colors.accentTint },
  destructiveOutline: {
    background: colors.card,
    border: colors.destructive,
    text: colors.destructive,
    ripple: colors.destructiveTint,
  },
  destructive: { background: colors.destructive, text: colors.white, ripple: "#7f1d1d" },
  text: { background: "transparent", text: colors.accent, ripple: colors.accentTint },
};

export function Button({
  variant = "primary",
  label,
  pendingLabel,
  pending = false,
  disabled = false,
  accessibilityLabel,
  onPress,
  style,
}: ButtonProps) {
  const look = buttonLook[variant];
  const inactive = disabled || pending;
  const shownLabel = pending ? (pendingLabel ?? label) : label;
  const spokenLabel = pending ? (pendingLabel ?? label) : (accessibilityLabel ?? label);
  const filled = look.background !== "transparent" && !look.border;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spokenLabel}
      accessibilityState={{ disabled: inactive, busy: pending }}
      disabled={inactive}
      onPress={onPress}
      android_ripple={{ color: look.ripple }}
      hitSlop={4}
      style={({ pressed }) => [
        {
          minHeight: BUTTON_HEIGHT,
          height: BUTTON_HEIGHT,
          borderRadius: radius.md,
          backgroundColor: look.background,
          borderWidth: look.border ? 1.5 : 0,
          borderColor: look.border,
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "row",
          paddingHorizontal: space.md,
          opacity: disabled && !pending ? 0.4 : pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      {pending ? (
        <ActivityIndicator
          color={filled ? colors.white : look.text}
          style={{ marginRight: space.sm }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      ) : null}
      <Text role="bodyStrong" color={look.text} numberOfLines={1}>
        {shownLabel}
      </Text>
    </Pressable>
  );
}
