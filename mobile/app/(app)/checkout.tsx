// Checkout (UI-SPEC A10, Phase 4 A1). The delivery address is pre-filled from the account and editable
// for this order only; notes are optional. "Place order" sends ONLY the address, the notes and the
// payment method with one Idempotency-Key that is created when this screen opens and reused for every
// retry (SEC-04, D-08, T-03-72, T-03-73). Every amount shown is the server's string. "Pay later on
// credit" is offered only when GET /me says so; the server decides (403 credit_not_allowed, T-04-120).
import { randomUUID } from "expo-crypto";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, ScrollView, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";

import { cartKey, useCart } from "../../src/api/cart";
import { useMe } from "../../src/api/me";
import { type PaymentMethod, usePlaceOrder } from "../../src/api/orders";
import { useAuth } from "../../src/auth/AuthProvider";
import { SummaryCard } from "../../src/components/cart";
import { PaymentOptionRow } from "../../src/components/payment";
import { Button, Callout, EmptyState, ErrorState, ScreenHeader, Skeleton, Text, TextField } from "../../src/components/ui";
import { ApiError, errorMessage } from "../../src/lib/api";
import { formatMoney } from "../../src/lib/format";
import { useOnline } from "../../src/lib/online";
import { colors, radius, space } from "../../src/theme/tokens";

const MAX_TEXT = 500;
const COUNTER_FROM = 400;

const PAYMENT_NOTE: Record<PaymentMethod, string> = {
  online: "You pay on the next screen. If you do not pay in time, the order is cancelled and the items go back on the shelf.",
  credit: "The shop confirms credit orders before it sends them.",
};

type PlaceFailure =
  | { kind: "empty" }
  | { kind: "busy" }
  | { kind: "network" }
  | { kind: "creditNotAllowed" }
  | { kind: "other"; message: string };

