// Catalogue building blocks of the member app (UI-SPEC "In-House Component Contract"):
// GradientHeader, SearchField, CategoryTile, ProductRow, ProductCard, AddButton, StockChip,
// ProductImage, DiscountTag, ProductOfTheDay and BannerSlot. They show data they are given; screens own the queries.
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { StatusBar } from "expo-status-bar";
import { memo, useCallback, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import {
  FlatList,
  Pressable,
  TextInput,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { cartErrorMessage, useSetQuantity } from "../api/cart";
import {
  displayName,
  type BannerData,
  type CategoryChild,
  type FeaturedCardData,
  type ProductCardData,
  type StockStatus,
} from "../api/catalogue";
import { apiBaseUrl } from "../lib/api";
import { formatGst, formatMoney } from "../lib/format";
import { supabase } from "../lib/supabase";
import { colors, radius, shadow, space, type } from "../theme/tokens";
import { useToast } from "./Toast";
import { MAX_FONT_SCALE, Text } from "./ui";

type IconName = ComponentProps<typeof Ionicons>["name"];

const ROW_PADDING = 12;

// ---------------------------------------------------------------------------------------------
// Photo access token. Photos need the Bearer token (T-03-71). It is sent as a header only and the
// token lives in one module-level store that follows the Supabase session (including
// TOKEN_REFRESHED), so a list of 20 photos does not open 20 listeners.

let photoToken: string | null = null;
let tokenWatchStarted = false;
const tokenListeners = new Set<() => void>();

function setPhotoToken(token: string | null): void {
  if (token === photoToken) return;
  photoToken = token;
  for (const listener of tokenListeners) listener();
}

function startTokenWatch(): void {
  if (tokenWatchStarted) return;
  tokenWatchStarted = true;
  void supabase.auth.getSession().then(({ data }) => setPhotoToken(data.session?.access_token ?? null));
  supabase.auth.onAuthStateChange((_event, session) => setPhotoToken(session?.access_token ?? null));
}

function subscribeToken(listener: () => void): () => void {
  startTokenWatch();
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

function usePhotoToken(): string | null {
  return useSyncExternalStore(subscribeToken, () => photoToken, () => null);
}

export interface ProductImageProps {
  /** A path from the API such as /media/{id}/thumb, or null when the product has no photo. */
  path: string | null;
  /** The emoji fallback (the product's icon). */
  icon: string | null;
  /** The product name: the photo's accessibility label. */
  name: string;
  width?: number | `${number}%`;
  height: number;
  radius?: number;
  emojiSize?: number;
  contentFit?: "cover" | "contain";
  testID?: string;
}

/** The photo, or the emoji on the peach gradient when there is no photo, it fails, or the token is not ready. */
export function ProductImage({
  path,
  icon,
  name,
  width = "100%",
  height,
  radius: cornerRadius = radius.md,
  emojiSize = Math.round(height * 0.45),
  contentFit = "cover",
  testID,
}: ProductImageProps) {
  const token = usePhotoToken();
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const showPhoto = Boolean(path) && Boolean(token) && failedPath !== path;
  const frame = { width, height, borderRadius: cornerRadius, overflow: "hidden" } as const;

  if (showPhoto && path && token) {
    return (
      <View style={frame} testID={testID}>
        <Image
          source={{
            uri: `${apiBaseUrl()}${path}`,
            headers: { Authorization: `Bearer ${token}` },
            // The cache key is the token-free path, so a refreshed token does not refetch.
            cacheKey: path,
          }}
          cachePolicy="disk"
          contentFit={contentFit}
          accessibilityLabel={name}
          alt={name}
          onError={() => setFailedPath(path)}
          style={{ width: "100%", height: "100%" }}
          testID={testID ? `${testID}-photo` : "product-photo"}
        />
      </View>
    );
  }

  return (
    <LinearGradient
      colors={colors.peachGradient}
      style={[frame, { alignItems: "center", justifyContent: "center" }]}
      testID={testID}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {icon ? (
          <Text role="display" style={{ fontSize: emojiSize, lineHeight: Math.round(emojiSize * 1.25) }} maxScale={1}>
            {icon}
          </Text>
        ) : (
          <Ionicons name="image-outline" size={Math.round(emojiSize * 0.8)} color={colors.accentPressed} />
        )}
      </View>
    </LinearGradient>
  );
}

// ---------------------------------------------------------------------------------------------
// Header and search

/** The v5 gradient (the same values as colors.headerGradient), spelled out for the D-22 colour rule. */
const HEADER_GRADIENT = ["#ff9a3c", "#f26a1b", "#e2491a"] as const;

export interface GradientHeaderProps {
  businessName: string;
  /** Top right of the header: the notification bell. */
  right?: ReactNode;
  children?: ReactNode;
}

/** Home only. No small white text on the gradient (D-22): only the business name, in Heading size. */
export function GradientHeader({ businessName, right, children }: GradientHeaderProps) {
  const insets = useSafeAreaInsets();
  return (
    <LinearGradient
      colors={HEADER_GRADIENT}
      locations={colors.headerGradientLocations}
      start={{ x: 0.2, y: 0 }}
      end={{ x: 0.8, y: 1 }}
      style={{
        paddingTop: insets.top + 8,
        paddingHorizontal: space.md,
        paddingBottom: space.lg,
        borderBottomLeftRadius: radius.xl,
        borderBottomRightRadius: radius.xl,
        gap: space.md,
      }}
    >
      <StatusBar style="dark" />
      <View style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Text
          role="heading"
          color={colors.white}
          numberOfLines={1}
          ellipsizeMode="tail"
          accessibilityLabel={`Delivering to ${businessName}`}
          accessibilityRole="header"
          style={{ flex: 1 }}
        >
          {businessName}
        </Text>
        {right}
      </View>
      {children}
    </LinearGradient>
  );
}

export interface SearchFieldProps {
  placeholder?: string;
  /** Button mode (Home): the field only opens the Products screen. */
  onPress?: () => void;
  /** Input mode (Products). */
  value?: string;
  onChangeText?: (text: string) => void;
  onClear?: () => void;
  autoFocus?: boolean;
}

export const SEARCH_PLACEHOLDER = "Search for tea, rice, juice…";

export function SearchField({
  placeholder = SEARCH_PLACEHOLDER,
  onPress,
  value = "",
  onChangeText,
  onClear,
  autoFocus,
}: SearchFieldProps) {
  const box: ViewStyle = {
    flexDirection: "row",
    alignItems: "center",
    height: 56,
    backgroundColor: colors.white,
    borderRadius: radius.md,
    paddingLeft: space.md,
    gap: space.sm,
  };
  const icon = (
    <Ionicons
      name="search"
      size={22}
      color={colors.muted}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );

  if (onPress) {
    return (
      <Pressable
        accessibilityRole="search"
        accessibilityLabel="Search products"
        accessibilityHint="Opens the product search"
        onPress={onPress}
        style={box}
      >
        {icon}
        <Text role="body" color={colors.placeholder} numberOfLines={1} style={{ flex: 1 }}>
          {placeholder}
        </Text>
      </Pressable>
    );
  }

  return (
    <View style={box}>
      {icon}
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.placeholder}
        accessibilityLabel="Search by name or code"
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        maxLength={64}
        maxFontSizeMultiplier={MAX_FONT_SCALE}
        style={{ flex: 1, ...type.body, color: colors.ink, minHeight: 48, paddingVertical: 0 }}
      />
      {value.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={onClear}
          android_ripple={{ color: colors.hairline, borderless: true, radius: 24 }}
          style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons
            name="close-circle"
            size={22}
            color={colors.muted}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </Pressable>
      ) : (
        <View style={{ width: space.sm }} />
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Categories

/** The five v5 circle tints, cycled by position. */
export const CATEGORY_TINTS = ["#fff0e6", "#e3f6ee", "#fff4cf", "#efe8fb", "#dff3f4"] as const;

export interface CategoryTileProps {
  category: CategoryChild;
  index: number;
  onPress: () => void;
}

export const CategoryTile = memo(function CategoryTile({ category, index, onPress }: CategoryTileProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={category.name}
      onPress={onPress}
      style={({ pressed }) => ({ width: 80, alignItems: "center", gap: space.xs, opacity: pressed ? 0.85 : 1 })}
    >
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: radius.pill,
          backgroundColor: CATEGORY_TINTS[index % CATEGORY_TINTS.length],
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {category.icon ? (
            <Text role="heading" maxScale={1} style={{ fontSize: 30, lineHeight: 38 }}>
              {category.icon}
            </Text>
          ) : (
            <Ionicons name="grid-outline" size={28} color={colors.accentPressed} />
          )}
        </View>
      </View>
      <Text role="label" numberOfLines={2} style={{ textAlign: "center" }}>
        {category.name}
      </Text>
    </Pressable>
  );
});

export interface CategoryRowProps {
  icon: string | null;
  name: string;
  /** Small muted line under the name, for example "3 sub-categories". Omitted when empty. */
  subtitle?: string;
  accessibilityLabel?: string;
  onPress: () => void;
}

/** A full-width row for Browse and Category: 72 tile, name, optional count, chevron. */
export const CategoryRow = memo(function CategoryRow({ icon, name, subtitle, accessibilityLabel, onPress }: CategoryRowProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (subtitle ? `${name}, ${subtitle}` : name)}
      onPress={onPress}
      android_ripple={{ color: colors.hairline }}
      style={[
        {
          minHeight: 72 + ROW_PADDING * 2,
          flexDirection: "row",
          alignItems: "center",
          gap: ROW_PADDING,
          backgroundColor: colors.card,
          borderRadius: radius.lg,
          padding: ROW_PADDING,
        },
        shadow.card,
      ]}
    >
      <ProductImage path={null} icon={icon} name={name} width={72} height={72} />
      <View style={{ flex: 1 }}>
        <Text role="bodyStrong" numberOfLines={2}>
          {name}
        </Text>
        {subtitle ? (
          <Text role="small" muted>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <Ionicons
        name="chevron-forward"
        size={22}
        color={colors.muted}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </Pressable>
  );
});

// ---------------------------------------------------------------------------------------------
// Stock chip and ADD button

const stockLook: Record<StockStatus, { text: string; color: string; background: string; icon: IconName }> = {
  in_stock: { text: "In stock", color: "#166534", background: "#e7f6ec", icon: "checkmark-circle" },
  low_stock: { text: "Only few left", color: "#92400e", background: "#fff5de", icon: "warning" },
  out_of_stock: { text: "Out of stock", color: "#b91c1c", background: "#fdecec", icon: "alert-circle" },
};

/** Icon plus words, never a number and never colour alone. */
export function StockChip({ status }: { status: StockStatus }) {
  const look = stockLook[status];
  return (
    <View
      accessible
      accessibilityLabel={look.text}
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: space.xs,
        backgroundColor: look.background,
        borderRadius: radius.pill,
        paddingVertical: space.xs,
        paddingHorizontal: space.sm,
      }}
    >
      <Ionicons
        name={look.icon}
        size={16}
        color={look.color}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <Text role="label" maxScale={1.15} color={look.color} numberOfLines={1}>
        {look.text}
      </Text>
    </View>
  );
}

export interface AddButtonProps {
  /** The display name, for the spoken label: "Add {name} to cart". */
  name: string;
  /** Quantity already in the cart (0 when none). */
  inCart: number;
  pending?: boolean;
  onAdd: () => void;
  onOpen: () => void;
  style?: StyleProp<ViewStyle>;
}

/** Outline pill "ADD" (adds the MOQ in one tap), then the green "In cart {n}" pill that opens the product. */
export function AddButton({ name, inCart, pending = false, onAdd, onOpen, style }: AddButtonProps) {
  if (inCart > 0) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${inCart} in your cart. Open product`}
        onPress={onOpen}
        hitSlop={4}
        style={({ pressed }) => [
          {
            height: 44,
            minWidth: 72,
            paddingHorizontal: space.md,
            borderRadius: radius.pill,
            backgroundColor: colors.cartGreenTint,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.85 : 1,
          },
          style,
        ]}
      >
        <Text role="label" maxScale={1.15} color={colors.cartGreen} numberOfLines={1}>
          {`In cart ${inCart}`}
        </Text>
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Add ${name} to cart`}
      accessibilityState={{ disabled: pending, busy: pending }}
      disabled={pending}
      onPress={onAdd}
      hitSlop={4}
      android_ripple={{ color: colors.accentTint }}
      style={({ pressed }) => [
        {
          height: 44,
          minWidth: 72,
          paddingHorizontal: space.md,
          borderRadius: radius.pill,
          borderWidth: 1.5,
          borderColor: colors.accent,
          backgroundColor: colors.white,
          alignItems: "center",
          justifyContent: "center",
          opacity: pending ? 0.6 : pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      <Text role="label" maxScale={1.15} color={colors.accent}>
        ADD
      </Text>
    </Pressable>
  );
}

/**
 * ADD puts exactly the MOQ in the server cart. Returns `add` and the id being added (for the
 * disabled state). Success and refusals are shown as toasts in the shop's words.
 */
export function useQuickAdd() {
  const mutation = useSetQuantity();
  const toast = useToast();
  const { mutate, isPending, variables } = mutation;

  const add = useCallback(
    (product: ProductCardData) => {
      if (isPending) return;
      const name = displayName(product);
      mutate(
        { productId: product.id, quantity: product.moq },
        {
          onSuccess: () => toast.show(`Added ${product.moq} × ${name} to your cart.`, { tone: "success" }),
          onError: (err) =>
            toast.show(cartErrorMessage(err, { moq: product.moq, qtyStep: product.qty_step }), { tone: "error" }),
        },
      );
    },
    [mutate, isPending, toast],
  );

  return { add, pendingId: isPending ? variables?.productId : undefined };
}

// ---------------------------------------------------------------------------------------------
// Discount tag

export interface DiscountTagProps {
  /** The owner's words, shown exactly as typed (for example "10% OFF"). Display text only. */
  label: string;
  /** True on a ProductCard: the label is already part of the card's spoken label (UI-SPEC). */
  hidden?: boolean;
  numberOfLines?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * The accent pill of the owner's discount label. It sits beside the real price and never replaces or
 * strikes it through: the price the member pays always comes from the server (D-16).
 */
export function DiscountTag({ label, hidden = false, numberOfLines = 1, style }: DiscountTagProps) {
  return (
    <View
      testID="discount-tag"
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
      style={[
        {
          minHeight: 28,
          paddingHorizontal: space.sm,
          paddingVertical: space.xs,
          borderRadius: 8,
          backgroundColor: colors.accent,
          alignSelf: "flex-start",
          justifyContent: "center",
          maxWidth: "100%",
        },
        style,
      ]}
    >
      <Text role="label" color={colors.white} numberOfLines={numberOfLines} ellipsizeMode="tail">
        {label}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Product row and card

export interface ProductItemProps {
  product: ProductCardData;
  /** Quantity of this product in the cart (0 when none). */
  inCart: number;
  pending?: boolean;
  onAdd: (product: ProductCardData) => void;
  onOpen: (product: ProductCardData) => void;
}

const ROW_NAME_HEIGHT = 48; // two lines of Body strong
const ROW_BASE_HEIGHT = ROW_PADDING * 2 + ROW_NAME_HEIGHT + 24 + 20;
const CHIP_HEIGHT = 28;
export const ROW_GAP = 12;

/** The exact row height at the default font scale (used for getItemLayout), chip row included. */
export function rowHeight(product: Pick<ProductCardData, "stock_status">): number {
  return ROW_BASE_HEIGHT + (product.stock_status === "in_stock" ? 0 : CHIP_HEIGHT);
}

export interface ProductRowProps extends ProductItemProps {
  /** True at the default font scale: the row has the exact height rowHeight() reports. */
  fixedHeight?: boolean;
}

export const ProductRow = memo(function ProductRow({
  product,
  inCart,
  pending,
  onAdd,
  onOpen,
  fixedHeight = false,
}: ProductRowProps) {
  const name = displayName(product);
  const soldOut = product.stock_status === "out_of_stock";
  return (
    <View
      testID="product-row"
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          backgroundColor: colors.card,
          borderRadius: radius.lg,
          padding: ROW_PADDING,
        },
        shadow.card,
        fixedHeight ? { height: rowHeight(product) } : null,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${formatMoney(product.price)} plus ${formatGst(product.gst_rate)} GST${
          soldOut ? ", out of stock" : ""
        }`}
        onPress={() => onOpen(product)}
        style={{ flex: 1, flexDirection: "row", gap: ROW_PADDING, alignItems: "center" }}
      >
        <ProductImage path={product.thumb_url} icon={product.icon} name={name} width={72} height={72} />
        <View style={{ flex: 1 }}>
          <Text
            role="bodyStrong"
            numberOfLines={2}
            ellipsizeMode="tail"
            style={fixedHeight ? { height: ROW_NAME_HEIGHT } : undefined}
          >
            {name}
          </Text>
          <Text role="bodyStrong" numberOfLines={1} style={{ fontVariant: ["tabular-nums"] }}>
            {formatMoney(product.price)}
            <Text role="small" muted>
              {`  + ${formatGst(product.gst_rate)} GST`}
            </Text>
          </Text>
          <Text role="small" muted numberOfLines={1}>
            {[product.pack_size, `Min order ${product.moq}`].filter(Boolean).join(" · ")}
          </Text>
          {product.stock_status !== "in_stock" ? (
            <View style={{ marginTop: space.xs }}>
              <StockChip status={product.stock_status} />
            </View>
          ) : null}
        </View>
      </Pressable>
      {soldOut ? null : (
        <AddButton
          name={name}
          inCart={inCart}
          pending={pending}
          onAdd={() => onAdd(product)}
          onOpen={() => onOpen(product)}
        />
      )}
    </View>
  );
});

export interface ProductCardProps extends ProductItemProps {
  width: number;
}

/** Home grid cell: peach image tile, ADD overlapping its bottom-right corner. */
export const ProductCard = memo(function ProductCard({ product, inCart, pending, onAdd, onOpen, width }: ProductCardProps) {
  const name = displayName(product);
  const soldOut = product.stock_status === "out_of_stock";
  const discount = product.discount_label?.trim() || null;
  return (
    <View
      testID="product-card"
      style={[
        { width, backgroundColor: colors.card, borderRadius: radius.lg, padding: ROW_PADDING, gap: space.sm },
        shadow.card,
      ]}
    >
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name}, ${formatMoney(product.price)} plus ${formatGst(product.gst_rate)} GST${
            soldOut ? ", out of stock" : ""
          }${discount ? `, ${discount}` : ""}`}
          onPress={() => onOpen(product)}
        >
          <ProductImage path={product.thumb_url} icon={product.icon} name={name} height={104} />
          {discount ? (
            <View style={{ position: "absolute", top: space.sm, left: space.sm, right: space.sm }}>
              <DiscountTag label={discount} hidden numberOfLines={2} />
            </View>
          ) : null}
        </Pressable>
        {soldOut ? null : (
          <AddButton
            name={name}
            inCart={inCart}
            pending={pending}
            onAdd={() => onAdd(product)}
            onOpen={() => onOpen(product)}
            style={{ position: "absolute", right: 0, bottom: -22 }}
          />
        )}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${name}`} onPress={() => onOpen(product)} style={{ marginTop: space.md }}>
        <Text role="bodyStrong" numberOfLines={2} ellipsizeMode="tail">
          {name}
        </Text>
        <Text role="bodyStrong" style={{ fontVariant: ["tabular-nums"] }}>
          {formatMoney(product.price)}
        </Text>
        <Text role="small" muted numberOfLines={1}>
          {`Min order ${product.moq}`}
        </Text>
      </Pressable>
      {product.stock_status !== "in_stock" ? <StockChip status={product.stock_status} /> : null}
    </View>
  );
});

// ---------------------------------------------------------------------------------------------
// Product of the day

/** A label this short sits top right of the card; a longer one goes on the price line so it never squeezes the name. */
const TAG_TOP_RIGHT_MAX = 8;

export interface ProductOfTheDayProps {
  product: FeaturedCardData | null;
  onOpen: (product: FeaturedCardData) => void;
}

/** The owner's pick of the day: one white card that opens Product detail. Renders nothing when there is none. */
export function ProductOfTheDay({ product, onOpen }: ProductOfTheDayProps) {
  if (!product) return null;
  const name = displayName(product);
  const price = formatMoney(product.price);
  const label = product.discount_label?.trim() || null;
  const tagOnTop = label !== null && label.length <= TAG_TOP_RIGHT_MAX;
  return (
    <Pressable
      testID="product-of-the-day"
      accessibilityRole="button"
      accessibilityLabel={`Product of the day: ${name}, ${price}${label ? `, ${label}` : ""}`}
      onPress={() => onOpen(product)}
      style={[
        {
          flexDirection: "row",
          alignItems: "flex-start",
          gap: ROW_PADDING,
          backgroundColor: colors.card,
          borderRadius: radius.lg,
          padding: ROW_PADDING,
        },
        shadow.card,
      ]}
    >
      <ProductImage path={product.thumb_url} icon={product.icon} name={name} width={72} height={72} radius={radius.md} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text role="bodyStrong" numberOfLines={2} ellipsizeMode="tail">
          {name}
        </Text>
        <View testID="potd-price-row" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm }}>
          <Text role="bodyStrong" style={{ fontVariant: ["tabular-nums"] }}>
            {price}
          </Text>
          <Text role="small" muted>
            {`+ ${formatGst(product.gst_rate)} GST`}
          </Text>
          {label && !tagOnTop ? <DiscountTag label={label} /> : null}
        </View>
        {product.stock_status !== "in_stock" ? (
          <View style={{ marginTop: space.xs }}>
            <StockChip status={product.stock_status} />
          </View>
        ) : null}
      </View>
      {label && tagOnTop ? <DiscountTag label={label} /> : null}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------------------------
// Banner slot

const BANNER_WIDTH_RATIO = 0.88;
const BANNER_HEIGHT = 144;
const BANNER_GAP = 12;
/** The UI-SPEC dark strip behind banner text: 72% of #142033. */
const BANNER_STRIP = "rgba(20,32,51,0.72)";
/** Idle pager dot (UI-SPEC A Color list). */
const DOT_IDLE = "#dfe6f1";
const OFFER_LABEL = "Offer from the shop";

export interface BannerCardProps {
  banner: BannerData;
  width: number;
  onOpen?: (banner: BannerData) => void;
}

/** True when the banner opens a product or a category. */
export function bannerHasLink(banner: BannerData): boolean {
  return (banner.link_type === "product" || banner.link_type === "category") && Boolean(banner.link_id);
}

/** The banner's spoken label: "{title}. Opens {name}" for a link, the title alone otherwise. */
export function bannerLabel(banner: BannerData): string {
  const title = banner.title?.trim() || OFFER_LABEL;
  if (!bannerHasLink(banner)) return title;
  const target = banner.link_name?.trim() || (banner.link_type === "product" ? "the product" : "the category");
  return `${title}. Opens ${target}`;
}

/** One banner: the photo on the member's session, a dark text strip only when there is text. */
function BannerCard({ banner, width, onOpen }: BannerCardProps) {
  const token = usePhotoToken();
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const path = banner.image_url;
  const photoFailed = !path || failedPath === path;
  const showPhoto = Boolean(path) && Boolean(token) && !photoFailed;
  const title = banner.title?.trim() ?? "";
  const subtitle = banner.subtitle?.trim() ?? "";
  const hasText = title !== "" || subtitle !== "";
  const label = bannerLabel(banner);
  const linked = bannerHasLink(banner);

  const frame: ViewStyle = { width, height: BANNER_HEIGHT, borderRadius: radius.lg, overflow: "hidden" };

  const body = (
    <>
      <LinearGradient colors={colors.peachGradient} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} />
      {showPhoto && path && token ? (
        <Image
          source={{
            uri: `${apiBaseUrl()}${path}`,
            headers: { Authorization: `Bearer ${token}` },
            // The cache key is the token-free path, so a refreshed token does not refetch.
            cacheKey: path,
          }}
          cachePolicy="disk"
          contentFit="cover"
          accessibilityLabel={label}
          alt={label}
          onError={() => setFailedPath(path)}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
          testID="banner-photo"
        />
      ) : null}
      {photoFailed ? (
        // No photo or it failed: ink text on the peach card instead of the strip.
        hasText ? (
          <View style={{ flex: 1, justifyContent: "flex-end", padding: space.md }} testID="banner-fallback-text">
            {title ? (
              <Text role="heading" color={colors.ink} numberOfLines={2} ellipsizeMode="tail">
                {title}
              </Text>
            ) : null}
            {subtitle ? (
              <Text role="small" color={colors.ink} numberOfLines={2} ellipsizeMode="tail">
                {subtitle}
              </Text>
            ) : null}
          </View>
        ) : null
      ) : hasText ? (
        <View
          testID="banner-strip"
          style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: space.md, backgroundColor: BANNER_STRIP }}
        >
          {title ? (
            <Text role="heading" color={colors.white} numberOfLines={2} ellipsizeMode="tail">
              {title}
            </Text>
          ) : null}
          {subtitle ? (
            <Text role="small" color={colors.white} numberOfLines={2} ellipsizeMode="tail">
              {subtitle}
            </Text>
          ) : null}
        </View>
      ) : null}
    </>
  );

  if (linked && onOpen) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => onOpen(banner)}
        style={({ pressed }) => [frame, { opacity: pressed ? 0.9 : 1 }]}
        testID="banner-card"
      >
        {body}
      </Pressable>
    );
  }
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={frame} testID="banner-card">
      {body}
    </View>
  );
}

export interface BannerSlotProps {
  banners: BannerData[];
  /** Called with the banner when a banner that links to a product or category is pressed. */
  onOpen?: (banner: BannerData) => void;
}

/**
 * The owner's banners (UI-SPEC A6): a pager of cards that snap one by one, no auto-advance. The server
 * sends only banners that are on and in date, so the app does no date logic (D-17). With no banners it
 * renders nothing: no height and no gap. Meant to sit inside a screen padded by `space.md`; it reaches
 * the screen edges itself.
 */
export function BannerSlot({ banners, onOpen }: BannerSlotProps) {
  const { width: screenWidth } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  if (banners.length === 0) return null;

  const cardWidth = Math.round(screenWidth * BANNER_WIDTH_RATIO);
  const interval = cardWidth + BANNER_GAP;
  const many = banners.length > 1;

  return (
    <View testID="banner-slot" style={{ marginHorizontal: -space.md }}>
      <FlatList
        testID="banner-list"
        horizontal
        data={banners}
        keyExtractor={(banner) => banner.id}
        showsHorizontalScrollIndicator={false}
        snapToInterval={interval}
        snapToAlignment="start"
        decelerationRate="fast"
        contentContainerStyle={{ paddingHorizontal: space.md, gap: BANNER_GAP }}
        getItemLayout={(_data, i) => ({ length: interval, offset: interval * i, index: i })}
        onMomentumScrollEnd={(event) =>
          setIndex(Math.min(banners.length - 1, Math.max(0, Math.round(event.nativeEvent.contentOffset.x / interval))))
        }
        accessibilityValue={many ? { text: `Banner ${index + 1} of ${banners.length}` } : undefined}
        renderItem={({ item }) => <BannerCard banner={item} width={cardWidth} onOpen={onOpen} />}
      />
      {many ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ height: 24, marginTop: space.sm, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm }}
        >
          {banners.map((banner, i) => (
            <View
              key={banner.id}
              testID="banner-dot"
              style={{
                width: 8,
                height: 8,
                borderRadius: radius.pill,
                backgroundColor: i === index ? colors.accent : DOT_IDLE,
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
