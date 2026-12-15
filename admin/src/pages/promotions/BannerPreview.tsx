interface BannerPreviewProps {
  /** An object URL for the picture (a freshly chosen file or the saved one), or null for the placeholder. */
  imageSrc: string | null;
  title: string;
  subtitle: string;
}

/**
 * How a banner looks on the app's home screen (UI-SPEC B3): 160 high, rounded, the picture covering
 * the card and a dark strip with white text at the bottom. With no picture the card is the peach
 * gradient and the text is ink. The text is React text, never markup (T-04-104). The picture is
 * decoration here: the form fields carry the real content, so the whole preview is aria-hidden.
 */
export function BannerPreview({ imageSrc, title, subtitle }: BannerPreviewProps) {
  const hasText = title.trim() !== "" || subtitle.trim() !== "";
  return (
    <div className={`banner-preview${imageSrc ? "" : " banner-preview-plain"}`} aria-hidden="true">
      {imageSrc ? <img className="banner-preview-image" src={imageSrc} alt="" /> : null}
      {hasText ? (
        <div className="banner-preview-strip">
          {title.trim() !== "" ? <p className="banner-preview-title">{title}</p> : null}
          {subtitle.trim() !== "" ? <p className="banner-preview-subtitle">{subtitle}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
