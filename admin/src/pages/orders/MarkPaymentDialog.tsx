import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { useConfirm } from "../../components/ConfirmDialog";
import { FormField } from "../../components/FormField";
import type { AdminOrderOut } from "./api";
import "./orders-payments.css";

export type PaymentActionKind = "paid" | "refunded";

export const NOTE_MAX = 200;
const NOTE_TOO_LONG = "Use 200 characters or fewer.";

/** The agreed copy for the two dialogs (UI-SPEC B6). */
function copyFor(kind: PaymentActionKind, no: string, business: string) {
  if (kind === "paid") {
    return {
      title: `Mark order ${no} as paid?`,
      body: `Use this when ${business} has paid you outside the app, for example by cash, bank transfer or cheque.`,
      field: "Payment note (optional)",
      hint: "For example: cash received on 12 Dec, or a bank reference. Only admins see this.",
      confirmLabel: "Mark order paid",
      keepLabel: "Keep as unpaid",
    };
  }
  return {
    title: `Mark order ${no} as refunded?`,
    body: "Refund the money in the Razorpay dashboard first. This only records the refund here. It does not send any money. It cannot be undone.",
    field: "Refund note (optional)",
    hint: "For example: the Razorpay refund ID.",
    confirmLabel: "Mark order refunded",
    keepLabel: "Keep as paid",
  };
}

interface MarkPaymentDialogProps {
  kind: PaymentActionKind;
  order: AdminOrderOut;
  open: boolean;
  /** True while the request is under way: both buttons are off and Esc is ignored. */
  pending: boolean;
  /** A failure to show inside the dialog (the stale-payment case is shown on the card instead). */
  error: string | null;
  /** The note, trimmed; null when the admin left it empty. */
  onConfirm: (note: string | null) => void;
  onClose: () => void;
}

/**
 * Mark paid / mark refunded, with an optional note. A form dialog like the category one: Esc and a
 * click outside close it, and ask "Leave without saving?" first when a note has been typed.
 * Mount it fresh for each ask (a new `key`) so the note starts empty.
 */
export function MarkPaymentDialog({ kind, order, open, pending, error, onConfirm, onClose }: MarkPaymentDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const confirm = useConfirm();
  const [note, setNote] = useState("");

  const business = order.member.business_name ?? order.member.username ?? "the retailer";
  const copy = copyFor(kind, order.order_no, business);
  const tooLong = note.length > NOTE_MAX;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      noteRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  async function dismiss() {
    if (pending) return;
    if (note.trim() !== "") {
      const leave = await confirm({
        title: "Leave without saving?",
        body: "The note you typed will be lost.",
        confirmLabel: "Leave without saving",
        cancelLabel: "Keep editing",
        destructive: true,
      });
      if (!leave) return;
    }
    onClose();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || tooLong) return;
    const cleaned = note.trim();
    onConfirm(cleaned === "" ? null : cleaned);
  }

  return (
    <dialog
      ref={dialogRef}
      className="dialog payment-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        // Esc: the dialog is closed through the `open` prop, never by the browser.
        event.preventDefault();
        void dismiss();
      }}
      onClick={(event) => {
        // A click on the dimmed area outside the dialog is the same as Esc.
        if (event.target === event.currentTarget) void dismiss();
      }}
      onClose={() => {
        if (open && !pending) onClose();
      }}
    >
      <form className="dialog-content" onSubmit={submit} noValidate>
        <h2 id={titleId} className="dialog-title">
          {copy.title}
        </h2>
        <div className="dialog-body payment-dialog-body">
          <p>{copy.body}</p>
          {error ? (
            <Callout tone="danger" role="alert">
              {error}
            </Callout>
          ) : null}
          <FormField label={copy.field} hint={copy.hint} error={tooLong ? NOTE_TOO_LONG : undefined}>
            {(control) => (
              <input
                {...control}
                ref={noteRef}
                className="input"
                autoComplete="off"
                value={note}
                disabled={pending}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </FormField>
          <p className="text-small text-muted">{`${note.length} of ${NOTE_MAX} characters`}</p>
        </div>
        <div className="dialog-footer">
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {copy.keepLabel}
          </Button>
          <Button type="submit" disabled={tooLong} pending={pending} pendingLabel="Saving…">
            {copy.confirmLabel}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
