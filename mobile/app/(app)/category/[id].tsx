// Category (UI-SPEC A6): "All in {category}" first, then each active sub-category.
import { useLocalSearchParams, useRouter } from "expo-router";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useCart } from "../../../src/api/cart";
import { useCategories } from "../../../src/api/catalogue";
import { CategoryRow } from "../../../src/components/catalogue";
import { CART_BAR_CLEARANCE, FloatingCartBar } from "../../../src/components/cart";
import { Button, EmptyState, ErrorState, ScreenHeader, Skeleton } from "../../../src/components/ui";
import { colors, space } from "../../../src/theme/tokens";

export default function CategoryScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const categories = useCategories();
  const { data: cart } = useCart();
  const hasBar = Boolean(cart && cart.lines.length > 0);
  const category = categories.data?.find((node) => node.id === id);

  const rows = category
    ? [
        { id: category.id, icon: category.icon, name: `All in ${category.name}`, title: category.name },
        ...category.children.map((child) => ({ id: child.id, icon: child.icon, name: child.name, title: child.name })),
      ]
    : [];

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScreenHeader title={category?.name ?? "Category"} backLabel="Categories" onBack={() => router.back()} />
      {categories.isError ? (
        <ErrorState things="categories" onRetry={() => void categories.refetch()} />
      ) : !categories.data ? (
        <View style={{ padding: space.md }}>
          <Skeleton rows={5} />
        </View>
      ) : !category ? (
        <EmptyState
          icon="grid-outline"
          title="No categories yet"
          body="The shop has not added categories yet. Please check again soon."
          action={<Button variant="secondary" label="Browse categories" onPress={() => router.replace("/categories")} />}
        />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => row.id}
          contentContainerStyle={{ padding: space.md, paddingBottom: hasBar ? CART_BAR_CLEARANCE : space.lg }}
          ItemSeparatorComponent={() => <View style={{ height: space.sm + 4 }} />}
          renderItem={({ item }) => (
            <CategoryRow
              icon={item.icon}
              name={item.name}
              onPress={() =>
                router.push({ pathname: "/products", params: { categoryId: item.id, title: item.title } })
              }
            />
          )}
        />
      )}
      <FloatingCartBar placement="stack" />
    </View>
  );
}
