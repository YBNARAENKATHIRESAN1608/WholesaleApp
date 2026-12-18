import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { getSavedToken } from "../../src/api/requests";
import { MESSAGES, SignInError, useAuth } from "../../src/auth/AuthProvider";
import { Button, Callout, PasswordField, Text, TextField } from "../../src/components/ui";
import { colors, radius, space } from "../../src/theme/tokens";

export default function LoginScreen() {
  const { signIn, notice } = useAuth();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // "Log in now" on Request status hands the chosen username over, so only the password is typed.
  const { username: usernameParam } = useLocalSearchParams<{ username?: string }>();
  const passwordInput = useRef<TextInputInstance | null>(null);
  const [hasRequest, setHasRequest] = useState(false);
  const [username, setUsername] = useState(usernameParam ?? "");
  const [password, setPassword] = useState("");
  const [usernameError, setUsernameError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (usernameParam) setUsername(usernameParam);
  }, [usernameParam]);

  // A request token on this phone means a request is waiting; read again whenever Login comes back in front.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void getSavedToken().then((token) => {
        if (active) setHasRequest(token !== null);
      });
      return () => {
        active = false;
      };
    }, []),
  );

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
      // An account that is not active yet and a request on this phone: show where the request stands.
      if (error instanceof SignInError && error.message === MESSAGES.notActive && (await getSavedToken())) {
        router.push("/request-status");
      }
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

        {hasRequest ? (
          <Callout
            tone="warning"
            action={<Button variant="text" label="Check request status" onPress={() => router.push("/request-status")} />}
          >
            You have an account request waiting.
          </Callout>
        ) : null}

        <TextField
          label="Username"
          value={username}
          onChangeText={setUsername}
          error={usernameError}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          returnKeyType="next"
          onSubmitEditing={() => passwordInput.current?.focus?.()}
        />
        <PasswordField
          label="Password"
          value={password}
          onChangeText={setPassword}
          error={passwordError}
          inputRef={passwordInput}
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
        <Button label="Log in" pendingLabel="Logging in…" pending={pending} onPress={() => void submit()} />

        <View style={{ gap: space.sm, marginTop: space.sm }}>
          <Text role="small" muted style={{ textAlign: "center" }}>
            New shop? Ask for an account here.
          </Text>
          <Button variant="outlineAccent" label="Request an account" onPress={() => router.push("/request-account")} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