function Card({ title, children, onLayoutY }: { title: string; children: React.ReactNode; onLayoutY?: (y: number) => void }) {
  return (
    <View
      onLayout={(event) => onLayoutY?.(event.nativeEvent.layout.y)}
      style={{ backgroundColor: colors.card, borderRadius: radius.lg, padding: space.md, gap: space.sm }}
    >
      <Text role="heading" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function Counter({ length }: { length: number }) {
  if (length < COUNTER_FROM) return null;
  return (
    <Text role="small" muted accessibilityLiveRegion="polite" style={{ textAlign: "right" }}>
      {`${length} / ${MAX_TEXT}`}
    </Text>
  );
}

export default function CheckoutScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const online = useOnline();
  const cartQuery = useCart();
  const cart = cartQuery.data;
  const placeOrder = usePlaceOrder();
  const meQuery = useMe();
  const creditAllowed = meQuery.data?.credit_allowed === true;

  // One key per visit to this screen; every retry of this order reuses it (T-03-73).
  const [idempotencyKey] = useState(() => randomUUID());
  const [address, setAddress] = useState(me?.address ?? "");
  const [notes, setNotes] = useState("");
  // Pay online unless the member picks credit. Kept while the address and notes are edited.
  const [choice, setChoice] = useState<PaymentMethod>("online");
  // Credit counts only while the server says it is allowed (it may be switched off while this is open).
  const method: PaymentMethod = creditAllowed && choice === "credit" ? "credit" : "online";
  const [addressError, setAddressError] = useState<string | undefined>();
  const [failure, setFailure] = useState<PlaceFailure | null>(null);
  const placing = placeOrder.isPending;
  const placed = placeOrder.isSuccess;

  // The focused field scrolls into view above the keyboard.
  const scroll = useRef<ScrollViewInstance>(null);
  const addressY = useRef(0);
  const notesY = useRef(0);
  const scrollTo = (y: number) => scroll.current?.scrollTo({ y: Math.max(0, y - space.md), animated: true });

  // While the order is being placed Android back is ignored (UI-SPEC: loading | Place order).
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => placing);
    return () => subscription.remove();
  }, [placing]);

  const submit = () => {
    if (placing || !online) return;
    if (address.trim() === "") {
      setAddressError("Enter a delivery address.");
      scrollTo(addressY.current);
      return;
    }
    setAddressError(undefined);
    setFailure(null);
    placeOrder.mutate(
      { deliveryAddress: address, notes, paymentMethod: method, idempotencyKey },
      {
        // Credit has nothing to pay now: straight to Confirmation. Online goes on to the Payment screen.
        onSuccess: (order) =>
          router.replace(order.payment_method === "credit" ? `/confirmation/${order.id}` : `/payment/${order.id}`),
        onError: (error) => {
          if (error instanceof ApiError) {
            if (error.status === 403 && error.code === "credit_not_allowed") {
              // The owner switched credit off meanwhile: back to Pay online and ask for the fresh answer.
              setChoice("online");
              void meQuery.refetch();
              setFailure({ kind: "creditNotAllowed" });
              return;
            }
            if (error.status === 409 && error.code === "cart_invalid") {
              // The cart is marked and shown again: back to Cart with the red lines.
              void queryClient.invalidateQueries({ queryKey: cartKey });
              router.dismissTo({ pathname: "/cart", params: { notice: "cart_changed" } });
              return;
            }
            if (error.status === 409 && error.code === "cart_empty") {
              void queryClient.invalidateQueries({ queryKey: cartKey });
              setFailure({ kind: "empty" });
              return;
            }
            if (error.code === "busy_try_again") {
              setFailure({ kind: "busy" });
              return;
            }
            if (error.code === "address_required") {
              setAddressError("Enter a delivery address.");
              scrollTo(addressY.current);
              return;
            }
            if (error.status === 0 && error.code === "network_error") {
              setFailure({ kind: "network" });
              return;
            }
          }
          setFailure({ kind: "other", message: errorMessage(error) });
        },
      },
    );
  };

  let body;
  let footer = null;

  if (cartQuery.isPending) {
    body = <Skeleton rows={3} />;
  } else if (!cart) {
    body = <ErrorState things="your cart" onRetry={() => void cartQuery.refetch()} />;
  } else if (cart.lines.length === 0 && !placed) {
    body = (
      <EmptyState
        icon="cart-outline"
        title="Your cart is empty"
        body="Add products in bulk quantities."
        action={<Button label="Browse products" onPress={() => router.replace("/products")} />}
      />
    );
  } else {
    body = (
      <View style={{ gap: space.md }}>
        <Card title="Delivery address" onLayoutY={(y) => (addressY.current = y)}>
          <TextField
            label="Delivery address"
            required
            multiline
            maxLength={MAX_TEXT}
            value={address}
            onChangeText={(text) => {
              setAddress(text);
              if (addressError && text.trim() !== "") setAddressError(undefined);
            }}
            onFocus={() => scrollTo(addressY.current)}
            onBlur={() => setAddressError(address.trim() === "" ? "Enter a delivery address." : undefined)}
            error={addressError}
            hint="Pre-filled from your account. Change it here only for this order."
            autoComplete="street-address"
            textContentType="fullStreetAddress"
          />
          <Counter length={address.length} />
        </Card>
        <Card title="Notes (optional)" onLayoutY={(y) => (notesY.current = y)}>
          <TextField
            label="Notes"
            multiline
            maxLength={MAX_TEXT}
            value={notes}
            onChangeText={setNotes}
            onFocus={() => scrollTo(notesY.current)}
            placeholder="For example: deliver before noon"
          />
          <Counter length={notes.length} />
        </Card>
        <Card title="Payment">
          {creditAllowed ? (
            <View accessibilityRole="radiogroup" style={{ gap: space.sm }}>
              <PaymentOptionRow
                title="Pay online"
                hint="UPI, cards and net banking"
                selected={method === "online"}
                onPress={() => setChoice("online")}
              />
              <PaymentOptionRow
                title="Pay later on credit"
                hint="You pay the shop yourself later. The shop will tell you how."
                selected={method === "credit"}
                onPress={() => setChoice("credit")}
              />
            </View>
          ) : (
            <PaymentOptionRow title="Pay online" hint="UPI, cards and net banking" selected readOnly />
          )}
          <Text role="small" muted>
            {PAYMENT_NOTE[method]}
          </Text>
        </Card>
        <SummaryCard subtotal={cart.subtotal} gst={cart.gst_total} total={cart.total} itemCount={cart.item_count} />
        <Text role="small" muted>
          The shop re-checks prices and stock when you place the order.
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
          paddingBottom: space.md + insets.bottom,
          gap: space.sm,
        }}
      >
        {!online ? (
          <Callout tone="error">You are offline. Connect to the internet to place your order.</Callout>
        ) : failure ? (
          <FailureCallout
            failure={failure}
            onBrowse={() => router.replace("/products")}
            onOrders={() => router.push("/orders")}
            onRetry={submit}
          />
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
            label={method === "credit" ? "Place order on credit" : "Place order"}
            pendingLabel="Placing order…"
            pending={placing}
            disabled={!online || cart.lines.length === 0}
            onPress={submit}
            style={{ flex: 1 }}
          />
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScreenHeader title="Checkout" backLabel="cart" onBack={() => router.back()} />
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {body}
      </ScrollView>
      {footer}
      {placing ? (
        <View
          testID="placing-overlay"
          accessible
          accessibilityViewIsModal
          accessibilityLabel="Placing order"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: colors.scrim,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ActivityIndicator size="large" color={colors.white} />
        </View>
      ) : null}
    </View>
  );
}

function FailureCallout({
  failure,
  onBrowse,
  onOrders,
  onRetry,
}: {
  failure: PlaceFailure;
  onBrowse: () => void;
  onOrders: () => void;
  onRetry: () => void;
}) {
  switch (failure.kind) {
    case "empty":
      return (
        <Callout tone="error" action={<Button variant="secondary" label="Browse products" onPress={onBrowse} />}>
          Your cart is empty.
        </Callout>
      );
    case "busy":
      return (
        <Callout
          tone="error"
          action={<Button variant="secondary" label="Try placing order again" onPress={onRetry} />}
        >
          The shop is busy right now. Nothing was ordered. Try placing the order again.
        </Callout>
      );
    case "network":
      return (
        <Callout
          tone="error"
          action={
            <View style={{ gap: space.sm, alignSelf: "stretch" }}>
              <Button variant="secondary" label="View my orders" onPress={onOrders} />
              <Button variant="secondary" label="Try placing order again" onPress={onRetry} />
            </View>
          }
        >
          We could not confirm your order. Check My orders before you try again.
        </Callout>
      );
    case "creditNotAllowed":
      return <Callout tone="error">Pay later on credit is not available for your account. Choose Pay online.</Callout>;
    case "other":
      return <Callout tone="error">{failure.message}</Callout>;
  }
}
