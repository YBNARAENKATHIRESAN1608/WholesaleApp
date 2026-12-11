import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { useToast } from "../../components/Toast";
import { ApiError } from "../../lib/api";
import { genericMessage } from "../../lib/formErrors";
import { formatDateTime, formatMoney } from "../../lib/format";
import {
  invalidateOrders,
  markOrderPaid,
  markOrderRefunded,
  orderKeys,
  type AdminOrderOut,
  type ExpectedPaymentState,
} from "./api";
import { MarkPaymentDialog, NOTE_MAX, type PaymentActionKind } from "./MarkPaymentDialog";
import { PaymentBadge } from "./PaymentBadge";
import "./orders-payments.css";

const HELP_WAITING = "Waiting for the retailer to pay.";
const HELP_FAILED = "The retailer's last payment failed.";
const HELP_DONE = "Nothing more to do here.";
const HELP_CREDIT = "Use this when the retailer has paid you outside the app.";
const HELP_STRANDED =
  "This order was confirmed before it was paid, so the retailer can no longer pay it in the app. If they paid you another way, mark it paid.";
const HELP_REFUND = "Refund the money in the Razorpay dashboard first. This only records it here.";
const PAYMENT_CHANGED = "This payment was changed by someone else. Reload to see the latest.";
const NOTE_TOO_LONG = `Use ${NOTE_MAX} characters or fewer.`;

function businessOf(order: AdminOrderOut): string {
  return order.member.business_name ?? order.member.username ?? "The retailer";
}

/** An online order confirmed (or further) while unpaid: the app can no longer take its payment. */
function isStranded(order: AdminOrderOut): boolean {
  return (
    order.payment_method !== "credit" &&
    (order.payment_state === "pending" || order.payment_state === "failed") &&
    order.status !== "placed" &&
    order.status !== "cancelled"
  );
}

/** The action this order's payment allows now; the server checks it again (T-04-93). */
function actionFor(order: AdminOrderOut): PaymentActionKind | null {
  if (order.payment_state === "credit_unpaid") return "paid";
  // An online order that left Placed without being paid can only be settled by the shop (server rule).
  if (isStranded(order)) return "paid";
  if (order.payment_state === "paid" && order.payment_method !== "credit") return "refunded";
  return null;
}

/** The one line under the rows when there is nothing to press (the buttons bring their own help). */
function stateHelp(order: AdminOrderOut): string | null {
  const credit = order.payment_method === "credit";
  switch (order.payment_state) {
    case "pending":
      return credit ? null : HELP_WAITING;
    case "failed":
      return HELP_FAILED;
    case "refunded":
      return HELP_DONE;
    case "paid":
      return credit ? HELP_DONE : null;
    default:
      return null;
  }
}

interface Asked {
  kind: PaymentActionKind;
  /** A new number per ask, so the dialog starts with an empty note each time. */
  n: number;
  open: boolean;
}

/**
 * The Payment card (UI-SPEC B6). Every saved text (failure reason, note, payment id) is rendered as
 * React text and never as HTML (T-04-90). The owner can mark a credit order paid or record a refund;
 * both send the state the page showed, and a stale page locks the buttons until it is reloaded.
 */
