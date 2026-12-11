import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "./Button";

/** Labels are always supplied by the caller: a verb + noun, never "OK", "Cancel", "Yes" or "No". */
export interface ConfirmOptions {
  title: string;
  body: ReactNode;
  /** The action and its object, for example "Deactivate account". */
  confirmLabel: string;
  /** What the user keeps or returns to, for example "Keep account active". */
  cancelLabel: string;
  /** Destructive variant for the confirm button; the safe button is focused first. */
  destructive?: boolean;
  /** Focus the safe (cancel) button first even when the confirm button is not destructive. */
  safeFirst?: boolean;
}

interface ConfirmDialogProps extends ConfirmOptions {
  open: boolean;
  /** While true both buttons are disabled and Esc is ignored. */
  pending?: boolean;
  /** The "-ing" form of confirmLabel, shown while pending. */
  pendingLabel?: string;
  onConfirm: () => void;
  onDismiss: () => void;
}

/** Native <dialog> opened with showModal(): the browser traps focus and gives the Esc and backdrop. */
export function ConfirmDialog({
  open,
  pending = false,
  title,
  body,
  confirmLabel,
  cancelLabel,
  pendingLabel,
  destructive = false,
  safeFirst = false,
  onConfirm,
  onDismiss,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const safeRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      (destructive || safeFirst ? safeRef : confirmRef).current?.focus();
    } else if (!open && dialog.open) {
      dialog.close(); // the browser returns focus to the element that had it
    }
  }, [open, destructive, safeFirst]);

  return (
    <dialog
      ref={dialogRef}
      className="dialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        // Esc: the caller decides. The dialog is closed by the `open` prop, never by the browser.
        event.preventDefault();
        if (!pending) onDismiss();
      }}
      onClose={() => {
        // Closed by the browser itself (a second Esc can skip the cancel event): stay in step.
        if (!open) return;
        if (pending) dialogRef.current?.showModal();
        else onDismiss();
      }}
    >
      <div className="dialog-content">
        <h2 id={titleId} className="dialog-title">
          {title}
        </h2>
        <div id={bodyId} className="dialog-body">
          {body}
        </div>
        <div className="dialog-footer">
          <Button ref={safeRef} variant="secondary" disabled={pending} onClick={onDismiss}>
            {cancelLabel}
          </Button>
          <Button
            ref={confirmRef}
            variant={destructive ? "destructive" : "primary"}
            pending={pending}
            pendingLabel={pendingLabel}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

type Confirm = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Confirm | null>(null);

interface Asked {
  options: ConfirmOptions;
  resolve: (answer: boolean) => void;
}

/** Mount once inside the shell. `useConfirm()` then gives `confirm(options) -> Promise<boolean>`. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState<Asked | null>(null);
  // Keep the last options so the content does not vanish while the dialog closes.
  const [shown, setShown] = useState<ConfirmOptions | null>(null);
  const current = useRef<Asked | null>(null);

  const confirm = useCallback<Confirm>((options) => {
    // A second question replaces the first, which counts as "no".
    current.current?.resolve(false);
    return new Promise<boolean>((resolve) => {
      const next = { options, resolve };
      current.current = next;
      setShown(options);
      setAsked(next);
    });
  }, []);

  const answer = useCallback((value: boolean) => {
    const active = current.current;
    if (!active) return;
    current.current = null;
    setAsked(null);
    active.resolve(value);
  }, []);

  // If the shell goes away with a question open, the answer is "no".
  useEffect(
    () => () => {
      current.current?.resolve(false);
    },
    [],
  );

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {shown ? (
        <ConfirmDialog
          {...shown}
          open={asked !== null}
          onConfirm={() => answer(true)}
          onDismiss={() => answer(false)}
        />
      ) : null}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): Confirm {
  const value = useContext(ConfirmContext);
  if (!value) throw new Error("useConfirm must be used inside <ConfirmProvider>");
  return value;
}
