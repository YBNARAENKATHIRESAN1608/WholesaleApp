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
  categoriesKey,
  createCategory,
  invalidateCategories,
  updateCategory,
  type CategoryOut,
} from "./api";

/** What the dialog is for: a new category (optionally under a parent) or an existing one. */
export type CategoryTarget =
  | { mode: "create"; parentId: string | null }
  | { mode: "edit"; category: CategoryOut };

interface Fields {
  name: string;
  parent_id: string;
  icon: string;
  sort_order: string;
}
type FieldName = keyof Fields;
const FIELD_NAMES: readonly FieldName[] = ["name", "parent_id", "icon", "sort_order"];

const NAME_MAX = 80;
const ICON_MAX = 16;
const SORT_MAX = 100_000;

const COPY = {
  name: "Enter name.",
  icon: "Use a single emoji.",
  sort: "Enter a whole number of 0 or more.",
  sortBig: "Enter a number up to 1,00,000.",
  slugTaken: "Another category has a very similar name. Use a different name.",
  depth: "A sub-category cannot have its own sub-categories.",
  hasProducts:
    "The parent category has products in it, so it cannot have sub-categories. Move its products to another category first.",
  gone: "This category no longer exists. Reload categories to see the current list.",
  changedElsewhere: "This category was changed by someone else. Reload to see their changes.",
  hasChildren: "This category has sub-categories, so it must stay at the top level.",
  parentNone: "None (top-level category)",
  iconHint: "Shown when a product has no photo.",
  sortHint: "Lower numbers show first. Equal numbers are sorted by name.",
  showHint: "Retailers cannot see a hidden category or anything inside it.",
  hideBody:
    "Retailers will no longer see this category or anything inside it. Existing orders keep their history. You can show it again later.",
} as const;

/** The highest sort number among the categories under `parentId` (null: the top level), plus one. */
export function nextSortOrder(categories: CategoryOut[], parentId: string | null): number {
  const siblings = categories.filter((category) => (category.parent_id ?? null) === parentId);
  return Math.max(0, ...siblings.map((category) => category.sort_order)) + 1;
}

function sortProblem(text: string): string | null {
  const cleaned = text.trim();
  if (!/^\d{1,9}$/.test(cleaned)) return COPY.sort;
  return Number.parseInt(cleaned, 10) > SORT_MAX ? COPY.sortBig : null;
}

interface CategoryDialogProps {
  /** Every category the screen shows: the parent choices and the default sort number come from it. */
  categories: CategoryOut[];
  target: CategoryTarget;
  /** Called when the dialog is dismissed or the category was saved. The parent then stops rendering it. */
  onClose: () => void;
}

/**
 * Create or edit one category (CAT-05). Render it only while it should be open; it opens itself as a
 * modal and closes through `onClose`. The web-address slug is made by the server and never shown.
 */
