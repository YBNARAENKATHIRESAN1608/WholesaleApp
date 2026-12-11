import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { useConfirm } from "../../components/ConfirmDialog";
import { FormField } from "../../components/FormField";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { ApiError } from "../../lib/api";
import { applyServerErrors, genericMessage } from "../../lib/formErrors";
import {
  createFeatured,
  deleteFeatured,
  invalidatePromotions,
  overlapMessage,
  overlapProductName,
  promotionKeys,
  updateFeatured,
  type FeaturedAdminOut,
  type FeaturedFields,
  type FeaturedKind,
} from "./api";
import { EntityPicker, type PickedProduct } from "./EntityPicker";

/** What the dialog is for: a new featured entry, or an existing one (edit and remove). */
export type FeaturedTarget = { mode: "create" } | { mode: "edit"; entry: FeaturedAdminOut };

const LABEL_MAX = 20;

const COPY = {
  product: "Choose a product.",
  productHidden: "This product is hidden. Choose an active product.",
  label: `Use ${LABEL_MAX} characters or fewer.`,
  dates: "The end date is before the start date.",
  order: "Enter a whole number from 0 to 999.",
  gone: "This featured product no longer exists. Reload to see the current list.",
  changedElsewhere: "This featured product was changed by someone else. Reload to see their changes.",
  removeBody: "It disappears from the app home screen straight away. The product itself is not changed.",
} as const;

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

/** Fields that can carry a message of their own. */
type FieldName = "product_id" | "discount_label" | "starts_on" | "ends_on" | "sort_order";
const FIELD_NAMES: readonly FieldName[] = ["product_id", "discount_label", "starts_on", "ends_on", "sort_order"];

interface Values {
  product: PickedProduct | null;
  kind: FeaturedKind;
  label: string;
  startsOn: string;
  endsOn: string;
  order: string;
  active: boolean;
}

function startValues(entry: FeaturedAdminOut | null): Values {
  if (!entry) {
    // "Featured" is the quieter choice: a product of the day takes the top box of the home screen.
    return { product: null, kind: "featured", label: "", startsOn: "", endsOn: "", order: "0", active: true };
  }
  return {
    product: { id: entry.product_id, name: entry.product_name, sku: entry.product_sku },
    kind: entry.kind,
    label: entry.discount_label ?? "",
    startsOn: entry.starts_on ?? "",
    endsOn: entry.ends_on ?? "",
    order: String(entry.sort_order),
    active: entry.is_active,
  };
}

function sameValues(a: Values, b: Values): boolean {
  return (
    (a.product?.id ?? null) === (b.product?.id ?? null) &&
    a.kind === b.kind &&
    a.label === b.label &&
    a.startsOn === b.startsOn &&
    a.endsOn === b.endsOn &&
    a.order === b.order &&
    a.active === b.active
  );
}

/** A whole number from 0 to 999 from typed text, or null. Digits only. */
function parseOrder(text: string): number | null {
  const cleaned = text.trim();
  return /^\d{1,3}$/.test(cleaned) ? Number.parseInt(cleaned, 10) : null;
}

type Problems = Partial<Record<FieldName, string>>;

interface FeaturedDialogProps {
  target: FeaturedTarget;
  /** Called when the dialog is dismissed or the entry was saved or removed. The parent then stops rendering it. */
  onClose: () => void;
}

/**
 * Add, edit or remove one featured product or product of the day (PRM-02, D-15, D-16, UI-SPEC B2).
 * Render it only while it should be open; it opens itself as a modal and closes through `onClose`.
 * The label is a tag only: nothing here, or on the server, changes the price.
 */
