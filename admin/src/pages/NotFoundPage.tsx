import { Link } from "react-router";
import { usePageTitle } from "../hooks/usePageTitle";

/** The catch-all inside the panel: unknown paths and items that were removed. */
export function NotFoundPage() {
  usePageTitle("Page not found");
  return (
    <div className="page-content">
      <h1>Page not found</h1>
      <p className="not-found-text">
        That item no longer exists. It may have been removed.{" "}
        <Link to="/products">Go back to the list</Link>.
      </p>
    </div>
  );
}
