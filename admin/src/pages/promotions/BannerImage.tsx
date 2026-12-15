import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Icon } from "../../components/Icon";
import { Spinner } from "../../components/Spinner";
import { ApiError, apiFetch } from "../../lib/api";

/**
 * The object URL of a banner picture. Banner pictures need the admin's Bearer token like product
 * photos do, so an <img src> cannot fetch them: the bytes come through apiFetch and are shown from
 * an object URL that is revoked when the screen goes away (T-02-44). `version` is the banner's
 * `updated_at`: replacing a picture keeps the banner's address, so a new version fetches it again.
 */
export function useBannerImageUrl(
  path: string | null,
  version: string,
): { url: string | null; loading: boolean } {
  const query = useQuery({
    queryKey: ["promotions", "banner-media", path, version],
    queryFn: () => apiFetch(path as string).then((res) => res.blob()),
    enabled: path !== null,
    staleTime: Infinity,
    // A missing or forbidden picture will not appear by asking again; a network blip may.
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  const blob = query.data;

  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
  }, [blob]);

  const loading = path !== null && !query.isError && (query.isPending || (blob !== undefined && url === null));
  return { url: path !== null && blob ? url : null, loading };
}

interface BannerThumbProps {
  /** "/media/banners/{id}/thumb" from the API, or null when the banner has no picture. */
  path: string | null;
  version: string;
}

/** The 96 x 44 picture in the Banners table, or a placeholder tile (decorative: the title sits beside it). */
export function BannerThumb({ path, version }: BannerThumbProps) {
  const { url, loading } = useBannerImageUrl(path, version);
  if (url) return <img className="banner-thumb" src={url} alt="" width={96} height={44} />;
  return (
    <span className="banner-thumb banner-thumb-placeholder" aria-hidden="true" aria-busy={loading || undefined}>
      {loading ? <Spinner /> : <Icon name="image" />}
    </span>
  );
}
