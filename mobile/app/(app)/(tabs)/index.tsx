// Home (UI-SPEC A5 and Phase 4 A6): gradient header with search, the owner's banners, the product of
// the day, category icons, then featured products (or the first 8 products when none are featured).
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, useWindowDimensions, View } from "react-native";

import { quantityInCart, useCart } from "../../../src/api/cart";
import { useHome, useHomeProducts, type BannerData, type ProductCardData } from "../../../src/api/catalogue";
import { useUnreadCount } from "../../../src/api/notifications";
import { useAuth } from "../../../src/auth/AuthProvider";
import {
  BannerSlot,
  CategoryTile,
  GradientHeader,
  ProductCard,
  ProductOfTheDay,
  SearchField,
  useQuickAdd,
} from "../../../src/components/catalogue";
import { CART_BAR_CLEARANCE, FloatingCartBar } from "../../../src/components/cart";
import { NotificationBell } from "../../../src/components/inbox";
import { Button, EmptyState, ErrorState, Text } from "../../../src/components/ui";
import { colors, radius, space } from "../../../src/theme/tokens";

const SKELETON_CARDS = 4;
const SKELETON_TILES = 5;

function HomeSkeleton({ cardWidth }: { cardWidth: number }) {
  return (
    <View accessible accessibilityLabel="Loading" accessibilityLiveRegion="polite" style={{ gap: space.lg }}>
      <View
        testID="skeleton-banner"
        style={{ height: 144, borderRadius: radius.lg, backgroundColor: colors.skeleton }}
      />
      <View style={{ flexDirection: "row", gap: space.md }}>
        {Array.from({ length: SKELETON_TILES }, (_, i) => (
          <View
            key={i}
            testID="skeleton-tile"
            style={{ width: 64, height: 64, borderRadius: radius.pill, backgroundColor: colors.skeleton }}
          />
        ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md }}>
        {Array.from({ length: SKELETON_CARDS }, (_, i) => (
          <View
            key={i}
            testID="skeleton-card"
            style={{ width: cardWidth, height: 200, borderRadius: radius.lg, backgroundColor: colors.skeleton }}
          />
        ))}
      </View>
    </View>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const { me } = useAuth();
  const { width } = useWindowDimensions();
  const home = useHome();
  const products = useHomeProducts();
  const { data: cart } = useCart();
  const unread = useUnreadCount();
  const refetchUnread = unread.refetch;
  const { add, pendingId } = useQuickAdd();
  const [refreshing, setRefreshing] = useState(false);

  const cardWidth = Math.floor((width - space.md * 2 - space.md) / 2);
  const hasBar = Boolean(cart && cart.lines.length > 0);

  // The bell badge is asked again every time Home comes into view (and when a push arrives).
  useFocusEffect(
    useCallback(() => {
      void refetchUnread();
    }, [refetchUnread]),
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([home.refetch(), products.refetch(), refetchUnread()]);
    } finally {
      setRefreshing(false);
    }
  }, [home, products, refetchUnread]);

  const open = useCallback((product: ProductCardData) => router.push(`/product/${product.id}`), [router]);

  const openCategory = (id: string, name: string, hasChildren: boolean) => {
    if (hasChildren) router.push(`/category/${id}`);
    else router.push({ pathname: "/products", params: { categoryId: id, title: name } });
  };

  // A banner opens its product, or its category the way the category tiles do. A product hidden
  // since then shows the Product detail not-found state (the app never filters or checks itself).
  const openBanner = (banner: BannerData) => {
    if (!banner.link_id) return;
    if (banner.link_type === "product") {
      router.push(`/product/${banner.link_id}`);
    } else if (banner.link_type === "category") {
      const parent = home.data?.categories.find((node) => node.id === banner.link_id);
      openCategory(banner.link_id, parent?.name ?? banner.link_name ?? "Products", (parent?.children.length ?? 0) > 0);
    }
  };

  const failed = home.isError || products.isError;
  const loading = !failed && (!home.data || !products.data);
  const categories = home.data?.categories ?? [];
  const items = products.data?.items ?? [];
  const featured = home.data?.featured ?? [];
  const productOfTheDay = home.data?.product_of_the_day ?? null;
  // The owner's featured products in the owner's order; none featured falls back to the first 8 by name.
  const hasFeatured = featured.length > 0;
  const gridProducts: ProductCardData[] = (hasFeatured ? featured : items).slice(0, 8);
  const productsTitle = hasFeatured ? "Featured products" : "Products";

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream }}>
      <ScrollView
        testID="home-refresh"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[colors.accent]} tintColor={colors.accent} />
        }
        contentContainerStyle={{ paddingBottom: hasBar ? CART_BAR_CLEARANCE : space.lg }}
      >
        <GradientHeader
          businessName={me?.business_name ?? "Wholesale"}
          right={<NotificationBell count={unread.data?.unread_count ?? 0} onPress={() => router.push("/notifications")} />}
        >
          <SearchField onPress={() => router.push({ pathname: "/products", params: { autofocus: "1" } })} />
        </GradientHeader>

        <View style={{ padding: space.md, gap: space.lg }}>
          {failed ? (
            <ErrorState
              things="the shop"
              onRetry={() => {
                void home.refetch();
                void products.refetch();
              }}
            />
          ) : loading ? (
            <HomeSkeleton cardWidth={cardWidth} />
          ) : (
            <>
              <BannerSlot banners={home.data?.banners ?? []} onOpen={openBanner} />

              {productOfTheDay ? (
                <View style={{ gap: space.md }}>
                  <Text role="heading" accessibilityRole="header">
                    Product of the day
                  </Text>
                  <ProductOfTheDay product={productOfTheDay} onOpen={open} />
                </View>
              ) : null}

              {categories.length > 0 ? (
                <View style={{ gap: space.md }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <Text role="heading" accessibilityRole="header">
                      Shop by category
                    </Text>
                    <Pressable
                      accessibilityRole="link"
                      accessibilityLabel="See all categories"
                      onPress={() => router.push("/categories")}
                      style={{ minHeight: 48, justifyContent: "center" }}
                    >
                      <Text role="label" color={colors.accent}>
                        See all categories
                      </Text>
                    </Pressable>
                  </View>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
                    {categories.map((category, index) => (
                      <CategoryTile
                        key={category.id}
                        category={category}
                        index={index}
                        onPress={() => openCategory(category.id, category.name, category.children.length > 0)}
                      />
                    ))}
                  </ScrollView>
                </View>
              ) : null}

              {gridProducts.length === 0 ? (
                <EmptyState
                  icon="basket-outline"
                  title="No products yet"
                  body="The shop has not added products yet. Please check again soon."
                />
              ) : (
                <View style={{ gap: space.md }}>
                  <Text role="heading" accessibilityRole="header">
                    {productsTitle}
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md, paddingBottom: space.sm }}>
                    {gridProducts.map((product) => (
                      <ProductCard
                        key={product.id}
                        product={product}
                        width={cardWidth}
                        inCart={quantityInCart(cart, product.id)}
                        pending={pendingId === product.id}
                        onAdd={add}
                        onOpen={open}
                      />
                    ))}
                  </View>
                  <Button
                    variant="secondary"
                    label="See all products"
                    onPress={() => router.push({ pathname: "/products", params: { title: "All products" } })}
                  />
                </View>
              )}
            </>
          )}
        </View>
      </ScrollView>
      <FloatingCartBar placement="tab" />
    </View>
  );
}
