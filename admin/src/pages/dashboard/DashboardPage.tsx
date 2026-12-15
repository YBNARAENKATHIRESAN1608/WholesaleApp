import { useState } from "react";
import { Link } from "react-router";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { CellText, DataTable, type Column } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { usePageTitle } from "../../hooks/usePageTitle";
import { formatDateTime, formatMoney, formatQty } from "../../lib/format";
import type { AdminOrderRow } from "../orders/api";
import { OrderStatusBadge } from "../orders/OrderStatus";
import { PaymentBadge, ReviewBadge } from "../orders/PaymentBadge";
import { indiaToday, useDashboard, type Dashboard } from "./api";
import { StatCard } from "./StatCard";
import "./dashboard.css";

const STAT_SKELETONS = ["new", "pending", "today", "review"];

/** The four numbers, in reading order. The first is the one the page is about. */
function statCards(data: Dashboard) {
  const today = indiaToday();
  return [
    {
      key: "new",
      title: "New orders",
      value: data.new_orders,
      help: "Waiting for you to confirm",
      to: "/orders?status=placed",
      needsAttention: true,
    },
    {
      key: "pending",
      title: "Pending orders",
      value: data.pending_orders,
      help: "Placed or confirmed, not yet packed",
      to: "/orders?status=pending",
      needsAttention: false,
    },
    {
      key: "today",
      title: "Orders today",
      value: data.orders_today,
      help: "Placed since midnight",
      // The Orders list keeps its date range in "from" and "to".
      to: `/orders?from=${today}&to=${today}`,
      needsAttention: false,
    },
    {
      key: "review",
      title: "Payments to review",
      value: data.payments_to_review,
      help: "Paid after the order ended",
      to: "/orders?payment=needs_review",
      needsAttention: true,
    },
  ].filter((card) => Number.isFinite(card.value)); // a count the server did not send hides its card
}

const COLUMNS: Column<AdminOrderRow>[] = [
  {
    key: "order_no",
    header: "Order",
    sticky: true,
    render: (row) => (
      <span className="cell-order">
        <Link to={`/orders/${row.id}`} className="cell-link" title={row.order_no}>
          {row.order_no}
        </Link>
        <OrderStatusBadge status={row.status} />
      </span>
    ),
  },
  {
    key: "placed_at",
    header: "Placed",
    render: (row) => <CellText>{formatDateTime(row.placed_at)}</CellText>,
  },
  {
    key: "business_name",
    header: "Business",
    hideBelow: 768,
    render: (row) => <CellText>{row.business_name ?? row.username}</CellText>,
  },
  {
    key: "total",
    header: "Total",
    align: "right",
    render: (row) => formatMoney(row.total),
  },
  {
    key: "payment_state",
    header: "Payment",
    hideBelow: 1024,
    render: (row) => (
      <span className="payment-badges">
        <PaymentBadge state={row.payment_state} />
        {row.needs_review ? <ReviewBadge /> : null}
      </span>
    ),
  },
];

const TIME = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kolkata",
});

/** "4:30 pm" in India time: when the numbers on screen were read. */
function formatTime(epochMs: number): string {
  return TIME.format(new Date(epochMs)).toLowerCase();
}

const noSort = () => {};

/** The notices that apply, in their fixed order: payments to review, business details, payments not set up. */
function Notices({ data }: { data: Dashboard }) {
  const review = data.payments_to_review;
  const showReview = review > 0;
  const showDetails = data.business_details_complete === false;
  const showPayments = data.payments_configured === false;
  if (!showReview && !showDetails && !showPayments) return null;

  return (
    <div className="dashboard-notices">
      {showReview ? (
        <Callout tone="warning" role="note">
          <p>
            {review === 1 ? "1 payment needs" : `${formatQty(review)} payments need`} your attention. Money was
            received for orders that had already ended. Refund it in the Razorpay dashboard, then mark the order as
            refunded here.
          </p>
          <div className="callout-actions">
            <Link to="/orders?payment=needs_review" className="button button-secondary">
              Review payments
            </Link>
          </div>
        </Callout>
      ) : null}
      {showDetails ? (
        <Callout tone="warning" role="note">
          <p>
            Your business details are incomplete. Add your legal name, GSTIN, address and state in Settings so
            invoices can be printed. Orders can still be paid.
          </p>
          <div className="callout-actions">
            <Link to="/settings" className="button button-secondary">
              Open Settings
            </Link>
          </div>
        </Callout>
      ) : null}
      {showPayments ? (
        <Callout tone="info" role="note">
          <p>
            Online payment is not set up yet. Retailers cannot pay online until the Razorpay keys are added on the
            server.
          </p>
        </Callout>
      ) : null}
    </div>
  );
}

export function DashboardPage() {
  usePageTitle("Dashboard");
  const query = useDashboard();
  const data = query.data;
  const [refreshing, setRefreshing] = useState(false);

  // Only the owner's own press shows "Refreshing…"; the 30 second reads happen quietly.
  async function onRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await query.refetch();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="page-content dashboard">
      <div className="page-header dashboard-header">
        <div className="dashboard-title">
          <h1>Dashboard</h1>
          <p className="text-small text-muted">Here is what is happening in your shop today.</p>
          {query.dataUpdatedAt > 0 ? (
            <p className="text-small text-muted">Updated {formatTime(query.dataUpdatedAt)}</p>
          ) : null}
        </div>
        <div className="page-header-action">
          <Button
            variant="secondary"
            pending={refreshing}
            pendingLabel="Refreshing…"
            onClick={() => void onRefresh()}
          >
            Refresh dashboard
          </Button>
        </div>
      </div>

      {query.isError && !data ? (
        <ErrorState things="the dashboard" onRetry={() => void query.refetch()} />
      ) : (
        <>
          {data ? <Notices data={data} /> : null}
          <section className="stat-grid" aria-label="Today at a glance">
            {data
              ? statCards(data).map(({ key, ...card }) => <StatCard key={key} {...card} />)
              : STAT_SKELETONS.map((key) => (
                  <div key={key} className="stat-card stat-card-skeleton" aria-hidden="true">
                    <Skeleton width="50%" />
                    <Skeleton width="30%" />
                    <Skeleton width="70%" />
                  </div>
                ))}
          </section>

          <section className="card dashboard-recent" aria-labelledby="recent-orders-heading">
            <div className="dashboard-recent-head">
              <h2 id="recent-orders-heading">Recent orders</h2>
              <Link to="/orders" className="button button-text">
                See all orders
              </Link>
            </div>
            <DataTable
              caption="Recent orders"
              regionLabel="Recent orders table"
              columns={COLUMNS}
              rows={data?.recent_orders ?? []}
              getRowKey={(row) => row.id}
              sort=""
              onSortChange={noSort}
              loading={query.isPending}
              things="recent orders"
              emptyState={
                <EmptyState
                  heading="No orders yet"
                  body="Orders from retailers will appear here as soon as they are placed."
                />
              }
            />
          </section>
        </>
      )}
    </div>
  );
}
