import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { Callout } from "./Callout";

interface TempPasswordDialogProps {
  open: boolean;
  /** "Account created" or "Password reset". */
  title: string;
  /** The business or contact name the details are for. */
  recipientName: string;
  username: string;
  /**
   * The one-time temporary password. The parent keeps it in component state only and clears it
   * when `onClose` runs; this component never stores it anywhere else (T-02-39, D-13).
   */
  password: string;
  onClose: () => void;
}

type Copied = "password" | "both" | null;

const COPIED_FOR_MS = 3000;

/** The password with a <wbr> after each hyphen, so it can wrap only there and is never cut off. */
function breakAtHyphens(password: string) {
  const parts = password.split("-");
  return parts.map((part, index) => (
    <Fragment key={index}>
      {part}
      {index < parts.length - 1 ? (
        <>
          -<wbr />
        </>
      ) : null}
    </Fragment>
  ));
}

/**
 * Shows a temporary password exactly once. Esc and a click on the backdrop do not close it:
 * the only way out is "I have copied the password".
 */
export function TempPasswordDialog(props: TempPasswordDialogProps) {
  const { open, title, onClose } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();

  // Layout effect: the dialog must be open before the content's own effect moves focus into it.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="dialog temp-dialog"
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        // Esc must not dismiss it by accident. The dialog is closed only by the `open` prop.
        event.preventDefault();
      }}
      onClose={() => {
        // The browser closed it anyway (for example a second Esc): put it back.
        if (open) dialogRef.current?.showModal();
      }}
    >
      <div className="dialog-content">
        <h2 id={titleId} className="dialog-title">
          {title}
        </h2>
        {/* Mounted only while open, so the copy feedback and the password vanish with it. */}
        {open ? <Content {...props} bodyId={bodyId} /> : null}
        <div className="dialog-footer">
          <Button variant="secondary" onClick={onClose}>
            I have copied the password
          </Button>
        </div>
      </div>
    </dialog>
  );
}

function Content({
  recipientName,
  username,
  password,
  bodyId,
}: TempPasswordDialogProps & { bodyId: string }) {
  const copyRef = useRef<HTMLButtonElement>(null);
  const outputRef = useRef<HTMLOutputElement>(null);
  const [copied, setCopied] = useState<Copied>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    copyRef.current?.focus();
    return () => clearTimeout(timer.current);
  }, []);

  function selectPassword() {
    const output = outputRef.current;
    const selection = window.getSelection();
    if (!output || !selection) return;
    selection.removeAllRanges();
    const range = document.createRange();
    range.selectNodeContents(output);
    selection.addRange(range);
  }

  async function copy(text: string, what: Exclude<Copied, null>) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setCopied(null);
      setCopyFailed(true);
      selectPassword();
      return;
    }
    setCopyFailed(false);
    setCopied(what);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), COPIED_FOR_MS);
  }

  return (
    <div id={bodyId} className="dialog-body">
      <p>
        Give these sign-in details to {recipientName}. They will be asked to choose a new password
        the first time they sign in.
      </p>
      <div className="temp-panel">
        <div>
          <span className="temp-label">Username</span>
          <span>{username}</span>
        </div>
        <div>
          <span className="temp-label" id={`${bodyId}-pw`}>
            Temporary password
          </span>
          <output ref={outputRef} className="temp-password" aria-labelledby={`${bodyId}-pw`}>
            {breakAtHyphens(password)}
          </output>
        </div>
      </div>
      <div className="temp-actions">
        <Button
          ref={copyRef}
          icon={copied === "password" ? "check" : "copy"}
          onClick={() => void copy(password, "password")}
        >
          {copied === "password" ? "Copied" : "Copy password"}
        </Button>
        <Button
          variant="text"
          onClick={() => void copy(`Username: ${username}
Password: ${password}`, "both")}
        >
          {copied === "both" ? "Copied" : "Copy username and password"}
        </Button>
      </div>
      {copyFailed ? (
        <p className="field-error" role="alert">
          Could not copy. Select the password and copy it yourself.
        </p>
      ) : null}
      <p className="visually-hidden" role="status">
        {copied ? "Password copied" : ""}
      </p>
      <Callout tone="warning" role="note">
        This will not be shown again. Copy it now and send it to them safely. If it is lost, use
        Reset password to make a new one.
      </Callout>
    </div>
  );
}
