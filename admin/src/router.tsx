import { Navigate, type RouteObject } from "react-router";
import { LoginPage } from "./auth/LoginPage";
import { RequireAdmin } from "./auth/AuthProvider";
import { AppShell } from "./components/AppShell";

// Stand-ins so the redirects never loop. Plan 02-07 replaces ChangePasswordStandIn; Plan 02-08 sets
// the catch-all element to NotFoundPage.
function ChangePasswordStandIn() {
  return <h1>Change your temporary password</h1>;
}

function NotFoundStandIn() {
  return <p>This page does not exist.</p>;
}

export const routes: RouteObject[] = [
  { path: "/login", element: <LoginPage /> },
  { path: "/change-password", element: <ChangePasswordStandIn /> },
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
