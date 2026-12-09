import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError, apiFetch } from "../lib/api";
import { Icon } from "./Icon";
import { Spinner } from "./Spinner";

interface AuthImageProps {
  /** The photo to show; null shows the placeholder. */
  imageId: string | null;
  size: "thumb" | "full";
  /** Describes the photo. Use "" when the product name is written next to it. */
  alt: string;
  /** The product's emoji, shown on the placeholder (D-06). */
  icon?: string | null;
  px: 48 | 112;
}

function fetchBlob(imageId: string, size: "thumb" | "full"): Promise<Blob> {
  return apiFetch(`/media/${encodeURIComponent(imageId)}/${size}`).then((res) => res.blob());
}

/**
 * A product photo. Photos need the admin's Bearer token, so an <img src> cannot fetch them: the
 * bytes are fetched through apiFetch and shown from an object URL (D-19). The Blob is cached by
 * image id; each mounted instance makes its own object URL and revokes it when it goes away, so no
 * URL outlives the screen that showed it (T-02-44).
 */
export function AuthImage({ imageId, size, alt, icon, px }: AuthImageProps) {
  const query = useQuery({
    queryKey: ["media", imageId, size],
    queryFn: () => fetchBlob(imageId as string, size),
    enabled: imageId !== null,
    staleTime: Infinity,
    // A missing or forbidden photo will not appear by asking again; a network blip may.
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

  const side = { width: px, height: px };
  if (imageId !== null && blob && url) {
    return <img className="auth-image" src={url} alt={alt} style={side} />;
  }

  const loading = imageId !== null && !query.isError && (query.isPending || url === null);
  const decorative = alt === "";
  return (
    <span
      className="auth-image auth-image-placeholder"
      style={side}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : alt}
      aria-hidden={decorative ? true : undefined}
      aria-busy={loading || undefined}
    >
      {loading ? (
        <Spinner />
      ) : icon ? (
        <span className="auth-image-emoji" style={{ fontSize: px === 48 ? 24 : 48 }}>
          {icon}
        </span>
      ) : (
        <Icon name="image" />
      )}
    </span>
  );
}
