// Cart tab (UI-SPEC A9). Shows the server cart: lines with steppers, the server's Subtotal, GST and
// Total, line problems in red, and a sticky footer with "Continue to checkout".
// Quantity taps show at once but become ONE absolute PUT after 400 ms (Pitfall 10). Removal is
// instant with a toast and "Undo removal". The app computes no authoritative amount (SEC-04, D-05).
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  cartErrorMessage,
  QUANTITY_DEBOUNCE_MS,
  useCart,
  useRemoveLine,
  useSetQuantity,
  useUndoRemove,
  type CartLine as CartLineData,
} from "../../../src/api/cart";
import { displayName } from "../../../src/api/catalogue";
import { reorderNoticeText, useReorderNotice } from "../../../src/api/orders";
import { CartLine, SummaryCard } from "../../../src/components/cart";
import { useToast } from "../../../src/components/Toast";
import { Button, Callout, EmptyState, ErrorState, ScreenHeader, Skeleton, Text } from "../../../src/components/ui";
import { errorMessage } from "../../../src/lib/api";
import { formatMoney, plural } from "../../../src/lib/format";
import { useOnline } from "../../../src/lib/online";
import { MAX_QTY } from "../../../src/lib/qty";
import { colors, space } from "../../../src/theme/tokens";

const CHANGED_NOTICE = "Some items in your cart changed. Check the items marked in red.";

/** The next valid quantity above `q` (moq + k x step), or null at the largest allowed. */
function nextUp(q: number, moq: number, step: number): number | null {
  const next = q < moq ? moq : moq + (Math.floor((q - moq) / step) + 1) * step;
  return next > MAX_QTY ? null : next;
}

/** The next valid quantity below `q`, or null when that would go under the minimum. */
function nextDown(q: number, moq: number, step: number): number | null {
  if (q <= moq) return null;
  const next = moq + (Math.ceil((q - moq) / step) - 1) * step;
  return next < moq ? null : next;
}

function TotalsSkeleton() {
  return (
    <View
      testID="skeleton-totals"
      style={{ height: 132, borderRadius: 24, backgroundColor: colors.skeleton, marginTop: space.md }}
    />
  );
}

