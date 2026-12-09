import { useQueryClient } from "@tanstack/react-query";
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { FormField } from "../../components/FormField";
import { useToast } from "../../components/Toast";
import { ApiError } from "../../lib/api";
import { genericMessage } from "../../lib/formErrors";
import { formatQty } from "../../lib/format";
import {
  adjustStock,
  applyStockAdjustment,
  type StockAdjustOut,
  type StockMode,
  type StockReason,
} from "./api";

/** What the dialog needs to know about the product it changes. */
export interface StockTarget {
  id: string;
  name: string;
  /** The count the screen shows right now. Used for the preview only; the server decides. */
  stock_qty: number;
}

const MAX_QTY = 1_000_000;
const NOTE_MAX = 500;

const MODES: readonly { value: StockMode; label: string; quantityLabel: string }[] = [
  { value: "add", label: "Add stock", quantityLabel: "Number to add" },
  { value: "remove", label: "Remove stock", quantityLabel: "Number to remove" },
  { value: "set", label: "Set exact count", quantityLabel: "New stock count" },
];

/** The five reasons an admin can choose (D-09). The system reasons only appear in the history. */
const REASONS: readonly { value: StockReason; label: string }[] = [
  { value: "new_delivery", label: "New delivery received" },
  { value: "damaged", label: "Damaged or expired" },
  { value: "returned", label: "Returned by a retailer" },
  { value: "count_correction", label: "Stock count correction" },
  { value: "other", label: "Other" },
];

const COPY = {
  quantityAdd: "Enter a whole number of 1 or more.",
  quantitySet: "Enter a whole number of 0 or more.",
  tooBig: "Enter a number up to 10,00,000.",
  reason: "Choose a reason.",
  same: "That is the same as the current stock.",
  gone: "That item no longer exists. It may have been removed. Go back to the list.",
  noteHint: "Add details if useful, for example the supplier or invoice number.",
  noteOther: "Please say what happened.",
} as const;

const below = (now: number) => `That would take stock below 0. You only have ${formatQty(now)}.`;

/** A whole number from typed text, or null. Digits only, so nothing goes through float parsing. */
function parseQuantity(text: string): number | null {
  const cleaned = text.trim();
  if (!/^\d{1,9}$/.test(cleaned)) return null;
  return Number.parseInt(cleaned, 10);
}

function quantityProblem(mode: StockMode, text: string): string | null {
  const quantity = parseQuantity(text);
  if (quantity === null || (mode !== "set" && quantity < 1)) {
    return mode === "set" ? COPY.quantitySet : COPY.quantityAdd;
  }
  return quantity > MAX_QTY ? COPY.tooBig : null;
}

/** The count the change would leave, or null while the quantity is not a usable number. Display only. */
function previewAfter(mode: StockMode, text: string, now: number): number | null {
  if (quantityProblem(mode, text) !== null) return null;
  const quantity = parseQuantity(text) as number;
  if (mode === "add") return now + quantity;
  if (mode === "remove") return now - quantity;
  return quantity;
}

/** The mapped message for a refusal from the server, shown inside the dialog. */
function serverMessage(error: unknown, now: number): string {
  if (error instanceof ApiError) {
    if (error.status === 409 && error.code === "stock_negative") return below(now);
    if (error.status === 422 && error.code === "stock_unchanged") return COPY.same;
    if (error.status === 404) return COPY.gone;
  }
  return genericMessage(error);
}

interface AdjustStockDialogProps {
  product: StockTarget;
  /** Called when the dialog is dismissed or the change was saved. The parent then stops rendering it. */
  onClose: () => void;
  /** Called with the server's answer after a saved change (the edit page checks the version). */
  onAdjusted?: (result: StockAdjustOut) => void;
}

/**
 * The only place stock is changed (STK-01, D-09). Render it only while it should be open; it opens
 * itself as a modal and closes through `onClose`. The preview is for the admin's eyes: the server
 * recomputes the count under a row lock and its refusals are shown here with the inputs kept (T-02-54).
 */
