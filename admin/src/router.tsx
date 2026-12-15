import type { ReactNode } from "react";
import { Navigate, type RouteObject } from "react-router";
import { ChangePasswordPage } from "./auth/ChangePasswordPage";
import { CheckingSignIn, RequireAdmin, useAuth } from "./auth/AuthProvider";
import { LoginPage } from "./auth/LoginPage";
import { AppShell } from "./components/AppShell";
import { AuditLogPage } from "./pages/audit-log/AuditLogPage";
import { CategoriesPage } from "./pages/categories/CategoriesPage";
import { DashboardPage } from "./pages/dashboard/DashboardPage";
import { ImportExportPage } from "./pages/import-export/ImportExportPage";
import { MemberFormPage } from "./pages/members/MemberFormPage";
import { MembersListPage } from "./pages/members/MembersListPage";
import { OrderDetailPage } from "./pages/orders/OrderDetailPage";
import { OrdersListPage } from "./pages/orders/OrdersListPage";
import { RequestDetailPage } from "./pages/requests/RequestDetailPage";
import { RequestsListPage } from "./pages/requests/RequestsListPage";
import { ProductFormPage } from "./pages/products/ProductFormPage";
import { ProductsListPage } from "./pages/products/ProductsListPage";
import { BannerFormPage } from "./pages/promotions/BannerFormPage";
import { PromotionsPage } from "./pages/promotions/PromotionsPage";
import { SettingsPage } from "./pages/settings/SettingsPage";
import { NotFoundPage } from "./pages/NotFoundPage";

/** /change-password is only for an admin the server has told to replace a temporary password. */
function RequirePasswordChange({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === "checking") return <CheckingSignIn />;
  if (status === "signed-out") return <Navigate to="/login" replace />;
  if (status === "admin") return <Navigate to="/" replace />;
  return <>{children}</>;
}

export const routes: RouteObject[] = [
  { path: "/login", element: <LoginPage /> },
  {
    path: "/change-password",
    element: (
      <RequirePasswordChange>
        <ChangePasswordPage />
      </RequirePasswordChange>
    ),
  },
  {
    path: "/",
    element: (
      <RequireAdmin>
        <AppShell />
      </RequireAdmin>
    ),
    children: [
      { index: true, element: <DashboardPage /> },
      { path: "orders", element: <OrdersListPage /> },
      { path: "orders/:orderId", element: <OrderDetailPage /> },
      { path: "products", element: <ProductsListPage /> },
      { path: "products/new", element: <ProductFormPage /> },
      { path: "products/:productId", element: <ProductFormPage /> },
      { path: "categories", element: <CategoriesPage /> },
      { path: "members", element: <MembersListPage /> },
      { path: "members/new", element: <MemberFormPage /> },
      { path: "members/:memberId", element: <MemberFormPage /> },
      { path: "requests", element: <RequestsListPage /> },
      { path: "requests/:requestId", element: <RequestDetailPage /> },
      { path: "promotions", element: <PromotionsPage /> },
      { path: "promotions/banners/new", element: <BannerFormPage /> },
      { path: "promotions/banners/:bannerId", element: <BannerFormPage /> },
      { path: "import-export", element: <ImportExportPage /> },
      { path: "audit-log", element: <AuditLogPage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];
