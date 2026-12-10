import { Badge, type BadgeTone } from "../../components/Badge";
import type { IconName } from "../../components/Icon";
import { REQUEST_STATUS_LABEL, type RequestStatusValue } from "./api";

/** The existing badge tones (UI-SPEC UI-15): Pending warning, Accepted success, Rejected danger. */
const BADGE: Record<RequestStatusValue, { tone: BadgeTone; icon: IconName }> = {
  pending: { tone: "warning", icon: "clock" },
  approved: { tone: "success", icon: "check" },
  rejected: { tone: "danger", icon: "close" },
};

/** The word is always shown, never colour alone. An unknown status falls back to a neutral badge with its own text. */
export function RequestStatusBadge({ status }: { status: RequestStatusValue }) {
  const known = BADGE[status];
  if (!known) return <Badge tone="neutral">{String(status)}</Badge>;
  return (
    <Badge tone={known.tone} icon={known.icon}>
      {REQUEST_STATUS_LABEL[status]}
    </Badge>
  );
}