export function AdjustStockDialog({ product, onClose, onAdjusted }: AdjustStockDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLSelectElement>(null);
  const titleId = useId();
  const subtitleId = useId();
  const groupName = useId();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<StockMode>("add");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState<StockReason | "">("");
  const [note, setNote] = useState("");
  const [quantityError, setQuantityError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Layout effect: the dialog must be open before the browser decides where focus goes.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  /** Closing through the dialog lets the browser give focus back to the button that opened it. */
  function close() {
    const dialog = dialogRef.current;
    if (dialog?.open) dialog.close();
    else onClose();
  }

  const now = product.stock_qty;
  const modeInfo = MODES.find((item) => item.value === mode) ?? MODES[0];
  const after = previewAfter(mode, quantity, now);
  const tooLow = after !== null && after < 0;
  const unchanged = mode === "set" && after !== null && after === now;
  const blocked = tooLow || unchanged;

  function clearFeedback() {
    setFailure(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || blocked) return;
    const quantityMessage = quantityProblem(mode, quantity);
    const reasonMessage = reason === "" ? COPY.reason : null;
    setQuantityError(quantityMessage);
    setReasonError(reasonMessage);
    if (quantityMessage) return quantityRef.current?.focus();
    if (reasonMessage || reason === "") return reasonRef.current?.focus();

    setFailure(null);
    setPending(true);
    try {
      const trimmed = note.trim();
      const result = await adjustStock(product.id, {
        mode,
        quantity: parseQuantity(quantity) as number,
        reason,
        ...(trimmed ? { note: trimmed } : {}),
      });
      void applyStockAdjustment(queryClient, product.id, result);
      onAdjusted?.(result);
      toast.success(`Stock updated. ${product.name} now has ${formatQty(result.stock_qty)}.`);
      close();
    } catch (error) {
      setFailure(serverMessage(error, now));
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="dialog adjust-dialog"
      aria-labelledby={titleId}
      aria-describedby={subtitleId}
      onCancel={(event) => {
        // Esc: the dialog is closed through `onClose`, and never while the save is under way.
        event.preventDefault();
        if (!pending) close();
      }}
      onClose={() => onClose()}
    >
      <form className="dialog-content" onSubmit={(event) => void submit(event)} noValidate>
        <h2 id={titleId} className="dialog-title">
          Adjust stock
        </h2>
        <div className="dialog-body adjust-body">
          <p id={subtitleId}>
            {product.name} · now {formatQty(now)}
          </p>

          {failure ? (
            <Callout tone="danger" role="alert">
              {failure}
            </Callout>
          ) : null}

          <fieldset className="radio-group">
            <legend className="field-label">What are you doing?</legend>
            {MODES.map((item) => (
              <label key={item.value} className="radio-option">
                <input
                  type="radio"
                  name={groupName}
                  value={item.value}
                  checked={mode === item.value}
                  disabled={pending}
                  onChange={() => {
                    setMode(item.value);
                    setQuantityError(null);
                    clearFeedback();
                  }}
                />
                {item.label}
              </label>
            ))}
          </fieldset>

          <FormField label={modeInfo.quantityLabel} required error={quantityError ?? undefined}>
            {(control) => (
              <input
                {...control}
                ref={quantityRef}
                className="input"
                inputMode="numeric"
                autoComplete="off"
                value={quantity}
                disabled={pending}
                onChange={(event) => {
                  setQuantity(event.target.value);
                  setQuantityError(null);
                  clearFeedback();
                }}
              />
            )}
          </FormField>

          <p
            className={`stock-preview${tooLow || unchanged ? " stock-preview-bad" : ""}`}
            aria-live="polite"
          >
            {after === null
              ? null
              : tooLow
                ? below(now)
                : unchanged
                  ? COPY.same
                  : `Stock after this change: ${formatQty(after)}`}
          </p>

          <FormField label="Reason" required error={reasonError ?? undefined}>
            {(control) => (
              <select
                {...control}
                ref={reasonRef}
                className="input"
                value={reason}
                disabled={pending}
                onChange={(event) => {
                  setReason(event.target.value as StockReason | "");
                  setReasonError(null);
                  clearFeedback();
                }}
              >
                <option value="">Choose a reason</option>
                {REASONS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            )}
          </FormField>

          <FormField label="Note" hint={reason === "other" ? COPY.noteOther : COPY.noteHint}>
            {(control) => (
              <>
                <textarea
                  {...control}
                  className="input"
                  rows={3}
                  maxLength={NOTE_MAX}
                  value={note}
                  disabled={pending}
                  onChange={(event) => {
                    setNote(event.target.value);
                    clearFeedback();
                  }}
                />
                <span className="field-counter">
                  {note.length.toLocaleString("en-US")} / {NOTE_MAX.toLocaleString("en-US")}
                </span>
              </>
            )}
          </FormField>
        </div>
        <div className="dialog-footer">
          <Button variant="secondary" disabled={pending} onClick={close}>
            Keep current stock
          </Button>
          <Button type="submit" disabled={blocked} pending={pending} pendingLabel="Saving…">
            Save stock change
          </Button>
        </div>
      </form>
    </dialog>
  );
}
