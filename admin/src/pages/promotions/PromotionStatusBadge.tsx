import { Badge, type BadgeTone } from "../../components/Badge";
import type { IconName } from "../../components/Icon";
import type { FeaturedStatus } from "./api";

const LOOK: Record<FeaturedStatus, { tone: BadgeTone; icon: IconName; label: string }> = {
  live: { tone: "success", icon: "check", label: "Live" },
  scheduled: { tone: "neutral", icon: "clock", label: "Scheduled" },
  ended: { tone: "neutral", icon: "history", label: "Ended" },
  off: { tone: "neutral", icon: "close", label: "Off" },
  product_hidden: { tone: "warning", icon: "warning", label: "Product hidden" },
};

/** A banner or featured entry's state: always an icon and a word, never colour alone (UI-SPEC). */
export function PromotionStatusBadge({ status }: { status: FeaturedStatus }) {
  const look = LOOK[status] ?? LOOK.off;
  return (
    <Badge tone={look.tone} icon={look.icon}>
      {look.label}
    </Badge>
  );
}
