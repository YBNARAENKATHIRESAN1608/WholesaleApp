// Shared UI kit for the member app (UI-SPEC "Surface A: In-House Component Contract").
// Every colour, size and radius comes from tokens. No component reads data or calls the API.
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Pressable,
  Text as RNText,
  TextInput,
  View,
  type AccessibilityState,
  type TextInputInstance,
  type TextInputProps,
  type ViewInstance,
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
  /** A decorative icon before the label (hidden from TalkBack; the label carries the meaning). */
  icon?: IconName;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  /** The button's view, for moving accessibility focus to it (ConfirmSheet). */
  buttonRef?: Ref<ViewInstance>;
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
  icon,
  onPress,
  style,
  buttonRef,
}: ButtonProps) {
  const look = buttonLook[variant];
  const inactive = disabled || pending;
  const shownLabel = pending ? (pendingLabel ?? label) : label;
  const spokenLabel = pending ? (pendingLabel ?? label) : (accessibilityLabel ?? label);
  const filled = look.background !== "transparent" && !look.border;

  return (
    <Pressable
      ref={buttonRef}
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
      ) : icon ? (
        <DecorativeIcon name={icon} size={20} color={look.text} />
      ) : null}
      <Text role="bodyStrong" color={look.text} numberOfLines={1} style={icon && !pending ? { marginLeft: space.sm } : undefined}>
        {shownLabel}
      </Text>
    </Pressable>
  );
}

type IconName = ComponentProps<typeof Ionicons>["name"];

