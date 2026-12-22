import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./Spinner";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "destructive"
  | "destructive-outline"
  | "text";

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  variant?: ButtonVariant;
  /** 40px by default; 44px for touch. The theme also raises both to 44px at 640px and below. */
  size?: 40 | 44;
  fullWidth?: boolean;
  icon?: IconName;
  /** While true: the spinner replaces the icon, the label becomes pendingLabel, the button is disabled. */
  pending?: boolean;
  /** The "-ing" form of the label, for example "Saving…". */
  pendingLabel?: string;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "primary",
  size = 40,
  fullWidth = false,
  icon,
  pending = false,
  pendingLabel,
  type = "button",
  disabled,
  className,
  children,
  onMouseDown,
  ...rest
}: ButtonProps) {
  const classes = [
    "button",
    `button-${variant}`,
    size === 44 ? "button-44" : "",
    fullWidth ? "button-full" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      {...rest}
      type={type}
      className={classes}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      onMouseDown={(event) => {
        onMouseDown?.(event);
        // Keep the focus in the field while Save is pressed. A blur would re-check the field and
        // could remove its error line, moving this button from under the mouse so the click is lost.
        // The form checks every field on submit anyway.
        if (type === "submit") event.preventDefault();
      }}
    >
      {pending ? <Spinner /> : icon ? <Icon name={icon} /> : null}
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}
