import { Button } from "./Button";

interface ErrorStateProps {
  /** What failed to load, in plural: "members", "products". */
  things: string;
  onRetry: () => void;
}

/** Shown in place of a list or card that could not be loaded. */
export function ErrorState({ things, onRetry }: ErrorStateProps) {
  return (
    <div className="state-box" role="alert">
      <h2>We could not load {things}.</h2>
      <p className="text-muted">Check your internet connection and try again.</p>
      <div className="state-actions">
        <Button variant="secondary" onClick={onRetry}>
          Try loading again
        </Button>
      </div>
    </div>
  );
}
