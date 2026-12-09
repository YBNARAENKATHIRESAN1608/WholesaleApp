import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "../components/Button";
import { Callout } from "../components/Callout";
import { FormField } from "../components/FormField";
import { PasswordInput } from "../components/PasswordInput";

interface SessionExpiredDialogProps {
  /** The signed-in admin. Shown read-only: only this account can sign in here. */
  username: string;
  /** Sign in again. Resolves with an error message to show, or null when the sign-in worked. */
  onSignIn: (password: string) => Promise<string | null>;
  /** Sign out and leave; the unsaved edits are given up. */
  onLogout: () => void;
}

/**
 * Mount it while the question is open and unmount it to close. Shown when the session ends while a form has unsaved edits. A native modal <dialog> opened with
 * showModal(): the browser traps focus. Esc and a click on the backdrop do nothing, so the edits
 * are never thrown away by accident.
 */
export function SessionExpiredDialog({ username, onSignIn, onLogout }: SessionExpiredDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      passwordRef.current?.focus();
    }
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      const message = await onSignIn(password);
      if (message) {
        setError(message);
        setPassword("");
        passwordRef.current?.focus();
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="dialog"
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => event.preventDefault()}
      onClose={() => {
        // Closed by the browser itself (a second Esc can skip the cancel event): open it again.
        dialogRef.current?.showModal();
      }}
    >
      <form className="dialog-content form-stack" onSubmit={onSubmit} noValidate>
        <h2 id={titleId} className="dialog-title">
          Sign in again to save
        </h2>
        <div id={bodyId} className="dialog-body">
          Your session ended. Sign in to save your changes.
        </div>
        {error ? (
          <Callout tone="danger" role="alert">
            {error}
          </Callout>
        ) : null}
        <FormField label="Username">
          {(control) => (
            <input {...control} className="input" name="username" type="text" value={username} readOnly />
          )}
        </FormField>
        <FormField label="Password">
          {(control) => (
            <PasswordInput
              {...control}
              ref={passwordRef}
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </FormField>
        <div className="dialog-footer">
          <Button variant="destructive-outline" disabled={pending} onClick={onLogout}>
            Log out without saving
          </Button>
          <Button type="submit" pending={pending} pendingLabel="Signing in…">
            Sign in and save
          </Button>
        </div>
      </form>
    </dialog>
  );
}