export function FeaturedDialog({ target, onClose }: FeaturedDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const labelRef = useRef<HTMLInputElement>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const orderRef = useRef<HTMLInputElement>(null);
  /** The field with a problem, to focus as soon as the fields can take focus. */
  const focusAfterSave = useRef<FieldName | null>(null);
  const titleId = useId();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();

  const existing = target.mode === "edit" ? target.entry : null;
  const [initial] = useState(() => startValues(existing));
  const [values, setValues] = useState<Values>(initial);
  const [errors, setErrors] = useState<Problems>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [pending, setPending] = useState(false);

  const dirty = !sameValues(values, initial);

  // Layout effect: the dialog must be open before the browser decides where focus goes.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    dialog?.querySelector<HTMLInputElement>('[role="combobox"]')?.focus(); // the first field
  }, []);

  /** Closing through the dialog lets the browser give focus back to the button that opened it. */
  function close() {
    const dialog = dialogRef.current;
    if (dialog?.open) dialog.close();
    else onClose();
  }

  /** Esc and a click on the scrim: ask first when the form was edited, never while saving. */
  async function dismiss() {
    if (pending) return;
    if (dirty) {
      const leave = await confirm({
        title: "Leave without saving?",
        body: "The changes you made will be lost.",
        confirmLabel: "Leave without saving",
        cancelLabel: "Keep editing",
        destructive: true,
      });
      if (!leave) return;
    }
    close();
  }

  function change(changes: Partial<Values>, field?: FieldName) {
    setValues((previous) => ({ ...previous, ...changes }));
    if (field) setErrors((previous) => ({ ...previous, [field]: undefined }));
    setFailure(null);
  }

  function validate(): Problems {
    const problems: Problems = {};
    if (!values.product) problems.product_id = COPY.product;
    if (values.label.trim().length > LABEL_MAX) problems.discount_label = COPY.label;
    if (values.startsOn !== "" && values.endsOn !== "" && values.endsOn < values.startsOn) {
      problems.ends_on = COPY.dates;
    }
    if (values.kind === "featured" && parseOrder(values.order) === null) problems.sort_order = COPY.order;
    return problems;
  }

  function show(problems: Problems) {
    setErrors(problems);
    focusAfterSave.current = FIELD_NAMES.find((name) => problems[name]) ?? null;
  }

  // Focus goes to the first field with a problem, but only once the fields are enabled again:
  // a refused save leaves them disabled until it has finished.
  useEffect(() => {
    if (pending || focusAfterSave.current === null) return;
    const name = focusAfterSave.current;
    focusAfterSave.current = null;
    if (name === "product_id") dialogRef.current?.querySelector<HTMLInputElement>('[role="combobox"]')?.focus();
    else ({ discount_label: labelRef, starts_on: startRef, ends_on: endRef, sort_order: orderRef })[name].current?.focus();
  }, [pending, errors]);

  async function reload() {
    setReloading(true);
    try {
      await queryClient.refetchQueries({ queryKey: promotionKeys.featured });
    } finally {
      setReloading(false);
    }
    close();
  }

  function mapFailure(error: unknown) {
    const other = overlapProductName(error);
    if (other) return setFailure(overlapMessage(other));
    if (error instanceof ApiError) {
      if (error.status === 409 && error.code === "changed_elsewhere") return setStale(true);
      if (error.status === 404) {
        setStale(true);
        return setFailure(COPY.gone);
      }
      if (error.status === 422 && error.code === "product_inactive") return show({ product_id: COPY.productHidden });
      if (error.status === 422 && error.code === "invalid_date_range") return show({ ends_on: COPY.dates });
    }
    const landed: Problems = {};
    const matched = applyServerErrors<Record<FieldName, string>>(
      error,
      (name, problem) => {
        landed[name as FieldName] = problem.message;
      },
      FIELD_NAMES,
    );
    if (matched) return show(landed);
    setFailure(genericMessage(error));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || stale) return;
    const problems = validate();
    if (Object.values(problems).some(Boolean) || !values.product) return show(problems);

    const fields: FeaturedFields = {
      product_id: values.product.id,
      kind: values.kind,
      discount_label: values.label.trim() === "" ? null : values.label.trim(),
      starts_on: values.startsOn === "" ? null : values.startsOn,
      ends_on: values.endsOn === "" ? null : values.endsOn,
      // The order only matters for "Featured"; a product of the day keeps the number it had.
      sort_order: values.kind === "featured" ? (parseOrder(values.order) ?? 0) : (existing?.sort_order ?? 0),
      is_active: values.active,
    };
    setFailure(null);
    setPending(true);
    try {
      if (existing) await updateFeatured(existing.id, { ...fields, expected_updated_at: existing.updated_at });
      else await createFeatured(fields);
      void invalidatePromotions(queryClient);
      toast.success("Featured product saved.");
      close();
    } catch (error) {
      mapFailure(error);
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (!existing || pending) return;
    const agreed = await confirm({
      title: `Remove ${existing.product_name} from featured?`,
      body: COPY.removeBody,
      confirmLabel: "Remove from featured",
      cancelLabel: "Keep featured",
      destructive: true,
    });
    if (!agreed) return;
    setFailure(null);
    setPending(true);
    try {
      await deleteFeatured(existing.id);
      void invalidatePromotions(queryClient);
      toast.success("Featured product removed.");
      close();
    } catch (error) {
      mapFailure(error);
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
        // Esc: the dialog is closed through `onClose`, after the leave question when it was edited.
        event.preventDefault();
        void dismiss();
      }}
      onClick={(event) => {
        // A click on the dimmed area outside the dialog is the same as Esc.
        if (event.target === event.currentTarget) void dismiss();
      }}
      onClose={() => onClose()}
    >
      <form className="dialog-content" onSubmit={(event) => void submit(event)} noValidate>
        <h2 id={titleId} className="dialog-title">
          {existing ? "Edit featured product" : "Add featured product"}
        </h2>
        <div className="dialog-body featured-body">
          {failure || stale ? (
            <Callout tone="danger" role="alert">
              <p>{failure ?? COPY.changedElsewhere}</p>
              {stale ? (
                <div className="callout-actions">
                  <Button variant="secondary" pending={reloading} pendingLabel="Reloading…" onClick={() => void reload()}>
                    Reload featured products
                  </Button>
                </div>
              ) : null}
            </Callout>
          ) : null}

          <EntityPicker
            label="Product"
            value={values.product}
            onChange={(product) => change({ product }, "product_id")}
            error={errors.product_id}
          />

          <fieldset className="radio-cards featured-kinds">
            <legend>Show as</legend>
            {KINDS.map((option) => (
              <label key={option.value} className="radio-card">
                <input
                  type="radio"
                  name="featured-kind"
                  value={option.value}
                  checked={values.kind === option.value}
                  disabled={pending}
                  onChange={() => change({ kind: option.value }, "sort_order")}
                />
                <span>
                  <span className="radio-card-title">{option.title}</span>
                  <span className="radio-card-help">{option.help}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <FormField
            label="Label"
            hint="Shown as a tag, for example 10% OFF. It does not change the price."
            error={errors.discount_label}
          >
            {(control) => (
              <input
                {...control}
                ref={labelRef}
                className="input"
                autoComplete="off"
                value={values.label}
                disabled={pending}
                onChange={(event) => change({ label: event.target.value }, "discount_label")}
              />
            )}
          </FormField>

          <FormField label="Start date" hint="Leave blank to start now." error={errors.starts_on}>
            {(control) => (
              <input
                {...control}
                ref={startRef}
                className="input"
                type="date"
                value={values.startsOn}
                disabled={pending}
                onChange={(event) => {
                  change({ startsOn: event.target.value }, "starts_on");
                  setErrors((previous) => ({ ...previous, ends_on: undefined }));
                }}
              />
            )}
          </FormField>
          <FormField label="End date" hint="Leave blank to keep showing it." error={errors.ends_on}>
            {(control) => (
              <input
                {...control}
                ref={endRef}
                className="input"
                type="date"
                value={values.endsOn}
                disabled={pending}
                onChange={(event) => change({ endsOn: event.target.value }, "ends_on")}
              />
            )}
          </FormField>

          {values.kind === "featured" ? (
            <FormField label="Order" hint="Smaller numbers come first." error={errors.sort_order}>
              {(control) => (
                <input
                  {...control}
                  ref={orderRef}
                  className="input"
                  inputMode="numeric"
                  autoComplete="off"
                  value={values.order}
                  disabled={pending}
                  onChange={(event) => change({ order: event.target.value }, "sort_order")}
                />
              )}
            </FormField>
          ) : null}

          <Switch
            label="Show on the home screen"
            checked={values.active}
            disabled={pending}
            onChange={(active) => change({ active })}
          />
        </div>
        <div className="dialog-footer">
          {existing ? (
            <Button
              variant="destructive-outline"
              className="featured-remove"
              disabled={pending}
              onClick={() => void remove()}
            >
              Remove from featured
            </Button>
          ) : null}
          <Button variant="secondary" disabled={pending} onClick={close}>
            Back to featured products
          </Button>
          <Button type="submit" disabled={stale} pending={pending} pendingLabel="Saving…">
            Save featured product
          </Button>
        </div>
      </form>
    </dialog>
  );
}
