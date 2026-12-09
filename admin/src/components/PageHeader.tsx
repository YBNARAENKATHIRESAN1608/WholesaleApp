import type { ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  /** The primary action, for example "Add member". It drops below the title on a phone. */
  action?: ReactNode;
}

export function PageHeader({ title, action }: PageHeaderProps) {
  return (
    <div className="page-header">
      <h1>{title}</h1>
      {action ? <div className="page-header-action">{action}</div> : null}
    </div>
  );
}
