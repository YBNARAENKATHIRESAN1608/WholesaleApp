/** A grey placeholder block shown while data loads. Static grey under reduced motion (see theme.css). */
export function Skeleton({ width }: { width?: string }) {
  return <span className="skeleton" style={width ? { width } : undefined} aria-hidden="true" />;
}
