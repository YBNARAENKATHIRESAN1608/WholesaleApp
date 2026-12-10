import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { FormField } from "../../components/FormField";

export const REASON_MAX = 500;
/** The counter appears from this length. */
export const REASON_COUNTER_FROM = 400;
export const REASON_REQUIRED = "Enter a reason the retailer can read.";
const REASON_HINT =
  "The retailer will read this in the app. Say what to fix, for example: We could not match your GSTIN. Please check it and apply again.";

interface RejectRequestDialogProps {
  open: boolean;
  business: string;
  /** While true both buttons are disabled and Esc is ignored. */
  pending: boolean;
  /** A refusal from the server, shown inside the dialog with the typed reason kept. */
  error: string | null;
  /** Called with the trimmed reason; never called with an empty one. */
  onSubmit: (reason: string) => void;
  onDismiss: () => void;
}

/**
 * Reject with a reason (UI-SPEC B4). The API allows a blank reason but the panel does not (UI-13):
 * the retailer reads it in the app and needs to know what to fix. Mount it with a fresh `key` each
 * time it is asked for, so the field starts empty. "Keep request pending" has focus first.
 */
export function RejectRequestDialog({
  open,
  business,
  pending,
  error,
  onSubmit,
  onDismiss,
}: RejectRequestDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      keepRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close(); // the browser returns focus to the button that opened it
    }
  }, [open]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const trimmed = reason.trim();
    if (trimmed === "") {
      setProblem(REASON_REQUIRED);
      return;
    }
    onSubmit(trimmed);
  }

  return (
    <dialog
      ref={dialogRef}
      className="dialog reject-dialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        // Esc: the caller decides, never while the decision is being sent.
        event.preventDefault();
        if (!pending) onDismiss();
      }}
      onClose={() => {
        if (!open) return;
        if (pending) dialogRef.current?.showModal();
        else onDismiss();
      }}
    >
      <form className="dialog-content" onSubmit={submit} noValidate>
        <h2 id={titleId} className="dialog-title">
          Reject {business}?
        </h2>
        <div className="dialog-body adjust-body">
          <p id={bodyId}>They cannot log in. They will see your reason in the app and can apply again.</p>
          {error ? (
            <Callout tone="danger" role="alert">
              {error}
            </Callout>
          ) : null}
          <FormField label="Reason" required hint={REASON_HINT} error={problem ?? undefined}>
            {(control) => (
              <>
                <textarea
                  {...control}
                  className="input"
                  rows={3}
                  maxLength={REASON_MAX}
                  value={reason}
                  disabled={pending}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setProblem(null);
                  }}
                />
                {reason.length >= REASON_COUNTER_FROM ? (
                  <span className="field-counter">
                    {reason.length.toLocaleString("en-US")} / {REASON_MAX.toLocaleString("en-US")}
                  </span>
                ) : null}
              </>
            )}
          </FormField>
        </div>
        <div className="dialog-footer">
          <Button ref={keepRef} variant="secondary" disabled={pending} onClick={onDismiss}>
            Keep request pending
          </Button>
          <Button type="submit" variant="destructive" pending={pending} pendingLabel="Rejecting…">
            Reject request
          </Button>
        </div>
      </form>
    </dialog>
  );
}
