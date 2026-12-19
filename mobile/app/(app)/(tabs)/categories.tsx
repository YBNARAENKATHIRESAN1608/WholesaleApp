// Browse tab (UI-SPEC A6): every active category with its sub-category count.
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { FlatList, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useCart } from "../../../src/api/cart";
import { useCategories, type CategoryNode } from "../../../src/api/catalogue";
import { CategoryRow } from "../../../src/components/catalogue";
import { CART_BAR_CLEARANCE, FloatingCartBar } from "../../../src/components/cart";
import { EmptyState, ErrorState, ScreenHeader, Skeleton } from "../../../src/components/ui";
import { colors, space } from "../../../src/theme/tokens";
import { plural } from "../../../src/lib/format";

function SearchButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Search products"
      onPress={onPress}
      android_ripple={{ color: colors.hairline, borderless: true, radius: 24 }}
      style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
    >
      <Ionicons
        name="search"
        size={24}
        color={colors.ink}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </Pressable>
  );
}

export default function BrowseScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const categories = useCategories();
  const { data: cart } = useCart();
  const hasBar = Boolean(cart && cart.lines.length > 0);

  const open = (category: CategoryNode) => {
    if (category.children.length > 0) router.push(`/category/${category.id}`);
    else router.push({ pathname: "/products", params: { categoryId: category.id, title: category.name } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScreenHeader
        title="Categories"
        right={<SearchButton onPress={() => router.push({ pathname: "/products", params: { autofocus: "1" } })} />}
      />
      {categories.isError ? (
        <ErrorState things="categories" onRetry={() => void categories.refetch()} />
      ) : !categories.data ? (
        <View style={{ padding: space.md }}>
          <Skeleton rows={5} />
        </View>
      ) : categories.data.length === 0 ? (
        <EmptyState
          icon="grid-outline"
          title="No categories yet"
          body="The shop has not added categories yet. Please check again soon."
        />
      ) : (
        <FlatList
          data={categories.data}
          keyExtractor={(category) => category.id}
          contentContainerStyle={{ padding: space.md, paddingBottom: hasBar ? CART_BAR_CLEARANCE : space.lg }}
          ItemSeparatorComponent={() => <View style={{ height: space.sm + 4 }} />}
          renderItem={({ item }) => (
            <CategoryRow
              icon={item.icon}
              name={item.name}
              subtitle={item.children.length > 0 ? plural(item.children.length, "sub-category", "sub-categories") : undefined}
              onPress={() => open(item)}
            />
          )}
        />
      )}
      <FloatingCartBar placement="tab" />
    </View>
  );
}
