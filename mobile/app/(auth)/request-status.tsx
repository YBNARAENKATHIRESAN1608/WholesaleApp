// Request status (UI-SPEC A4, AUTH-08, D-13). Shown for the status token saved on this phone. It asks
// the server on open, every 60 seconds while this screen is in front, and on "Check status again".
// Nothing here grants access: "Log in now" only opens Login once the shop has accepted the request.
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { clearRequest, fetchRequestStatus, getSavedForm } from "../../src/api/requests";
import { Button, EmptyState, ErrorState, Skeleton, Text } from "../../src/components/ui";
import { chip, colors, radius, space } from "../../src/theme/tokens";

/** How often the screen asks again while it is in front. */
export const POLL_MS = 60_000;

type ViewState =
  | { kind: "loading" }
  | { kind: "pending" }
  | { kind: "approved" }
  | { kind: "rejected"; reason: string | null }
  | { kind: "unknown" }
  | { kind: "error" };

type IconName = ComponentProps<typeof Ionicons>["name"];

/** The 64dp icon circle above the heading. The icon is decoration: the heading carries the meaning. */
function StatusIcon({ name, color, background }: { name: IconName; color: string; background: string }) {
  return (
    <View
      testID="status-icon"
      style={{
        width: 64,
        height: 64,
        borderRadius: radius.pill,
        backgroundColor: background,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Ionicons
        name={name}
        size={32}
        color={color}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </View>
  );
}

/** The warning-tone "Pending" chip: icon plus word, never colour alone. */
function PendingChip() {
  return (
    <View
      testID="request-chip"
      accessible
      accessibilityLabel="Pending"
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "center",
        gap: space.xs,
        borderRadius: radius.pill,
        paddingVertical: space.xs,
        paddingHorizontal: space.sm,
        backgroundColor: chip.paymentPending.background,
      }}
    >
      <Ionicons
        name="time-outline"
        size={16}
        color={chip.paymentPending.text}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <Text role="label" maxScale={1.15} color={chip.paymentPending.text}>
        Pending
      </Text>
    </View>
  );
}

export default function RequestStatusScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const [checking, setChecking] = useState(false);
  const viewRef = useRef<ViewState>(view);
  const routerRef = useRef(router);
  routerRef.current = router;

  const show = useCallback((next: ViewState) => {
    viewRef.current = next;
    setView(next);
  }, []);

  /** Ask the server. `quiet` is the 60-second poll: it never replaces good content with an error. */
  const check = useCallback(
    async (quiet: boolean) => {
      const kind = viewRef.current.kind;
      if (quiet && (kind === "approved" || kind === "rejected" || kind === "unknown")) return; // nothing can change
      setChecking(true);
      try {
        const result = await fetchRequestStatus();
        if (result === "no-token") {
          routerRef.current.replace("/login");
        } else if (result === "unknown") {
          show({ kind: "unknown" });
        } else if (result.status === "pending") {
          show({ kind: "pending" });
        } else if (result.status === "approved") {
          show({ kind: "approved" });
        } else {
          show({ kind: "rejected", reason: result.reason });
        }
      } catch {
        const current = viewRef.current.kind;
        if (!quiet || current === "loading" || current === "error") show({ kind: "error" });
      } finally {
        setChecking(false);
      }
    },
    [show],
  );

  // Open, then every 60 seconds, only while this screen is in front (T-03-85).
  useFocusEffect(
    useCallback(() => {
      void check(false);
      const timer = setInterval(() => void check(true), POLL_MS);
      return () => clearInterval(timer);
    }, [check]),
  );

  const toLogin = () => router.dismissTo("/login");

  async function logInNow() {
    // The username goes to Login so the shop only types the password; then the token is forgotten.
    const saved = await getSavedForm();
    await clearRequest();
    router.dismissTo(saved?.username ? { pathname: "/login", params: { username: saved.username } } : "/login");
  }

  async function requestAgain() {
    await clearRequest(); // the server no longer knows this token
    router.replace("/request-account");
  }

  const checkAgain = (
    <Button
      label="Check status again"
      pendingLabel="Checking…"
      pending={checking}
      onPress={() => void check(false)}
    />
  );
  const backToLogin = <Button variant="text" label="Back to log in" onPress={toLogin} />;

  let content: ReactNode;
  switch (view.kind) {
    case "loading":
      content = <Skeleton rows={2} />;
      break;
    case "pending":
      content = (
        <View style={{ alignItems: "center", gap: space.md }}>
          <StatusIcon name="time-outline" color={colors.warningText} background={colors.warningBackground} />
          <Text role="heading" accessibilityRole="header" style={{ textAlign: "center" }}>
            Request sent
          </Text>
          <Text role="body" muted style={{ textAlign: "center" }}>
            The shop owner is checking your request. You will get an e-mail when it is accepted. You can close the app
            and come back later.
          </Text>
          <PendingChip />
          <View style={{ alignSelf: "stretch", gap: space.sm }}>
            {checkAgain}
            {backToLogin}
          </View>
        </View>
      );
      break;
    case "approved":
      content = (
        <View style={{ alignItems: "center", gap: space.md }}>
          <StatusIcon name="checkmark-circle" color={colors.successText} background={colors.successBackground} />
          <Text role="heading" accessibilityRole="header" style={{ textAlign: "center" }}>
            Your account is ready
          </Text>
          <Text role="body" muted style={{ textAlign: "center" }}>
            You can now log in with the username and password you chose.
          </Text>
          <View style={{ alignSelf: "stretch" }}>
            <Button label="Log in now" onPress={() => void logInNow()} />
          </View>
        </View>
      );
      break;
    case "rejected":
      content = (
        <View style={{ alignItems: "center", gap: space.md }}>
          <StatusIcon name="close-circle" color={colors.destructive} background={colors.destructiveTint} />
          <Text role="heading" accessibilityRole="header" style={{ textAlign: "center" }}>
            Request not accepted
          </Text>
          <View
            testID="reason-card"
            style={{
              alignSelf: "stretch",
              gap: space.xs,
              padding: space.md,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: colors.hairline,
              backgroundColor: colors.card,
            }}
          >
            <Text role="label" muted>
              Reason from the shop
            </Text>
            <Text role="body">{view.reason ?? "No reason was given."}</Text>
          </View>
          <View style={{ alignSelf: "stretch", gap: space.sm }}>
            <Button
              label="Apply again"
              onPress={() => router.replace({ pathname: "/request-account", params: { prefill: "1" } })}
            />
            {backToLogin}
          </View>
        </View>
      );
      break;
    case "unknown":
      content = (
        <EmptyState
          icon="help-circle-outline"
          title="We could not find your request"
          body="Please send a new request."
          action={<Button label="Request an account" onPress={() => void requestAgain()} />}
        />
      );
      break;
    case "error":
      content = (
        <ErrorState
          things="your request"
          title="We could not check your request"
          onRetry={() => void check(false)}
        />
      );
      break;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream }}>
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top + space.xl,
          paddingBottom: insets.bottom + space.lg,
          paddingHorizontal: space.md,
        }}
      >
        {/* Live region: TalkBack reads the new state when the answer changes. */}
        <View accessibilityLiveRegion="polite">{content}</View>
      </ScrollView>
    </View>
  );
}