export function CategoryDialog({ categories, target, onClose }: CategoryDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const parentRef = useRef<HTMLSelectElement>(null);
  const iconRef = useRef<HTMLInputElement>(null);
  const sortRef = useRef<HTMLInputElement>(null);
  /** The field with a problem, to focus as soon as the fields can take focus. */
  const focusAfterSave = useRef<FieldName | null>(null);
  const titleId = useId();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();

  const editing = target.mode === "edit";
  const existing = target.mode === "edit" ? target.category : null;
  const startParent = target.mode === "edit" ? (target.category.parent_id ?? null) : target.parentId;

  const [values, setValues] = useState<Fields>({
    name: existing?.name ?? "",
    parent_id: startParent ?? "",
    icon: existing?.icon ?? "",
    sort_order: String(existing ? existing.sort_order : nextSortOrder(categories, startParent)),
  });
  const [active, setActive] = useState(existing?.is_active ?? true);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [pending, setPending] = useState(false);
  /** Until the admin types a sort number themselves, it follows the chosen parent. */
  const sortTouched = useRef(false);

  // Layout effect: the dialog must be open before the browser decides where focus goes.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    nameRef.current?.focus(); // the first field
  }, []);

  /** Closing through the dialog lets the browser give focus back to the button that opened it. */
  function close() {
    const dialog = dialogRef.current;
    if (dialog?.open) dialog.close();
    else onClose();
  }

  const parents = categories
    .filter((category) => category.parent_id === null && category.id !== existing?.id)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const parentLocked = existing?.has_children === true;

  function change(name: FieldName, value: string) {
    setValues((previous) => {
      const next = { ...previous, [name]: value };
      if (name === "parent_id" && !editing && !sortTouched.current) {
        next.sort_order = String(nextSortOrder(categories, value === "" ? null : value));
      }
      return next;
    });
    if (name === "sort_order") sortTouched.current = true;
    setErrors((previous) => ({ ...previous, [name]: undefined }));
    setFailure(null);
  }

  function validate(): Partial<Record<FieldName, string>> {
    const problems: Partial<Record<FieldName, string>> = {};
    const name = values.name.trim();
    if (name === "") problems.name = COPY.name;
    if (values.icon.trim().length > ICON_MAX) problems.icon = COPY.icon;
    const sort = sortProblem(values.sort_order);
    if (sort) problems.sort_order = sort;
    return problems;
  }

  // Focus goes to the first field with a problem, but only once the fields are enabled again:
  // a refused save leaves them disabled until it has finished.
  useEffect(() => {
    if (pending || focusAfterSave.current === null) return;
    const name = focusAfterSave.current;
    focusAfterSave.current = null;
    ({ name: nameRef, parent_id: parentRef, icon: iconRef, sort_order: sortRef })[name].current?.focus();
  }, [pending, errors]);

  function show(problems: Partial<Record<FieldName, string>>) {
    setErrors(problems);
    focusAfterSave.current = FIELD_NAMES.find((name) => problems[name]) ?? null;
  }

  async function reload() {
    setReloading(true);
    try {
      await queryClient.refetchQueries({ queryKey: categoriesKey });
    } finally {
      setReloading(false);
    }
    close();
  }

  function mapFailure(error: unknown) {
    if (error instanceof ApiError) {
      if (error.status === 409 && error.code === "slug_taken") return show({ name: COPY.slugTaken });
      if (error.status === 409 && error.code === "changed_elsewhere") return setStale(true);
      if (error.status === 422 && error.code === "category_depth") return setFailure(COPY.depth);
      if (error.status === 409 && error.code === "category_has_products") return setFailure(COPY.hasProducts);
      if (error.status === 404) return setFailure(COPY.gone);
    }
    const landed: Partial<Record<FieldName, string>> = {};
    const matched = applyServerErrors<Fields>(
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
    if (Object.values(problems).some(Boolean)) return show(problems);

    // Hiding something that retailers can see today is the one change that asks first (T-02-55).
    if (existing && existing.is_active && !active) {
      const agreed = await confirm({
        title: `Hide ${existing.name}?`,
        body: COPY.hideBody,
        confirmLabel: "Hide category",
        cancelLabel: "Keep category visible",
        destructive: true,
      });
      if (!agreed) return;
    }

    setFailure(null);
    setPending(true);
    try {
      const name = values.name.trim();
      const icon = values.icon.trim();
      const parentId = values.parent_id === "" ? null : values.parent_id;
      const sortOrder = Number.parseInt(values.sort_order.trim(), 10);
      if (existing) {
        await updateCategory(existing.id, {
          name,
          parent_id: parentLocked ? null : parentId,
          icon: icon === "" ? null : icon,
          sort_order: sortOrder,
          is_active: active,
          expected_updated_at: existing.updated_at,
        });
      } else {
        await createCategory({
          name,
          parent_id: parentId,
          ...(icon === "" ? {} : { icon }),
          sort_order: sortOrder,
          is_active: active,
        });
      }
      void invalidateCategories(queryClient);
      toast.success("Category saved.");
      close();
    } catch (error) {
      mapFailure(error);
    } finally {
      setPending(false);
    }
  }

  const title = existing ? "Edit category" : target.mode === "create" && target.parentId ? "Add sub-category" : "Add category";

  return (
    <dialog
      ref={dialogRef}
      className="dialog category-dialog"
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
          {title}
        </h2>
        <div className="dialog-body category-body">
          {stale ? (
            <Callout tone="danger" role="alert">
              <p>{COPY.changedElsewhere}</p>
              <div className="callout-actions">
                <Button variant="secondary" pending={reloading} pendingLabel="Reloading…" onClick={() => void reload()}>
                  Reload categories
                </Button>
              </div>
            </Callout>
          ) : null}
          {failure ? (
            <Callout tone="danger" role="alert">
              {failure}
            </Callout>
          ) : null}

          <FormField label="Name" required error={errors.name}>
            {(control) => (
              <input
                {...control}
                ref={nameRef}
                className="input"
                maxLength={NAME_MAX}
                autoComplete="off"
                value={values.name}
                disabled={pending}
                onChange={(event) => change("name", event.target.value)}
              />
            )}
          </FormField>

          <FormField
            label="Parent category"
            hint={parentLocked ? COPY.hasChildren : undefined}
            error={errors.parent_id}
          >
            {(control) => (
              <select
                {...control}
                ref={parentRef}
                className="input"
                value={parentLocked ? "" : values.parent_id}
                disabled={pending || parentLocked}
                onChange={(event) => change("parent_id", event.target.value)}
              >
                <option value="">{COPY.parentNone}</option>
                {parents.map((parent) => (
                  <option key={parent.id} value={parent.id}>
                    {parent.is_active ? parent.name : `${parent.name} (hidden)`}
                  </option>
                ))}
              </select>
            )}
          </FormField>

          <FormField label="Icon" hint={COPY.iconHint} error={errors.icon}>
            {(control) => (
              <input
                {...control}
                ref={iconRef}
                className="input"
                autoComplete="off"
                value={values.icon}
                disabled={pending}
                onChange={(event) => change("icon", event.target.value)}
              />
            )}
          </FormField>

          <FormField label="Sort order" hint={COPY.sortHint} error={errors.sort_order}>
            {(control) => (
              <input
                {...control}
                ref={sortRef}
                className="input"
                inputMode="numeric"
                autoComplete="off"
                value={values.sort_order}
                disabled={pending}
                onChange={(event) => change("sort_order", event.target.value)}
              />
            )}
          </FormField>

          <Switch label="Show to retailers" hint={COPY.showHint} checked={active} onChange={setActive} />
        </div>
        <div className="dialog-footer">
          <Button variant="secondary" disabled={pending} onClick={close}>
            Back to categories
          </Button>
          <Button type="submit" disabled={stale} pending={pending} pendingLabel="Saving…">
            Save category
          </Button>
        </div>
      </form>
    </dialog>
  );
}