/** A decorative icon: hidden from TalkBack, the text beside it carries the meaning. */
function DecorativeIcon({ name, size, color, testID }: { name: IconName; size: number; color: string; testID?: string }) {
  return (
    <View testID={testID}>
      <Ionicons
        name={name}
        size={size}
        color={color}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Text fields

export interface TextFieldProps extends Omit<TextInputProps, "style" | "value" | "onChangeText"> {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  hint?: string;
  error?: string;
  required?: boolean;
  multiline?: boolean;
  maxLength?: number;
  /** A trailing control inside the field (used by PasswordField). */
  right?: ReactNode;
  /** The input itself, so a form can move focus to the next field when Next is pressed. */
  inputRef?: Ref<TextInputInstance>;
}

// React Native's AccessibilityState has no "invalid" key, but TalkBack and VoiceOver read it.
type FieldAccessibilityState = AccessibilityState & { invalid?: boolean };

export function TextField({
  label,
  value,
  onChangeText,
  hint,
  error,
  required = false,
  multiline = false,
  maxLength,
  right,
  inputRef,
  onFocus,
  onBlur,
  ...inputProps
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  const state: FieldAccessibilityState = error ? { invalid: true } : {};
  const borderColor = error ? colors.destructive : focused ? colors.accent : colors.fieldBorder;

  return (
    <View style={{ gap: space.xs }}>
      <View style={{ flexDirection: "row" }}>
        <Text role="label">{label}</Text>
        {required ? (
          <Text
            role="label"
            color={colors.destructive}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {" *"}
          </Text>
        ) : null}
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: multiline ? "flex-start" : "center",
          minHeight: 52,
          backgroundColor: colors.card,
          borderRadius: radius.md,
          borderWidth: focused ? 2 : 1.5,
          borderColor,
          paddingHorizontal: space.md - (focused ? 0.5 : 0),
        }}
      >
        <TextInput
          {...inputProps}
          ref={inputRef}
          value={value}
          onChangeText={onChangeText}
          multiline={multiline}
          maxLength={maxLength}
          maxFontSizeMultiplier={MAX_FONT_SCALE}
          placeholderTextColor={colors.placeholder}
          accessibilityLabel={required ? `${label}, required` : label}
          accessibilityHint={hint}
          accessibilityState={state as AccessibilityState}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={{
            flex: 1,
            ...type.body,
            color: colors.ink,
            minHeight: 48,
            paddingVertical: multiline ? space.sm : 0,
            textAlignVertical: multiline ? "top" : "center",
          }}
        />
        {right}
      </View>
      {error ? (
        <View
          accessibilityLiveRegion="polite"
          style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}
        >
          <DecorativeIcon testID="field-error-icon" name="alert-circle" size={18} color={colors.destructive} />
          <Text role="small" color={colors.destructive} style={{ flex: 1 }}>
            {error}
          </Text>
        </View>
      ) : hint ? (
        <Text role="small" muted>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

export type PasswordFieldProps = Omit<TextFieldProps, "right" | "secureTextEntry">;

export function PasswordField(props: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      secureTextEntry={!visible}
      autoCapitalize="none"
      autoCorrect={false}
      right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={visible ? "Hide password" : "Show password"}
          onPress={() => setVisible((v) => !v)}
          android_ripple={{ color: colors.hairline, borderless: true, radius: 24 }}
          style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center", marginRight: -space.sm }}
        >
          <DecorativeIcon name={visible ? "eye-off-outline" : "eye-outline"} size={24} color={colors.muted} />
        </Pressable>
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Callout

export type CalloutTone = "info" | "success" | "warning" | "error";

const calloutLook: Record<CalloutTone, { background: string; text: string; icon: string; name: IconName }> = {
  info: { background: colors.infoBackground, text: colors.ink, icon: colors.infoIcon, name: "information-circle" },
  success: { background: colors.successBackground, text: colors.successText, icon: colors.successText, name: "checkmark-circle" },
  warning: { background: colors.warningBackground, text: colors.warningText, icon: colors.warningText, name: "warning" },
  error: { background: colors.destructiveTint, text: colors.destructive, icon: colors.destructive, name: "alert-circle" },
};

export interface CalloutProps {
  tone: CalloutTone;
  children: ReactNode;
  action?: ReactNode;
}

export function Callout({ tone, children, action }: CalloutProps) {
  const look = calloutLook[tone];
  return (
    <View
      testID="callout"
      accessibilityRole={tone === "error" ? "alert" : undefined}
      accessibilityLiveRegion={tone === "error" ? "assertive" : "polite"}
      style={{
        flexDirection: "row",
        gap: space.sm,
        backgroundColor: look.background,
        borderRadius: radius.md,
        padding: space.md,
      }}
    >
      <DecorativeIcon name={look.name} size={22} color={look.icon} />
      <View style={{ flex: 1, gap: space.sm, alignItems: "flex-start" }}>
        <Text role="body" color={look.text}>
          {children}
        </Text>
        {action}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Screen header and rows

export interface ScreenHeaderProps {
  title: string;
  /** The previous screen's name, spoken as "Back to {backLabel}". */
  backLabel?: string;
  onBack?: () => void;
  right?: ReactNode;
}

export function ScreenHeader({ title, backLabel, onBack, right }: ScreenHeaderProps) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: 56,
        paddingHorizontal: space.sm,
        backgroundColor: colors.cream,
      }}
    >
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={backLabel ? `Back to ${backLabel}` : "Back"}
          onPress={onBack}
          android_ripple={{ color: colors.hairline, borderless: true, radius: 24 }}
          style={({ pressed }) => ({
            width: 48,
            height: 48,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <DecorativeIcon name="arrow-back" size={24} color={colors.ink} />
        </Pressable>
      ) : (
        <View style={{ width: space.sm }} />
      )}
      <Text role="heading" accessibilityRole="header" numberOfLines={1} ellipsizeMode="tail" style={{ flex: 1 }}>
        {title}
      </Text>
      {right}
    </View>
  );
}

export interface KeyValueRowProps {
  label: string;
  value: string;
}

export function KeyValueRow({ label, value }: KeyValueRowProps) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: space.md,
        paddingVertical: space.sm,
        borderBottomWidth: 1,
        borderBottomColor: colors.hairline,
      }}
    >
      <Text role="body" muted>
        {label}
      </Text>
      <Text role="bodyStrong" style={{ flexShrink: 1, textAlign: "right" }}>
        {value}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Empty, error and loading states

function StatePanel({ icon, title, body, action }: { icon: IconName; title: string; body: string; action?: ReactNode }) {
  return (
    <View style={{ alignItems: "center", paddingTop: space.xxl, paddingHorizontal: space.lg, gap: space.md }}>
      <View
        testID="empty-state-icon"
        style={{
          width: 64,
          height: 64,
          borderRadius: radius.pill,
          backgroundColor: colors.peach,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Ionicons
          name={icon}
          size={32}
          color={colors.accentPressed}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      </View>
      <Text role="heading" style={{ textAlign: "center" }}>
        {title}
      </Text>
      <Text role="body" muted style={{ textAlign: "center" }}>
        {body}
      </Text>
      {action ? <View style={{ alignSelf: "stretch" }}>{action}</View> : null}
    </View>
  );
}

export interface EmptyStateProps {
  icon: IconName;
  title: string;
  body: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, body, action }: EmptyStateProps) {
  return <StatePanel icon={icon} title={title} body={body} action={action} />;
}

export interface ErrorStateProps {
  /** What failed to load, for example "your orders". */
  things: string;
  onRetry: () => void;
  /** A heading of its own, for a screen that checks something instead of loading it. */
  title?: string;
}

export function ErrorState({ things, onRetry, title }: ErrorStateProps) {
  return (
    <StatePanel
      icon="cloud-offline-outline"
      title={title ?? `We could not load ${things}`}
      body="Check your internet connection and try again."
      action={<Button label="Try loading again" onPress={onRetry} />}
    />
  );
}

export interface SkeletonProps {
  rows?: number;
}

export function Skeleton({ rows = 5 }: SkeletonProps) {
  // Unknown until the phone answers; show the static blocks until then so nothing flashes.
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled().then((on) => {
      if (active) setReduceMotion(on);
    });
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const animate = reduceMotion === false;
  useEffect(() => {
    if (!animate) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.5, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [animate, pulse]);

  const blocks = Array.from({ length: rows }, (_, index) => (
    <View
      key={index}
      testID="skeleton-row"
      style={{ height: 72, borderRadius: radius.md, backgroundColor: colors.skeleton }}
    />
  ));

  return (
    <View
      accessible
      accessibilityLabel="Loading"
      accessibilityLiveRegion="polite"
      importantForAccessibility="yes"
    >
      {animate ? (
        <Animated.View testID="skeleton-animated" style={{ gap: space.md, opacity: pulse }}>
          {blocks}
        </Animated.View>
      ) : (
        <View testID={reduceMotion === null ? "skeleton-pending" : "skeleton-static"} style={{ gap: space.md }}>
          {blocks}
        </View>
      )}
    </View>
  );
}
