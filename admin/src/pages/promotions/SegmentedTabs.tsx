import { Link } from "react-router";

export interface SegmentedTab {
  key: string;
  label: string;
  /** The address of the tab, for example "/promotions?tab=featured". The tab lives in the URL. */
  to: string;
}

interface SegmentedTabsProps {
  tabs: SegmentedTab[];
  /** The key of the tab that is showing. */
  current: string;
  label?: string;
}

/** Links styled as a segmented control. The selected tab has aria-current="page" and an accent border. */
export function SegmentedTabs({ tabs, current, label = "Promotion sections" }: SegmentedTabsProps) {
  return (
    <nav aria-label={label} className="segmented-tabs">
      <ul>
        {tabs.map((tab) => (
          <li key={tab.key}>
            <Link
              to={tab.to}
              className="segmented-tab"
              aria-current={tab.key === current ? "page" : undefined}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
