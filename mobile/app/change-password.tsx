import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "../src/auth/AuthProvider";
import { useToast } from "../src/components/Toast";
import { Button, Callout, PasswordField, ScreenHeader, Text } from "../src/components/ui";
import { ApiError, apiFetch, COPY as API_COPY, errorMessage } from "../src/lib/api";
import { colors, space } from "../src/theme/tokens";

const MIN_LENGTH = 10;
const MAX_BYTES = 72; // the API limit is 72 bytes (bcrypt)

const COPY = {
  tooShort: "At least 10 characters.",
  tooLong: "That password is too long. Use 72 characters or fewer.",
  confirmRequired: "Enter your new password again.",
  mismatch: "The two passwords do not match.",
  same: "Choose a password different from your temporary one.",
  weak: "That password is too easy to guess. Add more letters, numbers or symbols.",
  badLength: "Choose a password of 10 to 72 characters.",
  authDown: "The sign-in service is not responding. Nothing was changed. Try again in a minute.",
  saveFailed: "We could not save your changes. Nothing was changed. Try again in a moment.",
  success: "Password changed. You are all set.",
} as const;

/** Length in UTF-8 bytes, as the API counts it (Hermes has no guaranteed TextEncoder). */
function byteLength(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Map the documented POST /me/password failures to the shop's wording. */
function messageFor(error: unknown, forced: boolean): string {
  if (!(error instanceof ApiError)) return COPY.saveFailed;
  if (error.status === 403 && error.code === "invalid_current_password") {
    return forced
      ? "The temporary password is not right. Check it and try again."
      : "Your current password is not right. Check it and try again.";
  }
  if (error.status === 422 && error.code === "password_unchanged") return COPY.same;
  if (error.status === 422 && error.code === "weak_password") return COPY.weak;
  if (error.status === 422) return COPY.badLength;
  if (error.status === 502) return COPY.authDown;
  return errorMessage(error) === API_COPY.generic ? COPY.saveFailed : errorMessage(error);
}

function ChecklistItem({ met, children }: { met: boolean; children: string }) {
  return (
    <View
      accessible
      accessibilityLabel={`${children}, ${met ? "done" : "not yet"}`}
      style={{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 28 }}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Ionicons
          name={met ? "checkmark-circle" : "ellipse-outline"}
          size={20}
          color={met ? colors.successText : colors.muted}
        />
      </View>
      <Text role="small" color={met ? colors.successText : colors.muted}>
        {children}
      </Text>
    </View>
  );
}

export default function ChangePasswordScreen() {
  const { status, recheck, signOut } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // Decided once on arrival: after a successful forced change the status turns to "member" while
  // this screen is still closing, and it must not flip into the voluntary layout.
  const [forced] = useState(status === "needs-password-change");

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ current?: string; next?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  // Forced screen: the Android back button does nothing; "Log out of the app" is the only exit.
  useEffect(() => {
    if (!forced) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, [forced]);

  const tooLong = byteLength(next) > MAX_BYTES;

  function validate() {
    const found: { current?: string; next?: string; confirm?: string } = {};
    if (current === "") {
      found.current = forced ? "Enter your temporary password." : "Enter your current password.";
    }
    if (Array.from(next).length < MIN_LENGTH) found.next = COPY.tooShort;
    else if (tooLong) found.next = COPY.tooLong;
    else if (next === current && current !== "") found.next = COPY.same;
    if (confirm === "") found.confirm = COPY.confirmRequired;
    else if (confirm !== next) found.confirm = COPY.mismatch;
    return found;
  }

  async function submit() {
    if (pending) return;
    setFormError(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setPending(true);
    try {
      await apiFetch("/me/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: current, new_password: next }),
      });
    } catch (error) {
      setFormError(messageFor(error, forced));
      // Never leave passwords in the form after a failure.
      setCurrent("");
      setNext("");
      setConfirm("");
      setPending(false);
      return;
    }
    toast.show(COPY.success, { tone: "success" });
    if (forced) {
      // The flag is cleared on the server: open Home only once the server agrees this is a member.
      // Otherwise recheck has already moved the app to the right place (Login with a notice).
      if (await recheck()) router.replace("/");
    } else {
      router.back();
    }
    setPending(false);
  }

  async function logOut() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await signOut();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.cream }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      {forced ? (
        <View style={{ height: insets.top }} />
      ) : (
        <View style={{ paddingTop: insets.top }}>
          <ScreenHeader title="Change password" backLabel="Account" onBack={() => router.back()} />
        </View>
      )}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: space.md,
          paddingBottom: insets.bottom + space.lg,
          gap: space.md,
        }}
      >
        {forced ? (
          <View style={{ gap: space.sm, marginTop: space.md }}>
            <Text role="display" accessibilityRole="header">
              Set your password
            </Text>
            <Text role="body">
              This is your first login. Choose a password only you know. The temporary one stops working.
            </Text>
          </View>
        ) : (
          <View style={{ gap: space.sm }}>
            <Text role="heading" accessibilityRole="header">
              Choose a new password
            </Text>
            <Text role="body">Pick a password that only you know.</Text>
          </View>
        )}

        {formError ? <Callout tone="error">{formError}</Callout> : null}

        <PasswordField
          label={forced ? "Current (temporary) password" : "Current password"}
          value={current}
          onChangeText={setCurrent}
          error={errors.current}
          required
          autoComplete="current-password"
          textContentType="password"
        />
        <PasswordField
          label="New password"
          value={next}
          onChangeText={setNext}
          error={errors.next}
          hint={tooLong && !errors.next ? COPY.tooLong : undefined}
          required
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <View accessibilityLiveRegion="polite" style={{ gap: space.xs }}>
          <ChecklistItem met={Array.from(next).length >= MIN_LENGTH}>At least 10 characters</ChecklistItem>
          <ChecklistItem met={next.length > 0 && next !== current}>
            Different from your temporary password
          </ChecklistItem>
        </View>
        <PasswordField
          label="Confirm new password"
          value={confirm}
          onChangeText={setConfirm}
          error={errors.confirm}
          required
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />

        <Button
          label="Save new password"
          pendingLabel="Saving…"
          pending={pending}
          onPress={() => void submit()}
        />
        {forced ? (
          <Button
            variant="secondary"
            label="Log out of the app"
            pendingLabel="Logging out…"
            pending={loggingOut}
            onPress={() => void logOut()}
          />
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