export default function CartScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const online = useOnline();
  const { notice } = useLocalSearchParams<{ notice?: string }>();
  const cartQuery = useCart();
  const cart = cartQuery.data;
  const reorderNotice = useReorderNotice();

  const setQuantity = useSetQuantity({ debounceMs: QUANTITY_DEBOUNCE_MS });
  const removeLine = useRemoveLine();
  const undoRemove = useUndoRemove();

  // Quantities tapped but not yet answered by the server. They show instead of the server's quantity.
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [removing, setRemoving] = useState<Record<string, true>>({});

  const clearDraft = useCallback((productId: string, quantity: number) => {
    setDrafts((current) => {
      if (current[productId] !== quantity) return current; // newer taps are still waiting
      const { [productId]: _done, ...rest } = current;
      return rest;
    });
  }, []);

  const changeQuantity = (line: CartLineData, quantity: number) => {
    const id = line.product_id;
    setDrafts((current) => ({ ...current, [id]: quantity }));
    setQuantity.mutate(
      { productId: id, quantity },
      {
        onSuccess: (_cart, input) => clearDraft(id, input.quantity),
        onError: (error, input) => {
          clearDraft(id, input.quantity); // back to the last good quantity the server holds
          toast.show(cartErrorMessage(error, { moq: line.moq, qtyStep: line.qty_step }), { tone: "error" });
        },
      },
    );
  };

  const step = (line: CartLineData, direction: "up" | "down") => {
    const current = drafts[line.product_id] ?? line.quantity;
    if (direction === "up") {
      const next = nextUp(current, line.moq, line.qty_step);
      if (next !== null) changeQuantity(line, next);
      return;
    }
    const next = nextDown(current, line.moq, line.qty_step);
    if (next === null) {
      toast.show(`The minimum order is ${line.moq}. Use Remove to take it out of your cart.`, { tone: "info" });
      return;
    }
    changeQuantity(line, next);
  };

  const remove = (line: CartLineData) => {
    const id = line.product_id;
    const name = displayName(line);
    const quantity = line.quantity; // kept in memory only, for "Undo removal"
    setQuantity.cancel(id);
    setDrafts((current) => {
      const { [id]: _dropped, ...rest } = current;
      return rest;
    });
    setRemoving((current) => ({ ...current, [id]: true }));
    removeLine.mutateAsync(id).then(
      () => {
        setRemoving((current) => {
          const { [id]: _done, ...rest } = current;
          return rest;
        });
        toast.show(`Removed ${name}.`, {
          tone: "info",
          action: {
            label: "Undo removal",
            onPress: () => {
              undoRemove.mutateAsync({ productId: id, quantity }).catch((error: unknown) => {
                toast.show(cartErrorMessage(error, { moq: line.moq, qtyStep: line.qty_step }), { tone: "error" });
              });
            },
          },
        });
      },
      (error: unknown) => {
        setRemoving((current) => {
          const { [id]: _done, ...rest } = current;
          return rest;
        });
        toast.show(errorMessage(error), { tone: "error" });
      },
    );
  };

  const browse = () => router.push("/products");

  let body;
  let footer = null;

  if (cartQuery.isPending) {
    body = (
      <>
        <Skeleton rows={3} />
        <TotalsSkeleton />
      </>
    );
  } else if (!cart) {
    body = <ErrorState things="your cart" onRetry={() => void cartQuery.refetch()} />;
  } else if (cart.lines.length === 0) {
    body = (
      <EmptyState
        icon="cart-outline"
        title="Your cart is empty"
        body="Add products in bulk quantities."
        action={<Button label="Browse products" onPress={browse} />}
      />
    );
  } else {
    const hasIssues = cart.has_issues || cart.lines.some((line) => line.issues.length > 0);
    // A quantity, a removal or an undo still on its way to the server (WR-01): checkout waits for it,
    // so the order is always placed from the cart the member last saw.
    const waiting =
      Object.keys(drafts).length > 0 || Object.keys(removing).length > 0 || undoRemove.isPending;
    body = (
      <View style={{ gap: space.md }}>
        {notice === "cart_changed" && hasIssues ? <Callout tone="error">{CHANGED_NOTICE}</Callout> : null}
        {cart.lines.map((line) => (
          <CartLine
            key={line.product_id}
            line={line}
            quantity={drafts[line.product_id] ?? line.quantity}
            removing={removing[line.product_id] === true}
            onIncrement={() => step(line, "up")}
            onDecrement={() => step(line, "down")}
            onRemove={() => remove(line)}
          />
        ))}
        <SummaryCard subtotal={cart.subtotal} gst={cart.gst_total} total={cart.total} />
        <Text role="small" muted>
          The shop confirms the final prices and totals when you place the order.
        </Text>
      </View>
    );
    footer = (
      <View
        style={{
          backgroundColor: colors.white,
          borderTopWidth: 1,
          borderTopColor: colors.hairline,
          padding: space.md,
          gap: space.sm,
        }}
      >
        {!online ? (
          <FooterNote text="You are offline." />
        ) : hasIssues ? (
          <FooterNote text="Fix the items marked in red to continue." />
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <View style={{ flexShrink: 1 }} accessibilityLiveRegion="polite">
            <Text role="heading" numberOfLines={1}>
              {formatMoney(cart.total)}
            </Text>
            <Text role="small" muted>
              incl. GST
            </Text>
          </View>
          <Button
            label="Continue to checkout"
            disabled={hasIssues || !online || waiting}
            onPress={() => router.push("/checkout")}
            style={{ flex: 1 }}
          />
        </View>
      </View>
    );
  }

  // After a reorder: what could not be copied into the cart (UI-SPEC "Cart after Reorder").
  const skippedNotice =
    cart && reorderNotice.skipped.length > 0 ? (
      <View style={{ marginBottom: space.md }}>
        <Callout tone="info" action={<Button variant="text" label="Hide notice" onPress={reorderNotice.hide} />}>
          {reorderNoticeText(reorderNotice.skipped)}
        </Callout>
      </View>
    ) : null;

  const count = cart && cart.lines.length > 0 ? plural(cart.item_count, "item") : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScreenHeader
        title="Cart"
        right={
          count ? (
            <Text role="small" muted style={{ paddingRight: space.md }}>
              {count}
            </Text>
          ) : null
        }
      />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: space.md, paddingBottom: space.lg }}
        keyboardShouldPersistTaps="handled"
      >
        {skippedNotice}
        {body}
      </ScrollView>
      {footer}
    </View>
  );
}

function FooterNote({ text }: { text: string }) {
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
      <Ionicons
        name="alert-circle"
        size={18}
        color={colors.destructive}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <Text role="small" color={colors.destructive} style={{ flex: 1 }}>
        {text}
      </Text>
    </View>
  );
}
