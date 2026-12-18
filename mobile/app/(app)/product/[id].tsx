// Product detail (UI-SPEC A8): the peach screen with the stepper, the live line total and the
// sticky Add to cart / Update cart / Go to cart button. The line total is display-only integer-paise
// arithmetic; the server's figures replace it after every cart response (SEC-04, D-05).
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { FlatList, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { cartErrorMessage, COPY as CART_COPY, quantityInCart, useCart, useSetQuantity } from "../../../src/api/cart";
import { displayName, useProduct, type ProductDetailData } from "../../../src/api/catalogue";
import { ApiError } from "../../../src/lib/api";
import { ProductImage, StockChip } from "../../../src/components/catalogue";
import { Stepper } from "../../../src/components/cart";
import { useToast } from "../../../src/components/Toast";
import { Button, Callout, EmptyState, ErrorState, KeyValueRow, ScreenHeader, Skeleton, Text } from "../../../src/components/ui";
import { formatGst, formatMoney } from "../../../src/lib/format";
import { lineTotalPaise, paiseToString, stepDown, stepUp, toPaise, validQuantity } from "../../../src/lib/qty";
import { colors, radius, space } from "../../../src/theme/tokens";

const IMAGE_AREA_HEIGHT = 248;
const BUY_BAR_HEIGHT = 84;

function BackButton({ onPress, top }: { onPress: () => void; top: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back to products"
      onPress={onPress}
      android_ripple={{ color: colors.hairline, borderless: true, radius: 24 }}
      style={{
        position: "absolute",
        top,
        left: space.md,
        width: 48,
        height: 48,
        borderRadius: radius.pill,
        backgroundColor: colors.white,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Ionicons
        name="arrow-back"
        size={24}
        color={colors.ink}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </Pressable>
  );
}

/** The 248dp peach area: emoji, one photo, or a pager with dots for several. */
function ImageArea({ product }: { product: ProductDetailData }) {
  const { width } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  const name = displayName(product);
  const photos = product.images;

  let content;
  if (photos.length > 1) {
    content = (
      <>
        <FlatList
          testID="photo-list"
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          data={photos}
          keyExtractor={(photo) => photo.full_url}
          onMomentumScrollEnd={(event) => setIndex(Math.round(event.nativeEvent.contentOffset.x / width))}
          getItemLayout={(_data, i) => ({ length: width, offset: width * i, index: i })}
          renderItem={({ item }) => (
            <View style={{ width, height: IMAGE_AREA_HEIGHT }}>
              <ProductImage
                path={item.full_url}
                icon={product.icon}
                name={name}
                height={IMAGE_AREA_HEIGHT}
                radius={0}
                emojiSize={132}
                contentFit="contain"
              />
            </View>
          )}
        />
        <View
          accessible
          accessibilityLabel={`Photo ${index + 1} of ${photos.length}`}
          accessibilityLiveRegion="polite"
          style={{ position: "absolute", bottom: space.md, left: 0, right: 0, flexDirection: "row", justifyContent: "center", gap: space.sm }}
        >
          {photos.map((photo, i) => (
            <View
              key={photo.full_url}
              testID="photo-dot"
              style={{
                width: 8,
                height: 8,
                borderRadius: radius.pill,
                backgroundColor: i === index ? colors.accent : colors.fieldBorder,
              }}
            />
          ))}
        </View>
      </>
    );
  } else {
    content = (
      <ProductImage
        path={photos[0]?.full_url ?? null}
        icon={product.icon}
        name={name}
        height={IMAGE_AREA_HEIGHT}
        radius={0}
        emojiSize={132}
        contentFit="contain"
      />
    );
  }

  return (
    <LinearGradient
      colors={colors.peachGradient}
      style={{ height: IMAGE_AREA_HEIGHT, borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl, overflow: "hidden" }}
    >
      {content}
    </LinearGradient>
  );
}

function ProductBody({ product }: { product: ProductDetailData }) {
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { data: cart } = useCart();
  const setQuantity = useSetQuantity();

  const name = displayName(product);
  const inCart = quantityInCart(cart, product.id);
  const startQty = inCart > 0 && validQuantity(inCart, product.moq, product.qty_step) ? inCart : product.moq;

  // null until the retailer presses a step: then the quantity follows the cart (or the MOQ).
  const [picked, setPicked] = useState<number | null>(null);
  const [soldOutNow, setSoldOutNow] = useState(false);
  const lastGood = useRef<number | null>(null);
  const qty = picked ?? startQty;

  const soldOut = product.stock_status === "out_of_stock" || soldOutNow;

  // Display-only line total; the server's figures win whenever they match the quantity shown.
  const serverLine = cart?.lines.find((line) => line.product_id === product.id);
  const local = lineTotalPaise(toPaise(product.price), qty, product.gst_rate);
  const useServer = serverLine !== undefined && serverLine.quantity === qty;
  const subtotal = useServer ? serverLine.line_subtotal : paiseToString(local.sub);
  const gst = useServer ? serverLine.line_gst : paiseToString(local.gst);

  const buyLabel = inCart === 0 ? "Add to cart" : qty !== inCart ? "Update cart" : "Go to cart";
  const pendingLabel = inCart === 0 ? "Adding to cart" : "Updating cart";

  const increment = () => setPicked(stepUp(qty, product.moq, product.qty_step));
  const decrement = () => {
    const next = stepDown(qty, product.moq, product.qty_step);
    if (next === null) toast.show(`The minimum order is ${product.moq}.`, { tone: "info" });
    else setPicked(next);
  };

  const buy = () => {
    if (buyLabel === "Go to cart") {
      router.push("/cart");
      return;
    }
    const wasInCart = inCart > 0;
    const requested = qty;
    setQuantity.mutate(
      { productId: product.id, quantity: requested },
      {
        onSuccess: () => {
          lastGood.current = requested;
          toast.show(wasInCart ? "Cart updated." : `Added ${requested} × ${name} to your cart.`, { tone: "success" });
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === "insufficient_stock") {
            // Back to the last quantity the server accepted.
            setPicked(lastGood.current ?? startQty);
            toast.show(CART_COPY.stock, { tone: "error" });
          } else if (err instanceof ApiError && err.code === "out_of_stock") {
            setSoldOutNow(true);
            toast.show(CART_COPY.outOfStock, { tone: "error" });
          } else {
            toast.show(cartErrorMessage(err, { moq: product.moq, qtyStep: product.qty_step }), { tone: "error" });
          }
        },
      },
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream }}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: soldOut ? space.xl : BUY_BAR_HEIGHT + insets.bottom + space.md }}
        keyboardShouldPersistTaps="handled"
      >
        <ImageArea product={product} />

        <View style={{ padding: space.md, gap: space.md }}>
          <View style={{ gap: space.xs }}>
            <Text role="heading" accessibilityRole="header">
              {name}
            </Text>
            <Text role="small" muted>
              {`SKU ${product.sku}`}
            </Text>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.sm, rowGap: space.xs }}>
            <Text role="bodyStrong" style={{ fontVariant: ["tabular-nums"] }}>
              {formatMoney(product.price)}
            </Text>
            {product.mrp ? (
              <Text role="small" muted>
                {`MRP ${formatMoney(product.mrp)}`}
              </Text>
            ) : null}
            <Text role="small" muted>
              {`+ ${formatGst(product.gst_rate)} GST`}
            </Text>
            <StockChip status={soldOut ? "out_of_stock" : product.stock_status} />
          </View>

          {soldOut ? (
            <Callout tone="warning">This item is out of stock right now. Please check again later.</Callout>
          ) : (
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.md }}>
              <Stepper
                value={qty}
                unit="units"
                step={product.qty_step}
                productName={name}
                onIncrement={increment}
                onDecrement={decrement}
                disabled={setQuantity.isPending}
              />
              <View style={{ flexShrink: 1, alignItems: "flex-end" }} accessibilityLiveRegion="polite">
                <Text
                  role="display"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  testID="line-total"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {formatMoney(subtotal)}
                </Text>
                <Text role="small" muted testID="line-gst">
                  {`+ GST ${formatMoney(gst)}`}
                </Text>
              </View>
            </View>
          )}

          <Text role="heading" accessibilityRole="header" style={{ marginTop: space.sm }}>
            About this product
          </Text>
          <View style={{ backgroundColor: "#f7f9fb", borderRadius: radius.lg, padding: space.md, gap: space.xs }}>
            {product.pack_size ? <KeyValueRow label="Pack" value={product.pack_size} /> : null}
            <KeyValueRow label="Minimum order" value={`${product.moq} units`} />
            <KeyValueRow label="Sold in steps of" value={`${product.qty_step} units`} />
            {product.description ? (
              <Text role="body" style={{ paddingTop: space.sm }}>
                {product.description}
              </Text>
            ) : null}
          </View>
          <Text role="small" muted>
            Prices do not include GST. GST is added in your cart. The shop confirms the final amount when you place the order.
          </Text>
        </View>
      </ScrollView>

      {soldOut ? null : (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: colors.white,
            padding: space.md,
            paddingBottom: space.md + insets.bottom,
            shadowColor: "#50280a",
            shadowOpacity: 0.12,
            shadowRadius: 9,
            shadowOffset: { width: 0, height: -4 },
            elevation: 12,
          }}
        >
          <Button label={buyLabel} pendingLabel={pendingLabel} pending={setQuantity.isPending} onPress={buy} />
        </View>
      )}
    </View>
  );
}

export default function ProductScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const product = useProduct(id);
  const notFound = product.error instanceof ApiError && product.error.status === 404;

  if (product.data) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.cream }}>
        <ProductBody key={product.data.id} product={product.data} />
        <BackButton onPress={() => router.back()} top={insets.top + space.sm} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream }}>
      <ScreenHeader title="Product" backLabel="products" onBack={() => router.back()} />
      {notFound ? (
        <EmptyState
          icon="basket-outline"
          title="We could not find that product"
          body="It may have been removed."
          action={<Button variant="secondary" label="Browse products" onPress={() => router.replace("/products")} />}
        />
      ) : product.isError ? (
        <ErrorState things="this product" onRetry={() => void product.refetch()} />
      ) : (
        <View style={{ padding: space.md }}>
          <Skeleton rows={3} />
        </View>
      )}
    </View>
  );
}
