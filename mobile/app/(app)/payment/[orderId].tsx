// Payment (UI-SPEC A2, D-01, D-03, D-04). "Pay" asks the server for a one-time checkout page, opens it
// in the in-app browser and, when the browser closes by any route, re-reads the order. Only the order
// read from the server can say "paid": the deep link's `result` just picks the first message (T-04-114).
// No back button: Android back goes to the Orders tab, never into Checkout, and is ignored while the
// payment is being opened or checked.
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, BackHandler, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  PAYMENT_POLL_MAX,
  PAYMENT_POLL_MS,
  isOrderId,
  ordersListKey,
  syncPayment,
  useOrder,
  usePaymentSession,
  useReorder,
  type OrderOut,
} from "../../../src/api/orders";
import { PaymentResultView, type ResultAction } from "../../../src/components/payment";
import { PaymentChip } from "../../../src/components/status";
import { useToast } from "../../../src/components/Toast";
import { Button, EmptyState, ErrorState, ScreenHeader, Skeleton, Text } from "../../../src/components/ui";
import { ApiError, errorMessage } from "../../../src/lib/api";
import { formatDeadline, formatMoney } from "../../../src/lib/format";
import { isOnline, OFFLINE_CODE, OFFLINE_MESSAGE, useOnline } from "../../../src/lib/online";
import { type CheckoutOutcome, isPaymentResult, openCheckout, type PaymentResult } from "../../../src/lib/payment";
import { colors, space } from "../../../src/theme/tokens";

type Phase = "ready" | "opening" | "checking" | "unconfirmed";
/** "single": one read after the page said "dismissed". "poll": 3 s x 10 until the server says. */
type CheckMode = "single" | "poll";

/** A deep link that arrives within this time of the browser ending is the same return, not a new one. */
const SAME_RETURN_MS = 5000;
const SLOW_OPEN_MS = 10_000;

const NOT_SET_UP = "Online payment is not set up yet. Your order is saved. Please call the shop to pay.";
const COULD_NOT_OPEN = "We could not open the payment page. Nothing was charged. Try again in a moment.";
const NOT_COMPLETED = "Payment was not completed. Your order is still waiting.";

/** UI-SPEC A5: a cancelled order the member has paid for. The refund wording is only for a recorded refund. */
const CANCELLED_AFTER_PAID =
  "This order was cancelled after you paid. The shop will return your money. If you do not hear from the shop, please call.";
const REFUNDED_NOTE = "Your payment was refunded. Banks usually show it in 5 to 7 working days.";

type PaymentView = "paid" | "ended" | "cancelledPaid" | "failed" | "ready" | "notfound";

/** What the order itself says the member can do now. The server's answer is the only truth. */
function viewFor(order: OrderOut): PaymentView {
  if (order.payment_method !== "online") return "notfound";
  if (order.status === "cancelled") {
    // Money was taken (a late payment, a cancel after paying, or a refund): never say "the time ran out".
    return order.needs_review || order.payment_state === "paid" || order.payment_state === "refunded"
      ? "cancelledPaid"
      : "ended";
  }
  if (order.payment_state === "paid") return "paid";
  if (order.status !== "placed") return "notfound";
  if (!order.can_pay) return "ended"; // deadline passed, the sweep has not cancelled it yet
  if (order.payment_state === "failed") return "failed";
  if (order.payment_state === "pending") return "ready";
  return "notfound";
}

