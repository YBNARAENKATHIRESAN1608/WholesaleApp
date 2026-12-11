import { useQueryClient } from "@tanstack/react-query";
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { FormField } from "../../components/FormField";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { genericMessage } from "../../lib/formErrors";
import { createFeatured, invalidatePromotions, type FeaturedFields, type FeaturedKind } from "./api";
import { EntityPicker, type PickedProduct } from "./EntityPicker";

/** What the dialog is for: a new featured entry, or (Task 2) an existing one. */
export type FeaturedTarget = { mode: "create" };

const KINDS: { value: FeaturedKind; title: string; help: string }[] = [
  {
    value: "product_of_day",
    title: "Product of the day",
    help: "Shown in its own box near the top of the home screen. Only one is shown at a time.",
  },
  {
    value: "featured",
    title: "Featured",
    help: "Shown in the Featured products list on the home screen.",
  },
];

interface FeaturedDialogProps {
  target: FeaturedTarget;
  /** Called when the dialog is dismissed or the entry was saved. The parent then stops rendering it. */
  onClose: () => void;
}

/**
 * Add one featured product or product of the day (PRM-02, D-15, D-16, UI-SPEC B2). Render it only
 * while it should be open; it opens itself as a modal and closes through `onClose`. The label is a
 * tag only: nothing here, or on the server, changes the price.
 */
export function FeaturedDialog({ onClose }: FeaturedDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [product, setProduct] = useState<PickedProduct | null>(null);
  const [kind, setKind] = useState<FeaturedKind>("product_of_day");
  const [label, setLabel] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [order, setOrder] = useState("0");
  const [active, setActive] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Layout effect: the dialog must be open before the browser decides where focus goes.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    dialog?.querySelector<HTMLInputElement>('[role="combobox"]')?.focus();
  }, []);

  /** Closing through the dialog lets the browser give focus back to the button that opened it. */
  function close() {
    const dialog = dialogRef.current;
    if (dialog?.open) dialog.close();
    else onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !product) return;
    const fields: FeaturedFields = {
      product_id: product.id,
      kind,
      discount_label: label.trim() === "" ? null : label.trim(),
      starts_on: startsOn === "" ? null : startsOn,
      ends_on: endsOn === "" ? null : endsOn,
      sort_order: kind === "featured" ? Number.parseInt(order.trim(), 10) || 0 : 0,
      is_active: active,
    };
    setFailure(null);
    setPending(true);
    try {
      await createFeatured(fields);
      void invalidatePromotions(queryClient);
      toast.success("Featured product saved.");
      close();
    } catch (error) {
      setFailure(genericMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="dialog featured-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        // Esc: the dialog is closed through `onClose`, and never while the save is under way.
        event.preventDefault();
        if (!pending) close();
      }}
      onClose={() => onClose()}
    >
      <form className="dialog-content" onSubmit={(event) => void submit(event)} noValidate>
        <h2 id={titleId} className="dialog-title">
          Add featured product
        </h2>
        <div className="dialog-body featured-body">
          {failure ? (
            <Callout tone="danger" role="alert">
              {failure}
            </Callout>
          ) : null}

          <EntityPicker label="Product" value={product} onChange={setProduct} />

          <fieldset className="radio-cards featured-kinds">
            <legend>Show as</legend>
            {KINDS.map((option) => (
              <label key={option.value} className="radio-card">
                <input
                  type="radio"
                  name="featured-kind"
                  value={option.value}
                  checked={kind === option.value}
                  disabled={pending}
                  onChange={() => setKind(option.value)}
                />
                <span>
                  <span className="radio-card-title">{option.title}</span>
                  <span className="radio-card-help">{option.help}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <FormField label="Label" hint="Shown as a tag, for example 10% OFF. It does not change the price.">
            {(control) => (
              <input
                {...control}
                className="input"
                autoComplete="off"
                value={label}
                disabled={pending}
                onChange={(event) => setLabel(event.target.value)}
              />
            )}
          </FormField>

          <FormField label="Start date" hint="Leave blank to start now.">
            {(control) => (
              <input
                {...control}
                className="input"
                type="date"
                value={startsOn}
                disabled={pending}
                onChange={(event) => setStartsOn(event.target.value)}
              />
            )}
          </FormField>
          <FormField label="End date" hint="Leave blank to keep showing it.">
            {(control) => (
              <input
                {...control}
                className="input"
                type="date"
                value={endsOn}
                disabled={pending}
                onChange={(event) => setEndsOn(event.target.value)}
              />
            )}
          </FormField>

          {kind === "featured" ? (
            <FormField label="Order" hint="Smaller numbers come first.">
              {(control) => (
                <input
                  {...control}
                  className="input"
                  inputMode="numeric"
                  autoComplete="off"
                  value={order}
                  disabled={pending}
                  onChange={(event) => setOrder(event.target.value)}
                />
              )}
            </FormField>
          ) : null}

          <Switch label="Show on the home screen" checked={active} disabled={pending} onChange={setActive} />
        </div>
        <div className="dialog-footer">
          <Button variant="secondary" disabled={pending} onClick={close}>
            Back to featured products
          </Button>
          <Button type="submit" pending={pending} pendingLabel="Saving…">
            Save featured product
          </Button>
        </div>
      </form>
    </dialog>
  );
}
