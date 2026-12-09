import { createContext, useContext, useEffect } from "react";

const SUFFIX = "Wholesale Admin";

/** The shell provides this so the top bar breadcrumb can show the page name. Outside the shell it is a no-op. */
export const PageTitleContext = createContext<(title: string | null) => void>(() => {});

/** Sets document.title to "{title} · Wholesale Admin" and the breadcrumb page name. */
export function usePageTitle(title: string): void {
  const setCrumb = useContext(PageTitleContext);

  useEffect(() => {
    document.title = `${title} · ${SUFFIX}`;
    setCrumb(title);
    return () => setCrumb(null);
  }, [title, setCrumb]);
}
