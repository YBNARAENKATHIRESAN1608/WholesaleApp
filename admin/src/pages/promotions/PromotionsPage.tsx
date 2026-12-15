import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Button } from "../../components/Button";
import { PageHeader } from "../../components/PageHeader";
import { usePageTitle } from "../../hooks/usePageTitle";
import { BannersTab } from "./BannersTab";
import { FeaturedDialog, type FeaturedTarget } from "./FeaturedDialog";
import { FeaturedTab } from "./FeaturedTab";
import { SegmentedTabs, type SegmentedTab } from "./SegmentedTabs";
import "./promotions.css";

const TABS: SegmentedTab[] = [
  { key: "banners", label: "Banners", to: "/promotions?tab=banners" },
  { key: "featured", label: "Featured products", to: "/promotions?tab=featured" },
];

/** /promotions: banners and featured products shown on the app home screen (PRM-01, PRM-02, D-15, UI-SPEC B2). */
export function PromotionsPage() {
  usePageTitle("Promotions");
  const [searchParams] = useSearchParams();
  const requested = searchParams.get("tab");
  const current = TABS.find((tab) => tab.key === requested)?.key ?? "banners";
  const [featuredTarget, setFeaturedTarget] = useState<FeaturedTarget | null>(null);

  return (
    <div className="page-content">
      <PageHeader
        title="Promotions"
        action={
          current === "banners" ? (
            <Link to="/promotions/banners/new" className="button button-primary">
              Add banner
            </Link>
          ) : (
            <Button icon="plus" onClick={() => setFeaturedTarget({ mode: "create" })}>
              Add featured product
            </Button>
          )
        }
      />
      <p className="text-small text-muted promotions-intro">
        Banners and featured products shown on the home screen of the app.
      </p>
      <SegmentedTabs tabs={TABS} current={current} />
      {current === "banners" ? <BannersTab /> : <FeaturedTab onEdit={(entry) => setFeaturedTarget({ mode: "edit", entry })} />}
      {featuredTarget ? (
        <FeaturedDialog
          key={featuredTarget.mode === "edit" ? featuredTarget.entry.id : "new"}
          target={featuredTarget}
          onClose={() => setFeaturedTarget(null)}
        />
      ) : null}
    </div>
  );
}