export function PaymentCard({ order, onReload }: { order: AdminOrderOut; onReload: () => Promise<{ isError: boolean }> }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);

  const act = useMutation({
    mutationFn: ({ kind, note }: { kind: PaymentActionKind; note: string | null }) => {
      const expected: ExpectedPaymentState =
        kind === "paid" ? (order.payment_state as ExpectedPaymentState) : "paid";
      return kind === "paid"
        ? markOrderPaid(order.id, note, expected)
        : markOrderRefunded(order.id, note, expected);
    },
    onSuccess: (saved, { kind }) => {
      queryClient.setQueryData(orderKeys.one(order.id), saved);
      setAsked((previous) => (previous ? { ...previous, open: false } : previous));
      if (kind === "refunded") {
        toast.success(`Order ${saved.order_no} is marked as refunded.`);
      } else if (!order.invoice && saved.invoice) {
        toast.success(`Order ${saved.order_no} is marked as paid. Invoice ${saved.invoice.number} created.`);
      } else {
        toast.success(`Order ${saved.order_no} is marked as paid.`);
      }
      void invalidateOrders(queryClient, order.id);
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        error.status === 409 &&
        (error.code === "payment_changed" || error.code === "payment_action_not_allowed")
      ) {
        setAsked((previous) => (previous ? { ...previous, open: false } : previous));
        setConflict(true);
        return;
      }
      if (error instanceof ApiError && error.status === 404) {
        // The order is gone: close, and the reload shows the not found message.
        setAsked((previous) => (previous ? { ...previous, open: false } : previous));
        void invalidateOrders(queryClient, order.id);
        return;
      }
      if (error instanceof ApiError && error.status === 422) {
        setDialogError(NOTE_TOO_LONG);
        return;
      }
      setDialogError(genericMessage(error));
    },
  });

  function ask(kind: PaymentActionKind) {
    setDialogError(null);
    act.reset();
    setAsked((previous) => ({ kind, n: (previous?.n ?? 0) + 1, open: true }));
  }

  async function reload() {
    setReloading(true);
    try {
      const result = await onReload();
      if (!result.isError) setConflict(false);
    } finally {
      setReloading(false);
    }
  }

  const { payment } = order;
  const credit = order.payment_method === "credit";
  const paidAt = payment?.paid_at ?? order.paid_at;
  const refundedAt = payment?.refunded_at ?? order.refunded_at;
  const rows: Array<{ label: string; value: ReactNode }> = [
    { label: "Method", value: credit ? "On credit" : "Online (Razorpay)" },
    {
      label: "Status",
      value:
        order.payment_state === "none" ? (
          <span className="text-muted">No payment recorded</span>
        ) : (
          <span className="payment-badges">
            <PaymentBadge state={order.payment_state} />
          </span>
        ),
    },
    { label: "Amount", value: formatMoney(payment?.amount ?? order.total) },
  ];
  if (paidAt) rows.push({ label: "Paid on", value: formatDateTime(paidAt) });
  if (refundedAt) rows.push({ label: "Refunded on", value: formatDateTime(refundedAt) });
  if (!credit && payment?.razorpay_payment_id) {
    rows.push({ label: "Razorpay payment ID", value: <span className="payment-id">{payment.razorpay_payment_id}</span> });
  }
  if (order.payment_state === "failed" && payment?.failure_reason) {
    rows.push({
      label: "Last failure",
      value: <span className="text-small text-muted payment-text">{payment.failure_reason}</span>,
    });
  }
  if (payment && payment.attempts >= 2) rows.push({ label: "Attempts", value: String(payment.attempts) });
  if (payment?.note) rows.push({ label: "Note", value: <span className="payment-text">{payment.note}</span> });

  const action = actionFor(order);
  const help =
    action === "paid"
      ? isStranded(order)
        ? HELP_STRANDED
        : HELP_CREDIT
      : action === "refunded"
        ? HELP_REFUND
        : stateHelp(order);
  return (
    <section className="card order-card order-payment">
      <h2 className="order-card-title">Payment</h2>
      <dl className="order-facts">
        {rows.map(({ label, value }) => (
          <div key={label}>
            <dt className="text-small text-muted">{label}</dt>
            <dd className="order-wrap">{value}</dd>
          </div>
        ))}
      </dl>
      {conflict ? (
        <Callout tone="danger" role="alert">
          <p>{PAYMENT_CHANGED}</p>
          <div className="callout-actions">
            <Button variant="secondary" pending={reloading} pendingLabel="Reloading…" onClick={() => void reload()}>
              Reload order
            </Button>
          </div>
        </Callout>
      ) : null}
      {action ? (
        <div className="payment-actions">
          <Button variant="secondary" disabled={conflict} onClick={() => ask(action)}>
            {action === "paid" ? "Mark paid (offline)" : "Mark refunded"}
          </Button>
        </div>
      ) : null}
      {help ? <p className="text-small text-muted">{help}</p> : null}

      {asked ? (
        <MarkPaymentDialog
          key={asked.n}
          kind={asked.kind}
          order={order}
          open={asked.open}
          pending={act.isPending}
          error={dialogError}
          onConfirm={(note) => act.mutate({ kind: asked.kind, note })}
          onClose={() => setAsked({ ...asked, open: false })}
        />
      ) : null}
    </section>
  );
}

/**
 * The page-top Callout for money received on an order that has ended (D-09). It is driven by the
 * server's one needs_review rule; after a refund it becomes a short info line and stays.
 */
export function ReviewCallout({ order }: { order: AdminOrderOut }) {
  const business = businessOf(order);
  const amount = formatMoney(order.payment?.amount ?? order.total);
  const paidAt = order.payment?.paid_at ?? order.paid_at;

  if (order.needs_review) {
    if (order.needs_review_reason === "cancelled_after_payment") {
      return (
        <Callout tone="warning" role="note">
          <p>
            {`This order was cancelled after ${business} paid ${amount}. Refund the money in the Razorpay dashboard, then mark the order as refunded here.`}
          </p>
        </Callout>
      );
    }
    if (order.needs_review_reason === "duplicate_payment") {
      return (
        <Callout tone="warning" role="note">
          <p>
            {`This order was paid twice. ${business} paid ${amount} more than once. Refund the extra payment in the Razorpay dashboard. This notice goes away when that refund is recorded. If you refund both payments, mark the order as refunded here.`}
          </p>
        </Callout>
      );
    }
    if (order.needs_review_reason === "partial_refund") {
      return (
        <Callout tone="warning" role="note">
          <p>
            {`Only part of this payment was refunded. ${business} paid ${amount}. Check Razorpay before closing this order. When the full amount has been returned, mark the order as refunded here.`}
          </p>
        </Callout>
      );
    }
    const when = paidAt ? ` on ${formatDateTime(paidAt)}` : "";
    return (
      <Callout tone="warning" role="note">
        <p>
          {`Payment received after expiry. ${business} paid ${amount}${when}, after this order was cancelled. The stock was not reserved again. Refund the money in the Razorpay dashboard, then mark the order as refunded here, or contact ${business}.`}
        </p>
      </Callout>
    );
  }

  const refundedAt = order.payment?.refunded_at ?? order.refunded_at;
  const wasFlagged = order.needs_review_reason !== null || order.status === "cancelled";
  if (order.payment_state === "refunded" && refundedAt && wasFlagged) {
    return (
      <Callout tone="info" role="note">
        <p>{`This payment was refunded on ${formatDateTime(refundedAt)}.`}</p>
      </Callout>
    );
  }
  return null;
}
