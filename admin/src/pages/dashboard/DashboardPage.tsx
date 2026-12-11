import { Link } from "react-router";
import { CellText, DataTable, type Column } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { usePageTitle } from "../../hooks/usePageTitle";
import { formatDateTime, formatMoney } from "../../lib/format";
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

export function DashboardPage() {
  usePageTitle("Dashboard");
  const query = useDashboard();
  const data = query.data;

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
      </div>

      {query.isError && !data ? (
        <ErrorState things="the dashboard" onRetry={() => void query.refetch()} />
      ) : (
        <>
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
