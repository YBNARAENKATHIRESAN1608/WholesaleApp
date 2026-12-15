import { Link } from "react-router";
import { Badge } from "../../components/Badge";
import { formatQty } from "../../lib/format";

interface StatCardProps {
  title: string;
  value: number;
  help: string;
  /** Where the whole card goes (an Orders list with the matching filter). */
  to: string;
  /** The number needs the owner: shows the warning badge (never colour alone). */
  needsAttention?: boolean;
}

/** One dashboard number. The whole card is a single link. The number is never announced. */
export function StatCard({ title, value, help, to, needsAttention = false }: StatCardProps) {
  return (
    <Link to={to} className="stat-card">
      <span className="stat-title">{title}</span>
      <span className="stat-value" aria-live="off">
        {formatQty(value)}
      </span>
      <span className="text-small text-muted">{help}</span>
      {needsAttention && value > 0 ? <Badge tone="warning">Needs your attention</Badge> : null}
    </Link>
  );
}
