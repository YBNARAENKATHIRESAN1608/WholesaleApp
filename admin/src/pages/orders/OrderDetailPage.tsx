import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { Badge } from "../../components/Badge";
import { Button, type ButtonVariant } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";
import { usePageTitle } from "../../hooks/usePageTitle";
import { ApiError } from "../../lib/api";
import { genericMessage } from "../../lib/formErrors";
import { formatDateTime, formatGst, formatMoney, formatQty } from "../../lib/format";
import {
  getOrder,
  invalidateOrders,
  orderKeys,
  setOrderStatus,
  type AdminOrderOut,
  type OrderStatusValue,
} from "./api";
import { ORDER_STATUS_LABEL, OrderStatusBadge, OrderTimeline } from "./OrderStatus";
import { paymentLabel } from "./OrdersListPage";

const CHANGED_ELSEWHERE = "This order was changed by someone else. Reload to see the latest status.";
const NO_ALLOWED_NEXT = "Reload the page to update this order.";
const FINISHED = "This order is finished. Its status cannot change.";

/** The forward moves come first and the cancel move last; which of them show is the server's call. */
const ACTION_ORDER: readonly OrderStatusValue[] = [
  "confirmed",
  "packed",
  "dispatched",
  "delivered",
  "cancelled",
];

const BUTTON_LABEL: Record<OrderStatusValue, string> = {
  placed: "Placed",
  confirmed: "Confirm order",
  packed: "Mark order packed",
  dispatched: "Mark order dispatched",
  delivered: "Mark order delivered",
  cancelled: "Cancel order",
};

/** The agreed dialog copy for moving an order to `target` (UI-SPEC Copywriting, Surface B). */
function dialogCopy(target: OrderStatusValue, current: OrderStatusValue, no: string, business: string) {
  const keep = `Keep status as ${ORDER_STATUS_LABEL[current]}`;
  switch (target) {
    case "confirmed":
      return {
        title: `Confirm order ${no}?`,
        body: `${business} will get a notification that the shop has confirmed their order.`,
        confirmLabel: BUTTON_LABEL.confirmed,
        cancelLabel: keep,
        destructive: false,
      };
    case "packed":
      return {
        title: `Mark order ${no} as packed?`,
        body: `${business} will get a notification.`,
        confirmLabel: BUTTON_LABEL.packed,
        cancelLabel: keep,
        destructive: false,
      };
    case "dispatched":
      return {
        title: `Mark order ${no} as dispatched?`,
        body: `${business} will get a notification that the order is on its way.`,
        confirmLabel: BUTTON_LABEL.dispatched,
        cancelLabel: keep,
        destructive: false,
      };
    case "delivered":
      return {
        title: `Mark order ${no} as delivered?`,
        body: "This is the last step. The status cannot be changed afterwards.",
        confirmLabel: BUTTON_LABEL.delivered,
        cancelLabel: keep,
        destructive: false,
      };
    default:
      return {
        title: `Cancel order ${no}?`,
        body: `The stock goes back on the shelf and ${business} is told the order was cancelled. This cannot be undone.`,
        confirmLabel: BUTTON_LABEL.cancelled,
        cancelLabel: "Keep order",
        destructive: true,
      };
  }
}

function Card({ title, className, children }: { title: string; className: string; children: ReactNode }) {
  return (
    <section className={`card order-card ${className}`}>
      <h2 className="order-card-title">{title}</h2>
      {children}
    </section>
  );
}

