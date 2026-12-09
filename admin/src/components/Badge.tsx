import { Icon, type IconName } from "./Icon";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

const TONE_ICON: Record<BadgeTone, IconName> = {
  neutral: "circle",
  accent: "circle",
  success: "check",
  warning: "warning",
  danger: "alert",
};

interface BadgeProps {
  tone: BadgeTone;
  /** Replaces the icon the tone would show. A badge is never colour alone: it always has an icon and text. */
  icon?: IconName;
  children: string;
}

export function Badge({ tone, icon, children }: BadgeProps) {
  return (
    <span className={`badge badge-${tone}`}>
      <Icon name={icon ?? TONE_ICON[tone]} />
      {children}
    </span>
  );
}
