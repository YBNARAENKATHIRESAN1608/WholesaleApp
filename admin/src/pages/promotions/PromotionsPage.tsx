import { Link, useSearchParams } from "react-router";
import { PageHeader } from "../../components/PageHeader";
import { usePageTitle } from "../../hooks/usePageTitle";
import { BannersTab } from "./BannersTab";
import { SegmentedTabs, type SegmentedTab } from "./SegmentedTabs";
import "./promotions.css";

/** Plan 04-15 adds the "Featured products" tab to this list. */
const TABS: SegmentedTab[] = [{ key: "banners", label: "Banners", to: "/promotions?tab=banners" }];

/** /promotions: banners and featured products shown on the app home screen (PRM-01, D-15, UI-SPEC B2). */
export function PromotionsPage() {
  usePageTitle("Promotions");
  const [searchParams] = useSearchParams();
  const requested = searchParams.get("tab");
  const current = TABS.find((tab) => tab.key === requested)?.key ?? "banners";

  return (
    <div className="page-content">
      <PageHeader
        title="Promotions"
        action={
          current === "banners" ? (
            <Link to="/promotions/banners/new" className="button button-primary">
              Add banner
            </Link>
          ) : null
        }
      />
      <p className="text-small text-muted promotions-intro">
        Banners and featured products shown on the home screen of the app.
      </p>
      <SegmentedTabs tabs={TABS} current={current} />
      {current === "banners" ? <BannersTab /> : null}
    </div>
  );
}
