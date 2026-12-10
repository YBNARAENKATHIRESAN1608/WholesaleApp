import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SignInError, useAuth } from "../../src/auth/AuthProvider";
import { Button, Callout, PasswordField, Text, TextField } from "../../src/components/ui";
import { colors, radius, space } from "../../src/theme/tokens";

export default function LoginScreen() {
  const { signIn, notice } = useAuth();
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [usernameError, setUsernameError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    if (pending) return;
    const missingUsername = username.trim() === "";
    const missingPassword = password === "";
    setUsernameError(missingUsername ? "Enter username." : undefined);
    setPasswordError(missingPassword ? "Enter password." : undefined);
    setFormError(null);
    if (missingUsername || missingPassword) return;

    setPending(true);
    try {
      await signIn(username, password);
    } catch (error) {
      // One neutral message for a wrong username or password: never say which one (T-03-66).
      setFormError(error instanceof SignInError ? error.message : "Something went wrong. Try again.");
      setPassword(""); // the password is cleared, the username is kept
    } finally {
      setPending(false);
    }
  }

  // A form error from this attempt wins; otherwise show why the last session ended.
  const message = formError ?? notice;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.cream }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top + 64,
          paddingBottom: insets.bottom + space.lg,
          paddingHorizontal: space.md,
          gap: space.md,
        }}
      >
        <View style={{ alignItems: "center", gap: space.sm, marginBottom: space.md }}>
          <LinearGradient
            colors={[...colors.headerGradient]}
            locations={[...colors.headerGradientLocations]}
            style={{
              width: 64,
              height: 64,
              borderRadius: radius.lg,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Ionicons name="cart" size={32} color={colors.white} />
            </View>
          </LinearGradient>
          <Text role="display" accessibilityRole="header">
            Wholesale
          </Text>
          <Text role="body" muted>
            Order in bulk from your phone.
          </Text>
        </View>

        {message ? <Callout tone={formError ? "error" : "info"}>{message}</Callout> : null}

        <TextField
          label="Username"
          value={username}
          onChangeText={setUsername}
          error={usernameError}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
        />
        <PasswordField
          label="Password"
          value={password}
          onChangeText={setPassword}
          error={passwordError}
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
        <Button label="Log in" pendingLabel="Logging in…" pending={pending} onPress={() => void submit()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
