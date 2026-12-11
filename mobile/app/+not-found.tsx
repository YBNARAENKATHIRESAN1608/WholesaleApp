import { useRouter } from "expo-router";
import { View } from "react-native";

import { Button, Text } from "../src/components/ui";
import { colors, space } from "../src/theme/tokens";

export default function NotFound() {
  const router = useRouter();
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.cream,
        alignItems: "stretch",
        justifyContent: "center",
        padding: space.lg,
        gap: space.lg,
      }}
    >
      <Text role="heading" accessibilityRole="header">
        We could not find that screen.
      </Text>
      <Button label="Go to home" onPress={() => router.replace("/")} />
    </View>
  );
}