export default function PaymentScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const online = useOnline();
  const { orderId, result: resultParam } = useLocalSearchParams<{ orderId: string; result?: string }>();
  const queryClient = useQueryClient();
  const orderQuery = useOrder(orderId);
  const order = orderQuery.data;
  const { refetch } = orderQuery;
  const paymentSession = usePaymentSession();
  const reorder = useReorder();

  const [phase, setPhase] = useState<Phase>("ready");
  const [mode, setMode] = useState<CheckMode>("poll");
  const [round, setRound] = useState(0);
  const [slow, setSlow] = useState(false);
  const [notSetUp, setNotSetUp] = useState(false);
  const [couldNotOpen, setCouldNotOpen] = useState(false);

  // Mirrors of the state for callbacks that must see the latest value (timers, back button, deep link).
  const phaseRef = useRef<Phase>("ready");
  const modeRef = useRef<CheckMode>("poll");
  const hintRef = useRef<PaymentResult | null>(null);
  const readsRef = useRef(0);
  const inFlightRef = useRef(false);
  const endedAtRef = useRef(0);
  const redirectedRef = useRef(false);
  const invalidatedRef = useRef("");

  const moveTo = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  /** Starts "Checking your payment": a single look, or a polling round of 3 s x 10. */
  const startChecking = useCallback(
    (poll: boolean, hint: PaymentResult | null) => {
      hintRef.current = hint;
      modeRef.current = poll ? "poll" : "single";
      readsRef.current = 0;
      setMode(modeRef.current);
      setRound((value) => value + 1);
      moveTo("checking");
    },
    [moveTo],
  );

  /** The browser session ended (by the deep link, the page's link or the system close): ask the server. */
  const browserEnded = useCallback(
    (outcome: CheckoutOutcome) => {
      const hint = outcome.result;
      // Only the page's own "dismissed" (the member closed Razorpay without paying) is a single look.
      // Everything else keeps asking for 30 s (UI-23, UI-24), including a browser that closed with no
      // verdict: on Android that is the normal return from a UPI app, where money may be on its way
      // and the webhook has not landed yet. "Checking your payment" has no Pay button and says "Do not
      // pay again"; if the 30 s end unanswered, "We have not heard from the bank yet" says it too.
      const poll = hint !== "dismissed";
      startChecking(poll, hint);
    },
    [startChecking],
  );

  // ---- reading the order ---------------------------------------------------------------------

  /** One look at the server's order. `counted` reads use up the 10 of a polling round. */
  const readOrder = useCallback(
    async (counted: boolean) => {
      if (inFlightRef.current || phaseRef.current !== "checking") return;
      inFlightRef.current = true;
      let fresh: OrderOut | undefined;
      // First ask the server to look at Razorpay directly (a backstop for a webhook that is late
      // or missing); best effort, the order read below still answers with what the server knows.
      let synced: string | null = null;
      try {
        if (isOrderId(orderId)) {
          synced = (await syncPayment(orderId)).result;
        }
      } catch {
        synced = null;
      }
      try {
        const answer = await refetch();
        fresh = answer.isError ? undefined : answer.data;
      } catch {
        fresh = undefined;
      } finally {
        inFlightRef.current = false;
      }
      if (phaseRef.current !== "checking") return; // the screen moved on while we waited
      if (counted) readsRef.current += 1;

      if (fresh && (fresh.status === "cancelled" || fresh.payment_state === "paid")) {
        moveTo("ready"); // paid replaces the screen (below); cancelled shows "This order was cancelled"
        return;
      }
      const failed = fresh?.payment_state === "failed";
      if (modeRef.current === "single") {
        moveTo("ready");
        if (!failed) toast.show(NOT_COMPLETED, { tone: "info" });
        return;
      }
      // The page said failed, or Razorpay just told the server this attempt failed: no more waiting.
      if (failed && (hintRef.current === "failed" || synced === "failed")) {
        moveTo("ready");
        return;
      }
      if (readsRef.current >= PAYMENT_POLL_MAX) {
        moveTo(failed ? "ready" : "unconfirmed");
      }
    },
    [orderId, refetch, moveTo, toast],
  );

  // While checking: one read straight away, then every 3 s (poll mode). Paused while offline; the
  // count of reads is kept, so a reconnect continues the same round.
  useEffect(() => {
    if (phase !== "checking" || !online) return;
    void readOrder(false);
    if (mode === "single") return;
    const timer = setInterval(() => void readOrder(true), PAYMENT_POLL_MS);
    return () => clearInterval(timer);
  }, [phase, round, mode, online, readOrder]);

  // Returning to the foreground while checking: one more read, not counted.
  useEffect(() => {
    if (phase !== "checking") return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void readOrder(false);
    });
    return () => subscription.remove();
  }, [phase, readOrder]);

  // The server says Paid or Cancelled: My orders was last read when the order was placed ("Payment
  // pending"), so it is marked stale now. This screen's own order is already fresh (same cache entry
  // as Order detail). Once per outcome, so the read it causes cannot loop.
  useEffect(() => {
    if (!order) return;
    if (order.payment_state !== "paid" && order.status !== "cancelled") return;
    const outcome = `${order.status}|${order.payment_state}`;
    if (invalidatedRef.current === outcome) return;
    invalidatedRef.current = outcome;
    void queryClient.invalidateQueries({ queryKey: ordersListKey });
  }, [order, queryClient]);

  // Paid: the screen replaces itself with Confirmation. A payment on a cancelled order is not "paid" here.
  useEffect(() => {
    if (!order || redirectedRef.current) return;
    if (viewFor(order) === "paid") {
      redirectedRef.current = true;
      router.replace(`/confirmation/${order.id}`);
    }
  }, [order, router]);

  // ---- the deep link -------------------------------------------------------------------------

  // `wholesale://payment-result` lands on the route (app)/payment-result, which brings the member back
  // here with ?result=. It only matters when no browser session of ours is open or just ended.
  useEffect(() => {
    if (!isPaymentResult(resultParam)) return;
    if (phaseRef.current === "opening" || phaseRef.current === "checking") return;
    if (Date.now() - endedAtRef.current < SAME_RETURN_MS) return;
    endedAtRef.current = Date.now();
    browserEnded({ type: "success", result: resultParam });
  }, [resultParam, browserEnded]);

  // ---- back button and slow-open note ---------------------------------------------------------

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (phaseRef.current === "opening" || phaseRef.current === "checking") return true; // ignored
      router.replace("/orders");
      return true;
    });
    return () => subscription.remove();
  }, [router]);

  useEffect(() => {
    if (phase !== "opening") {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), SLOW_OPEN_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  // ---- paying --------------------------------------------------------------------------------

  const pay = useCallback(async () => {
    if (!order || phaseRef.current === "opening") return;
    if (!isOnline()) {
      toast.show(OFFLINE_MESSAGE, { tone: "error" });
      return;
    }
    setCouldNotOpen(false);
    moveTo("opening");
    try {
      const created = await paymentSession.mutateAsync(order.id);
      const outcome = await openCheckout(created.path);
      endedAtRef.current = Date.now();
      browserEnded(outcome);
    } catch (error) {
      moveTo("ready");
      if (error instanceof ApiError && error.code === "payments_not_configured") {
        setNotSetUp(true);
      } else if (error instanceof ApiError && error.code === OFFLINE_CODE) {
        toast.show(OFFLINE_MESSAGE, { tone: "error" });
      } else if (error instanceof ApiError && (error.status === 404 || error.code === "not_payable")) {
        void refetch(); // the order changed under us: the screen shows what it is now
      } else {
        setCouldNotOpen(true);
      }
    }
  }, [order, toast, moveTo, paymentSession, browserEnded, refetch]);

  const checkAgain = useCallback(() => {
    if (!isOnline()) {
      toast.show(OFFLINE_MESSAGE, { tone: "error" });
      return;
    }
    startChecking(true, null); // "Check payment again" is a full 30 s round, not a single look
  }, [startChecking, toast]);

  const toOrders = () => router.replace("/orders");

  const reorderItems = (id: string) => {
    reorder.mutate(id, {
      onSuccess: () => router.replace("/cart"),
      onError: (error) => toast.show(errorMessage(error), { tone: "error" }),
    });
  };

  // ---- what to show --------------------------------------------------------------------------

  const notFound =
    orderQuery.error instanceof ApiError && (orderQuery.error.status === 404 || orderQuery.error.status === 422);

  let body;
  if (notFound) {
    body = <NotFound onPress={toOrders} />;
  } else if (orderQuery.isPending) {
    body = <Skeleton rows={2} />;
  } else if (!order) {
    body = <ErrorState things="this order" onRetry={() => void refetch()} />;
  } else {
    const view = viewFor(order);
    const total = formatMoney(order.total);
    const deadline = order.payment_due_at ? formatDeadline(order.payment_due_at) : null;
    const goToOrders: ResultAction = { label: "Go to my orders", onPress: toOrders };

    if (view === "notfound") {
      body = <NotFound onPress={toOrders} />;
    } else if (view === "paid") {
      body = <Skeleton rows={2} />; // replaced by Confirmation a moment later
    } else if (view === "ended") {
      body = (
        <PaymentResultView
          icon="time-outline"
          heading="This order was cancelled"
          body="The payment time ran out, so the items went back on the shelf. You can order them again."
          primary={{
            label: "Reorder items",
            pendingLabel: "Adding items",
            pending: reorder.isPending,
            onPress: () => reorderItems(order.id),
          }}
          secondary={goToOrders}
        />
      );
    } else if (view === "cancelledPaid") {
      const refunded = order.payment_state === "refunded" && !order.needs_review;
      body = (
        <PaymentResultView
          icon="information-circle-outline"
          tone="warning"
          heading="This order was cancelled"
          callout={{ tone: refunded ? "info" : "warning", text: refunded ? REFUNDED_NOTE : CANCELLED_AFTER_PAID }}
          primary={{
            label: "Reorder items",
            pendingLabel: "Adding items",
            pending: reorder.isPending,
            onPress: () => reorderItems(order.id),
          }}
          secondary={goToOrders}
        />
      );
    } else if (phase === "checking") {
      body = (
        <PaymentResultView
          icon="card-outline"
          busy
          heading="Checking your payment…"
          body="Please wait. Do not pay again."
        />
      );
    } else if (phase === "unconfirmed") {
      body = (
        <PaymentResultView
          icon="warning-outline"
          tone="warning"
          heading="We have not heard from the bank yet"
          callout={{
            tone: "warning",
            text: "If money was taken, this order will turn to Paid on its own, usually within a few minutes. Do not pay twice.",
          }}
          primary={{ label: "Check payment again", onPress: checkAgain }}
          secondary={goToOrders}
        />
      );
    } else {
      const opening = phase === "opening";
      const callout = couldNotOpen
        ? { tone: "error" as const, text: COULD_NOT_OPEN }
        : notSetUp
          ? { tone: "warning" as const, text: NOT_SET_UP }
          : view === "ready" && deadline
            ? {
                tone: "warning" as const,
                text: `Pay before ${deadline}. After that the order is cancelled and the items go back on the shelf.`,
              }
            : undefined;
      if (view === "failed") {
        body = (
          <PaymentResultView
            icon="close-circle"
            tone="danger"
            summary={<PaymentChip paymentState={order.payment_state} />}
            heading="The payment did not go through"
            body={`If money left your account, your bank will return it, usually in 5 to 7 working days.${
              deadline ? ` Your order is still saved until ${deadline}.` : ""
            }`}
            note={opening && slow ? "Still opening. This can take a moment." : undefined}
            callout={callout}
            primary={{
              label: "Try payment again",
              pendingLabel: "Opening payment…",
              pending: opening,
              disabled: notSetUp,
              onPress: () => void pay(),
            }}
            secondary={goToOrders}
          />
        );
      } else {
        body = (
          <PaymentResultView
            icon="card-outline"
            summary={
              <>
                <Text role="body" muted>{`Order ${order.order_no}`}</Text>
                <Text
                  role="display"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  accessibilityLabel={`Total ${total}`}
                >
                  {total}
                </Text>
                <PaymentChip paymentState={order.payment_state} />
              </>
            }
            note={opening && slow ? "Still opening. This can take a moment." : undefined}
            callout={callout}
            primary={{
              label: `Pay ${total} now`,
              pendingLabel: "Opening payment…",
              pending: opening,
              disabled: notSetUp,
              onPress: () => void pay(),
            }}
            secondary={goToOrders}
          />
        );
      }
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}>
      <ScreenHeader title="Payment" />
      <ScrollView
        contentContainerStyle={{ padding: space.md, paddingBottom: space.lg + insets.bottom }}
        keyboardShouldPersistTaps="handled"
      >
        {body}
      </ScrollView>
    </View>
  );
}

function NotFound({ onPress }: { onPress: () => void }) {
  return (
    <EmptyState
      icon="receipt-outline"
      title="We could not find that order"
      body="It may have been removed."
      action={<Button label="Go to my orders" onPress={onPress} />}
    />
  );
}
