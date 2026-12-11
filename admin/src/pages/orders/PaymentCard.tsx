import type { ReactNode } from "react";
import { Callout } from "../../components/Callout";
import { formatDateTime, formatMoney } from "../../lib/format";
import type { AdminOrderOut } from "./api";
import { PaymentBadge } from "./PaymentBadge";
import "./orders-payments.css";

const HELP_WAITING = "Waiting for the retailer to pay.";
const HELP_FAILED = "The retailer's last payment failed.";
const HELP_DONE = "Nothing more to do here.";

function businessOf(order: AdminOrderOut): string {
  return order.member.business_name ?? order.member.username ?? "The retailer";
}

/** The one line under the rows for states with nothing to press. Plan 04-11 adds the action buttons. */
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

/**
 * The Payment card (UI-SPEC B6). Every saved text (failure reason, note, payment id) is rendered as
 * React text and never as HTML (T-04-90).
 */
export function PaymentCard({ order }: { order: AdminOrderOut }) {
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

  const help = stateHelp(order);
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
      {help ? <p className="text-small text-muted">{help}</p> : null}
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
