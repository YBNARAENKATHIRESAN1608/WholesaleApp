import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { PageTitleContext } from "../hooks/usePageTitle";
import { formatCount, useCounters } from "../lib/counters";
import { Button } from "./Button";
import { ConfirmProvider } from "./ConfirmDialog";
import { Icon, type IconName } from "./Icon";
import { LogoTile } from "./LogoTile";

// UI-SPEC order.
type BadgeKey = "orders" | "requests";

const NAV_ITEMS: ReadonlyArray<{
  to: string;
  label: string;
  icon: IconName;
  badge?: BadgeKey;
  /** Active only on this exact path ("/" would otherwise match every page). */
  end?: boolean;
}> = [
  { to: "/", label: "Dashboard", icon: "home", end: true },
  { to: "/orders", label: "Orders", icon: "receipt", badge: "orders" },
  { to: "/products", label: "Products", icon: "box" },
  { to: "/categories", label: "Categories", icon: "folder" },
  { to: "/members", label: "Members", icon: "users" },
  { to: "/requests", label: "Requests", icon: "inbox", badge: "requests" },
  { to: "/promotions", label: "Promotions", icon: "tag" },
  { to: "/import-export", label: "Import / Export", icon: "swap" },
  { to: "/audit-log", label: "Audit log", icon: "history" },
  { to: "/settings", label: "Settings", icon: "sliders" },
];

// Below this width the sidebar becomes a drawer (UI-SPEC breakpoints).
const NARROW_QUERY = "(max-width: 1023px)";

function subscribeNarrow(onChange: () => void): () => void {
  const query = window.matchMedia(NARROW_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function useIsNarrow(): boolean {
  return useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false,
  );
}

export function AppShell() {
  const { username, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const narrow = useIsNarrow();
  const [pageTitle, setPageTitle] = useState<string | null>(null);
  // The drawer is open "for" one path, so any route change closes it without an effect.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = narrow && openFor === location.pathname;

  const sidebarRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);

  // The sidebar counts. A failed read hides the badges and shows no error (UI-SPEC).
  const counters = useCounters();
  const counts = counters.isError || !counters.data ? null : counters.data;
  const badgeCounts: Record<BadgeKey, number> = {
    orders: counts?.placed_orders ?? 0,
    requests: counts?.pending_requests ?? 0,
  };
  // A polite announcement, only when the number of waiting orders goes up between two readings.
  const [seenOrders, setSeenOrders] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  if (counts && counts.placed_orders !== seenOrders) {
    setSeenOrders(counts.placed_orders);
    const rise = seenOrders === null ? 0 : counts.placed_orders - seenOrders;
    setAnnouncement(rise > 0 ? `${rise} new ${rise === 1 ? "order" : "orders"} arrived.` : "");
  }

  const signedInAs = `Signed in as ${username ?? ""}`;
  const closeDrawer = useCallback(() => setOpenFor(null), []);

  // Drawer open: focus moves in, Tab stays inside, Esc closes.
  useEffect(() => {
    if (!open) return;
    const sidebar = sidebarRef.current;
    sidebar?.querySelector<HTMLElement>("a[href]")?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpenFor(null);
        return;
      }
      if (event.key !== "Tab" || !sidebar) return;
      const items = Array.from(sidebar.querySelectorAll<HTMLElement>("a[href]"));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!sidebar.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // Every way of closing the drawer (Esc, scrim, nav click, route change) returns focus to the menu button.
  useEffect(() => {
    if (wasOpen.current && !open && narrow) menuButtonRef.current?.focus();
    wasOpen.current = open;
  }, [open, narrow]);

  // Breadcrumb: the section from the first path segment, then the page the screen reported.
  const section = NAV_ITEMS.find((item) => item.to === `/${location.pathname.split("/")[1]}`);
  const crumbs = useMemo(() => {
    const list: Array<{ label: string; to?: string }> = [];
    if (section && section.label !== pageTitle) list.push({ label: section.label, to: section.to });
    if (pageTitle) list.push({ label: pageTitle });
    return list;
  }, [section, pageTitle]);

  async function onLogout() {
    await signOut();
    navigate("/login", { replace: true });
  }

  function onSkipClick(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    mainRef.current?.focus();
  }

  return (
    <PageTitleContext.Provider value={setPageTitle}>
      <div className="shell">
        <a className="skip-link" href="#main" onClick={onSkipClick}>
          Skip to main content
        </a>
        <div className="visually-hidden" role="status" aria-live="polite">
          {announcement}
        </div>

        <aside
          id="sidebar"
          ref={sidebarRef}
          className={`sidebar${open ? " sidebar-open" : ""}`}
          inert={narrow && !open}
        >
          <div className="sidebar-brand">
            <LogoTile size={32} />
            <span>Wholesale Admin</span>
          </div>
          <nav aria-label="Main">
            <ul className="sidebar-list">
              {NAV_ITEMS.map((item) => (
                <li key={item.to}>
                  <NavLink to={item.to} end={item.end} className="nav-item" onClick={closeDrawer}>
                    <Icon name={item.icon} />
                    <span>{item.label}</span>
                    {item.badge && formatCount(badgeCounts[item.badge]) ? (
                      <>
                        <span className="visually-hidden">, {formatCount(badgeCounts[item.badge])} new</span>
                        <span className="nav-badge" aria-hidden="true">
                          {formatCount(badgeCounts[item.badge])}
                        </span>
                      </>
                    ) : null}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        </aside>
        {open ? <div className="scrim" onClick={closeDrawer} data-testid="scrim" /> : null}

        <div className="shell-body">
          <header className="topbar">
            <button
              type="button"
              ref={menuButtonRef}
              className="menu-button"
              aria-label="Open menu"
              aria-expanded={open}
              aria-controls="sidebar"
              onClick={() => setOpenFor(location.pathname)}
            >
              <Icon name="menu" />
            </button>
            <nav aria-label="Breadcrumb" className="breadcrumb">
              <ol>
                {crumbs.map((crumb, index) => {
                  const last = index === crumbs.length - 1;
                  return (
                    <li key={crumb.label}>
                      {crumb.to && !last ? (
                        <Link to={crumb.to}>{crumb.label}</Link>
                      ) : (
                        <span aria-current={last ? "page" : undefined}>{crumb.label}</span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </nav>
            <div className="topbar-user">
              <span className="signed-in text-small text-muted" title={signedInAs}>
                {signedInAs}
              </span>
              <Button variant="secondary" icon="logout" onClick={onLogout}>
                Log out of admin
              </Button>
            </div>
          </header>
          <main id="main" ref={mainRef} tabIndex={-1} className="main">
            <ConfirmProvider>
              <Outlet />
            </ConfirmProvider>
          </main>
        </div>
      </div>
    </PageTitleContext.Provider>
  );
}
