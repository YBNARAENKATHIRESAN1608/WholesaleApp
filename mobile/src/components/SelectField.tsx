// A field that looks like TextField and picks one value from a list (UI-SPEC "SelectField" and
// "OptionSheet"). Tapping it opens a bottom sheet with one 48dp row per option, and a search box when
// there are more than 12 options. Android back and a tap outside the sheet close it without choosing.
import { Ionicons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
  useWindowDimensions,
  type AccessibilityState,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, radius, space, type } from "../theme/tokens";
import { MAX_FONT_SCALE, Text } from "./ui";

export interface SelectOption {
  value: string;
  label: string;
}

/** The search box appears only when the list is longer than this. */
export const SEARCH_THRESHOLD = 12;
const ROW_HEIGHT = 48;

export interface OptionSheetProps {
  visible: boolean;
  title: string;
  options: readonly SelectOption[];
  selected: string;
  onSelect: (value: string) => void;
  onClose: () => void;
  /** Spoken name of the search box, for example "Search states". */
  searchLabel?: string;
}

export function OptionSheet({
  visible,
  title,
  options,
  selected,
  onSelect,
  onClose,
  searchLabel = "Search",
}: OptionSheetProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState("");
  const searchable = options.length > SEARCH_THRESHOLD;

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!searchable || needle === "") return options;
    return options.filter((option) => option.label.toLowerCase().includes(needle));
  }, [options, query, searchable]);

  const close = () => {
    setQuery("");
    onClose();
  };
  const choose = (value: string) => {
    setQuery("");
    onSelect(value);
  };

  return (
    <Modal
      testID="option-modal"
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={close}
    >
      <KeyboardAvoidingView
        style={{ flex: 1, justifyContent: "flex-end" }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable
          testID="option-scrim"
          accessible={false}
          importantForAccessibility="no"
          onPress={close}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.scrim }}
        />
        <View
          testID="option-sheet"
          accessibilityViewIsModal
          style={{
            maxHeight: height * 0.7,
            backgroundColor: colors.white,
            borderTopLeftRadius: radius.lg,
            borderTopRightRadius: radius.lg,
            paddingTop: space.md,
            paddingBottom: space.sm + insets.bottom,
            gap: space.sm,
          }}
        >
          <Text role="heading" accessibilityRole="header" style={{ paddingHorizontal: space.md }}>
            {title}
          </Text>
          {searchable ? (
            <View style={{ paddingHorizontal: space.md }}>
              <TextInput
                value={query}
                onChangeText={setQuery}
                accessibilityLabel={searchLabel}
                placeholder={searchLabel}
                placeholderTextColor={colors.placeholder}
                autoCapitalize="none"
                autoCorrect={false}
                maxFontSizeMultiplier={MAX_FONT_SCALE}
                style={{
                  ...type.body,
                  color: colors.ink,
                  minHeight: 48,
                  borderWidth: 1.5,
                  borderColor: colors.fieldBorder,
                  borderRadius: radius.md,
                  paddingHorizontal: space.md,
                }}
              />
            </View>
          ) : null}
          <ScrollView keyboardShouldPersistTaps="handled">
            {shown.length === 0 ? (
              <Text role="body" muted style={{ paddingHorizontal: space.md, paddingVertical: space.sm }}>
                Nothing matches. Try a different word.
              </Text>
            ) : (
              shown.map((option) => {
                const isSelected = option.value === selected;
                const state: AccessibilityState = { checked: isSelected };
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="radio"
                    accessibilityLabel={option.label}
                    accessibilityState={state}
                    onPress={() => choose(option.value)}
                    android_ripple={{ color: colors.hairline }}
                    style={{
                      minHeight: ROW_HEIGHT,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: space.sm,
                      paddingHorizontal: space.md,
                      paddingVertical: space.sm,
                      backgroundColor: isSelected ? colors.accentTint : "transparent",
                    }}
                  >
                    <Text role={isSelected ? "bodyStrong" : "body"} style={{ flex: 1 }}>
                      {option.label}
                    </Text>
                    {isSelected ? (
                      <Ionicons
                        name="checkmark"
                        size={22}
                        color={colors.accent}
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                      />
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface SelectFieldProps {
  label: string;
  /** The chosen option's value, or "" when nothing is chosen. */
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  /** Shown while nothing is chosen, for example "Choose state". */
  placeholder: string;
  error?: string;
  required?: boolean;
  /** Spoken name of the sheet's search box. */
  searchLabel?: string;
  /** Runs after the sheet closes with a choice (a form can move focus to the next field). */
  onChosen?: () => void;
}

export function SelectField({
  label,
  value,
  options,
  onChange,
  placeholder,
  error,
  required = false,
  searchLabel,
  onChosen,
}: SelectFieldProps) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((option) => option.value === value);
  const borderColor = error ? colors.destructive : open ? colors.accent : colors.fieldBorder;
  const state: AccessibilityState & { invalid?: boolean } = error ? { invalid: true, expanded: open } : { expanded: open };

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
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={required ? `${label}, required` : label}
        accessibilityValue={{ text: chosen ? chosen.label : placeholder }}
        accessibilityState={state as AccessibilityState}
        onPress={() => setOpen(true)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: 52,
          backgroundColor: colors.card,
          borderRadius: radius.md,
          borderWidth: open ? 2 : 1.5,
          borderColor,
          paddingHorizontal: space.md,
          gap: space.sm,
        }}
      >
        <Text role="body" color={chosen ? colors.ink : colors.placeholder} style={{ flex: 1 }}>
          {chosen ? chosen.label : placeholder}
        </Text>
        <Ionicons
          name="chevron-down"
          size={22}
          color={colors.muted}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      </Pressable>
      {error ? (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
          <Ionicons
            name="alert-circle"
            size={18}
            color={colors.destructive}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
          <Text role="small" color={colors.destructive} style={{ flex: 1 }}>
            {error}
          </Text>
        </View>
      ) : null}
      <OptionSheet
        visible={open}
        title={placeholder}
        options={options}
        selected={value}
        searchLabel={searchLabel}
        onSelect={(next) => {
          setOpen(false);
          onChange(next);
          onChosen?.();
        }}
        onClose={() => setOpen(false)}
      />
    </View>
  );
}
