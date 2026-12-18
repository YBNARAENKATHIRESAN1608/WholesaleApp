// Bottom confirmation sheet (UI-SPEC "ConfirmSheet", D-09). Used before an action that cannot be
// undone. The safe button comes first and takes accessibility focus; Android back and a tap on the
// scrim choose the safe option. While the action is on its way both buttons are disabled and back
// and the scrim do nothing (T-03-80).
import { useEffect, useRef } from "react";
import { AccessibilityInfo, Modal, Pressable, View, type ViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, radius, space } from "../theme/tokens";
import { Button, Text } from "./ui";

export interface ConfirmSheetProps {
  visible: boolean;
  title: string;
  body: string;
  /** The harmless choice, for example "Keep order". Shown first. */
  safeLabel: string;
  /** The choice that does the thing, for example "Cancel order". Shown second, in red. */
  destructiveLabel: string;
  /** The "-ing" form of the destructive label while the action runs. */
  pendingLabel?: string;
  pending: boolean;
  onSafe: () => void;
  onDestructive: () => void;
}

/** Long enough for the slide-in to finish, so TalkBack lands on the button and not on the screen behind. */
const FOCUS_DELAY_MS = 300;

export function ConfirmSheet({
  visible,
  title,
  body,
  safeLabel,
  destructiveLabel,
  pendingLabel,
  pending,
  onSafe,
  onDestructive,
}: ConfirmSheetProps) {
  const insets = useSafeAreaInsets();
  const safeRef = useRef<ViewInstance>(null);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      if (safeRef.current) AccessibilityInfo.sendAccessibilityEvent(safeRef.current, "focus");
    }, FOCUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [visible]);

  const choose = () => {
    if (!pending) onSafe();
  };

  return (
    <Modal
      testID="confirm-modal"
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={choose}
    >
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <Pressable
          testID="confirm-scrim"
          accessible={false}
          importantForAccessibility="no"
          onPress={choose}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.scrim }}
        />
        <View
          testID="confirm-sheet"
          accessibilityViewIsModal
          style={{
            backgroundColor: colors.white,
            borderTopLeftRadius: radius.lg,
            borderTopRightRadius: radius.lg,
            padding: space.md,
            paddingBottom: space.md + insets.bottom,
            gap: space.md,
          }}
        >
          <Text role="heading" accessibilityRole="header">
            {title}
          </Text>
          <Text role="body" muted>
            {body}
          </Text>
          <View style={{ gap: space.sm }}>
            <Button buttonRef={safeRef} variant="secondary" label={safeLabel} disabled={pending} onPress={onSafe} />
            <Button
              variant="destructive"
              label={destructiveLabel}
              pendingLabel={pendingLabel}
              pending={pending}
              onPress={onDestructive}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}
