// Products list and search (UI-SPEC A7): paged 20 at a time, debounced search, category chips.
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, PixelRatio, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { quantityInCart, useCart } from "../../src/api/cart";
import { useCategories, useProducts, type ProductCardData } from "../../src/api/catalogue";
import {
  ProductRow,
  ROW_GAP,
  rowHeight,
  SearchField,
  useQuickAdd,
} from "../../src/components/catalogue";
import { CART_BAR_CLEARANCE, FloatingCartBar } from "../../src/components/cart";
import { Button, EmptyState, ErrorState, ScreenHeader, Skeleton, Text } from "../../src/components/ui";
import { plural } from "../../src/lib/format";
import { colors, radius, space } from "../../src/theme/tokens";

const SEARCH_DEBOUNCE_MS = 300;

interface Chip {
  id: string | undefined;
  label: string;
}

function FilterChips({ chips, selected, onSelect }: { chips: Chip[]; selected: string | undefined; onSelect: (id: string | undefined) => void }) {
  return (
    <FlatList
      horizontal
      showsHorizontalScrollIndicator={false}
      data={chips}
      keyExtractor={(chip) => chip.id ?? "all"}
      contentContainerStyle={{ paddingHorizontal: space.md, gap: space.sm, paddingVertical: space.xs }}
      renderItem={({ item }) => {
        const active = item.id === selected;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(item.id)}
            hitSlop={4}
            style={{
              height: 40,
              paddingHorizontal: space.md,
              borderRadius: radius.pill,
              justifyContent: "center",
              backgroundColor: active ? colors.accent : colors.white,
              borderWidth: 1.5,
              borderColor: active ? colors.accent : colors.fieldBorder,
            }}
          >
            <Text role="label" color={active ? colors.white : colors.ink} numberOfLines={1}>
              {item.label}
            </Text>
          </Pressable>
        );
      }}
    />
  );
}

export default function ProductsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ categoryId?: string; title?: string; autofocus?: string }>();
  const categories = useCategories();
  const { data: cart } = useCart();
  const { add, pendingId } = useQuickAdd();

  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState<string | undefined>(params.categoryId || undefined);

  // 300 ms debounce: the request goes out once the typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const products = useProducts({ categoryId, q });
  const { data, isPending, isError, isPlaceholderData, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, refetch } = products;

  const items = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data]);
  const total = data?.pages[data.pages.length - 1]?.total ?? 0;

  // Chips: "All" plus the sub-categories of the chosen category (a sub-category shows its siblings).
  const chips = useMemo<Chip[]>(() => {
    if (!params.categoryId || !categories.data) return [];
    const parent = categories.data.find(
      (node) => node.id === params.categoryId || node.children.some((child) => child.id === params.categoryId),
    );
    if (!parent || parent.children.length === 0) return [];
    return [
      { id: parent.id, label: "All" },
      ...parent.children.map((child) => ({ id: child.id, label: child.name })),
    ];
  }, [categories.data, params.categoryId]);

  const title = params.title ?? (q ? "Search results" : "All products");
  const hasBar = Boolean(cart && cart.lines.length > 0);
  const hasMore = Boolean(hasNextPage);
  const fixedHeight = PixelRatio.getFontScale() === 1;

  const open = useCallback((product: ProductCardData) => router.push(`/product/${product.id}`), [router]);

  const loadMore = useCallback(() => {
    if (hasMore && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [hasMore, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  // getItemLayout only at the default font scale; larger text lets rows grow.
  const layout = useMemo(() => {
    const lengths: number[] = [];
    const offsets: number[] = [];
    let offset = 0;
    for (const product of items) {
      const length = rowHeight(product);
      lengths.push(length);
      offsets.push(offset);
      offset += length + ROW_GAP;
    }
    return { lengths, offsets };
  }, [items]);

  const getItemLayout = fixedHeight
    ? (_data: ArrayLike<ProductCardData> | null | undefined, index: number) => ({
        length: layout.lengths[index] ?? 0,
        offset: layout.offsets[index] ?? 0,
        index,
      })
    : undefined;

  const clearSearch = () => {
    setText("");
    setQ("");
  };

  let body;
  if (isError && !data) {
    body = <ErrorState things="products" onRetry={() => void refetch()} />;
  } else if (isPending) {
    body = (
      <View style={{ padding: space.md }}>
        <Skeleton rows={5} />
      </View>
    );
  } else if (items.length === 0 && !isPlaceholderData) {
    body = q ? (
      <EmptyState
        icon="search-outline"
        title="No products found"
        body="Try a different word, or check the spelling."
        action={<Button variant="secondary" label="Clear search" onPress={clearSearch} />}
      />
    ) : categoryId || params.categoryId ? (
      <EmptyState
        icon="basket-outline"
        title="Nothing here yet"
        body={`There are no products in ${params.title ?? "this category"} right now. Try another category.`}
        action={<Button variant="secondary" label="Browse categories" onPress={() => router.replace("/categories")} />}
      />
    ) : (
      <EmptyState
        icon="basket-outline"
        title="No products yet"
        body="The shop has not added products yet. Please check again soon."
      />
    );
  } else {
    body = (
      <View style={{ flex: 1, opacity: isPlaceholderData ? 0.6 : 1 }} testID="product-list">
        <FlatList
          testID="product-list-items"
          data={items}
          keyExtractor={(product) => product.id}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={10}
          windowSize={7}
          maxToRenderPerBatch={10}
          getItemLayout={getItemLayout}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: hasBar ? CART_BAR_CLEARANCE : space.lg }}
          ItemSeparatorComponent={() => <View style={{ height: ROW_GAP }} />}
          renderItem={({ item }) => (
            <ProductRow
              product={item}
              inCart={quantityInCart(cart, item.id)}
              pending={pendingId === item.id}
              onAdd={add}
              onOpen={open}
              fixedHeight={fixedHeight}
            />
          )}
          ListFooterComponent={
            <View style={{ paddingVertical: space.md, alignItems: "center", gap: space.sm }}>
              {isFetchingNextPage ? (
                <ActivityIndicator color={colors.accent} accessibilityLabel="Loading more products" />
              ) : isFetchNextPageError ? (
                <>
                  <Text role="body" muted style={{ textAlign: "center" }}>
                    We could not load more products.
                  </Text>
                  <Button label="Load more products" variant="secondary" onPress={() => void fetchNextPage()} />
                </>
              ) : !hasMore ? (
                <Text role="small" muted>
                  That is everything.
                </Text>
              ) : null}
            </View>
          }
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScreenHeader title={title} backLabel={params.categoryId ? "Categories" : "Home"} onBack={() => router.back()} />
      <View style={{ paddingHorizontal: space.md, paddingBottom: space.sm }}>
        <SearchField
          placeholder="Search by name or code"
          value={text}
          onChangeText={setText}
          onClear={clearSearch}
          autoFocus={params.autofocus === "1"}
        />
      </View>
      {chips.length > 0 ? (
        <View style={{ paddingBottom: space.xs }}>
          <FilterChips chips={chips} selected={categoryId} onSelect={setCategoryId} />
        </View>
      ) : null}
      {!isPending && !isError && (items.length > 0 || isPlaceholderData) ? (
        <View style={{ paddingHorizontal: space.md, paddingBottom: space.sm }}>
          <Text role="small" muted accessibilityLiveRegion="polite">
            {plural(total, "product")}
          </Text>
        </View>
      ) : null}
      {body}
      <FloatingCartBar placement="stack" />
    </View>
  );
}
