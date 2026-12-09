import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type CalloutTone = "info" | "success" | "warning" | "danger";

const TONE_ICON: Record<CalloutTone, IconName> = {
  info: "info",
  success: "check",
  warning: "warning",
  danger: "alert",
};

interface CalloutProps {
  tone: CalloutTone;
  /** Use "alert" for errors that appear after an action, "status" for polite updates, "note" for a warning that is always shown. */
  role?: "alert" | "status" | "note";
  children: ReactNode;
}

/** Status is never colour alone: every tone has an icon and text. */
export function Callout({ tone, role, children }: CalloutProps) {
  return (
    <div className={`callout callout-${tone}`} role={role}>
      <Icon name={TONE_ICON[tone]} />
      <div>{children}</div>
    </div>
  );
}
