import { NavLink, Outlet, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";

// UI-SPEC order. No Orders, Dashboard, Promotions or Audit log until those phases exist.
const NAV_ITEMS = [
  { to: "/products", label: "Products" },
  { to: "/categories", label: "Categories" },
  { to: "/members", label: "Members" },
  { to: "/import-export", label: "Import / Export" },
  { to: "/settings", label: "Settings" },
] as const;

export function AppShell() {
  const { username, signOut } = useAuth();
  const navigate = useNavigate();
  const signedInAs = `Signed in as ${username ?? ""}`;

  async function onLogout() {
    await signOut();
    navigate("/login", { replace: true });
  }

  return (
    <div style={{ display: "flex", minHeight: "100vh" }}>
      <aside style={{ width: 240 }}>
        <strong>Wholesale Admin</strong>
        <nav aria-label="Main">
          <ul style={{ listStyle: "none", padding: 0 }}>
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to}>{item.label}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <div style={{ flex: 1 }}>
        <header style={{ display: "flex", justifyContent: "flex-end", gap: 16, padding: 16 }}>
          <span title={signedInAs} style={{ maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis" }}>
            {signedInAs}
          </span>
          <button type="button" onClick={onLogout}>
            Log out of admin
          </button>
        </header>
        <main id="main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