function ItemsCard({ order }: { order: AdminOrderOut }) {
  return (
    <Card title="Items" className="order-items">
      <div className="table-region" role="region" aria-label="Order items" tabIndex={0}>
        <table className="data-table">
          <caption className="visually-hidden">Items in order {order.order_no}</caption>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col" className="cell-right">
                Unit price
              </th>
              <th scope="col" className="cell-right">
                Qty
              </th>
              <th scope="col" className="cell-right">
                GST %
              </th>
              <th scope="col" className="cell-right">
                Line total
              </th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((item) => (
              <tr key={item.sku}>
                <td>
                  <span className="cell-name">
                    <span className="order-wrap">{item.product_name}</span>
                    <span className="text-small text-muted">
                      {item.unit ? `${item.sku} · ${item.unit}` : item.sku}
                    </span>
                  </span>
                </td>
                <td className="cell-right">{formatMoney(item.unit_price)}</td>
                <td className="cell-right">{formatQty(item.quantity)}</td>
                <td className="cell-right">{formatGst(item.gst_rate)}</td>
                <td className="cell-right">{formatMoney(item.line_total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={4} className="cell-right">
                Subtotal
              </th>
              <td className="cell-right">{formatMoney(order.subtotal)}</td>
            </tr>
            <tr>
              <th scope="row" colSpan={4} className="cell-right">
                GST
              </th>
              <td className="cell-right">{formatMoney(order.gst_total)}</td>
            </tr>
            <tr className="order-total-row">
              <th scope="row" colSpan={4} className="cell-right">
                Total
              </th>
              <td className="cell-right">{formatMoney(order.total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

function DeliveryCard({ order }: { order: AdminOrderOut }) {
  return (
    <Card title="Delivery" className="order-delivery">
      <p className="order-wrap order-lines">{order.delivery_address}</p>
      <h3 className="order-subtitle">Notes</h3>
      <p className="order-wrap order-lines">{order.notes?.trim() ? order.notes : "No notes."}</p>
      <p className="text-small text-muted">Placed {formatDateTime(order.placed_at)}</p>
    </Card>
  );
}

function RetailerCard({ order }: { order: AdminOrderOut }) {
  const { member } = order;
  const rows: Array<[string, ReactNode]> = [
    ["Business", member.business_name ?? member.username ?? "—"],
    ["Contact person", member.contact_name ?? "—"],
    [
      "Phone",
      member.phone ? <a href={`tel:${member.phone}`}>{member.phone}</a> : "—",
    ],
    ["GSTIN", member.gstin ?? "—"],
  ];
  return (
    <Card title="Retailer" className="order-retailer">
      <dl className="order-facts">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-small text-muted">{label}</dt>
            <dd className="order-wrap">{value}</dd>
          </div>
        ))}
      </dl>
      <Link to={`/members/${member.id}`} className="button button-text">
        View retailer
      </Link>
    </Card>
  );
}

function PaymentCard({ order }: { order: AdminOrderOut }) {
  return (
    <Card title="Payment" className="order-payment">
      <dl className="order-facts">
        <div>
          <dt className="text-small text-muted">Method</dt>
          <dd>{order.payment_method.toLowerCase() === "online" ? "Online" : order.payment_method}</dd>
        </div>
        <div>
          <dt className="text-small text-muted">Status</dt>
          <dd>
            <Badge tone="neutral">{paymentLabel(order.payment_status)}</Badge>
          </dd>
        </div>
      </dl>
    </Card>
  );
}

interface Asked {
  target: OrderStatusValue;
  open: boolean;
}

function OrderDetail({ order, onReload }: { order: AdminOrderOut; onReload: () => Promise<{ isError: boolean }> }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  // The dialog keeps its content while it closes, so `target` stays and `open` flips.
  const [asked, setAsked] = useState<Asked | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  // Someone else moved the order first: the buttons stay off until the page is reloaded (T-03-51).
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);

  const business = order.member.business_name ?? order.member.username ?? "The shop";
  const knowsMoves = Array.isArray(order.allowed_next);
  const actions = ACTION_ORDER.filter((status) => order.allowed_next?.includes(status));
  const finished = order.status === "delivered" || order.status === "cancelled";

  const change = useMutation({
    mutationFn: (target: OrderStatusValue) => setOrderStatus(order.id, target),
    onSuccess: (saved, target) => {
      queryClient.setQueryData(orderKeys.one(order.id), saved);
      setAsked({ target, open: false });
      toast.success(`Order ${saved.order_no} is now ${ORDER_STATUS_LABEL[saved.status]}.`);
      void invalidateOrders(queryClient, order.id);
    },
    onError: (error, target) => {
      if (error instanceof ApiError && error.status === 409 && error.code === "invalid_transition") {
        setAsked({ target, open: false });
        setConflict(true);
        return;
      }
      if (error instanceof ApiError && error.status === 404) {
        // The order is gone: close, and the reload shows the not found message.
        setAsked({ target, open: false });
        void invalidateOrders(queryClient, order.id);
        return;
      }
      setDialogError(genericMessage(error));
    },
  });

  function ask(target: OrderStatusValue) {
    setDialogError(null);
    change.reset();
    setAsked({ target, open: true });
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

  const copy = asked ? dialogCopy(asked.target, order.status, order.order_no, business) : null;

  return (
    <div className="page-content">
      <div className="page-header">
        <h1 className="order-title">
          <span className="order-wrap">{order.order_no}</span>
          <OrderStatusBadge status={order.status} />
        </h1>
        <div className="page-header-action">
          <Link to="/orders" className="button button-text">
            Back to orders
          </Link>
        </div>
      </div>

      <div className="order-layout">
        <div className="order-main">
          <ItemsCard order={order} />
          <DeliveryCard order={order} />
        </div>
        <div className="order-side">
          <Card title="Status" className="order-status">
            <OrderTimeline order={order} />
            {conflict ? (
              <Callout tone="danger" role="alert">
                <p>{CHANGED_ELSEWHERE}</p>
                <div className="callout-actions">
                  <Button variant="secondary" pending={reloading} pendingLabel="Reloading…" onClick={() => void reload()}>
                    Reload order
                  </Button>
                </div>
              </Callout>
            ) : null}
            {finished ? (
              <p className="text-small text-muted">{FINISHED}</p>
            ) : !knowsMoves ? (
              <p className="text-small text-muted">{NO_ALLOWED_NEXT}</p>
            ) : (
              <div className="order-actions">
                {actions.map((status) => {
                  const variant: ButtonVariant = status === "cancelled" ? "destructive-outline" : "primary";
                  return (
                    <Button key={status} variant={variant} disabled={conflict} onClick={() => ask(status)}>
                      {BUTTON_LABEL[status]}
                    </Button>
                  );
                })}
              </div>
            )}
          </Card>
          <RetailerCard order={order} />
          <PaymentCard order={order} />
        </div>
      </div>

      {copy && asked ? (
        <ConfirmDialog
          open={asked.open}
          pending={change.isPending}
          pendingLabel="Saving…"
          title={copy.title}
          body={
            <>
              <p>{copy.body}</p>
              {dialogError ? (
                <Callout tone="danger" role="alert">
                  {dialogError}
                </Callout>
              ) : null}
            </>
          }
          confirmLabel={copy.confirmLabel}
          cancelLabel={copy.cancelLabel}
          destructive={copy.destructive}
          onConfirm={() => change.mutate(asked.target)}
          onDismiss={() => setAsked({ ...asked, open: false })}
        />
      ) : null}
    </div>
  );
}

function OrderSkeleton() {
  return (
    <div className="page-content" aria-busy="true">
      <div className="page-header">
        <h1>Order</h1>
      </div>
      <div className="order-layout">
        <div className="order-main">
          <div className="card order-card">
            <Skeleton width="30%" />
            <Skeleton />
            <Skeleton />
            <Skeleton width="60%" />
          </div>
          <div className="card order-card">
            <Skeleton width="30%" />
            <Skeleton />
            <Skeleton width="70%" />
          </div>
        </div>
        <div className="order-side">
          <div className="card order-card">
            <Skeleton width="40%" />
            <Skeleton />
            <Skeleton />
          </div>
          <div className="card order-card">
            <Skeleton width="40%" />
            <Skeleton />
          </div>
        </div>
      </div>
    </div>
  );
}

export function OrderDetailPage() {
  const { orderId = "" } = useParams();
  const query = useQuery({
    queryKey: orderKeys.one(orderId),
    queryFn: () => getOrder(orderId),
    refetchOnWindowFocus: false,
  });
  usePageTitle(query.data?.order_no ?? "Order");

  if (query.isPending) return <OrderSkeleton />;
  if (query.isError || !query.data) {
    if (query.error instanceof ApiError && query.error.status === 404) {
      return (
        <div className="page-content">
          <div className="state-box" role="alert">
            <h2>That order no longer exists. Go back to the list.</h2>
            <div className="state-actions">
              <Link to="/orders" className="button button-secondary">
                Back to orders
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="page-content">
        <ErrorState things="this order" onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return <OrderDetail order={query.data} onReload={() => query.refetch()} />;
}
