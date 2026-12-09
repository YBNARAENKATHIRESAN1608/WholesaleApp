import type { ReactNode } from "react";
import { Navigate, type RouteObject } from "react-router";
import { ChangePasswordPage } from "./auth/ChangePasswordPage";
import { CheckingSignIn, RequireAdmin, useAuth } from "./auth/AuthProvider";
import { LoginPage } from "./auth/LoginPage";
import { AppShell } from "./components/AppShell";

// Stand-in so the catch-all never loops. Plan 02-08 sets it to NotFoundPage.
function NotFoundStandIn() {
  return <p>This page does not exist.</p>;
}

/** /change-password is only for an admin the server has told to replace a temporary password. */
function RequirePasswordChange({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === "checking") return <CheckingSignIn />;
  if (status === "signed-out") return <Navigate to="/login" replace />;
  if (status === "admin") return <Navigate to="/products" replace />;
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
      { index: true, element: <Navigate to="/products" replace /> },
      { path: "*", element: <NotFoundStandIn /> },
    ],
  },
];
