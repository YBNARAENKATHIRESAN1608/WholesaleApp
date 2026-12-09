import type { ReactNode } from "react";

interface EmptyStateProps {
  heading: string;
  body: string;
  /** Buttons or links, for example "Add member". */
  actions?: ReactNode;
}

/** Shown in place of a list that has nothing to show. */
export function EmptyState({ heading, body, actions }: EmptyStateProps) {
  return (
    <div className="state-box">
      <h2>{heading}</h2>
      <p className="text-muted">{body}</p>
      {actions ? <div className="state-actions">{actions}</div> : null}
    </div>
  );
}
