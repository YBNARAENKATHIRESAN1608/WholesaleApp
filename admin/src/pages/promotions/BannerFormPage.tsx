import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useParams } from "react-router";
import { z } from "zod";
import { MESSAGES } from "../../auth/AuthProvider";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { useConfirm } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { FormField } from "../../components/FormField";
import { ImageUpload, notAPhoto, photoTooBig, type PickedFiles } from "../../components/ImageUpload";
import { PageHeader } from "../../components/PageHeader";
import { Skeleton } from "../../components/Skeleton";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { usePageTitle } from "../../hooks/usePageTitle";
import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";
import { ApiError } from "../../lib/api";
import { applyServerErrors, genericMessage } from "../../lib/formErrors";
import { categoriesKey, categoryOptions, listCategories, type CategoryOut } from "../categories/api";
import {
  createBanner,
  deleteBanner,
  getBanner,
  promotionKeys,
  updateBanner,
  uploadBannerImage,
  type BannerAdminOut,
  type BannerFields,
} from "./api";
import { useBannerImageUrl } from "./BannerImage";
import { BannerPreview } from "./BannerPreview";
import { EntityPicker, type PickedProduct } from "./EntityPicker";
import "./promotions.css";

const TITLE_MAX = 60;
const SUBTITLE_MAX = 100;
/** A counter shows from 80 percent of the limit. */
const TITLE_COUNTER_FROM = 48;
const SUBTITLE_COUNTER_FROM = 80;

const CHANGED_ELSEWHERE = "This banner was changed by someone else. Reload to see their changes.";

const COPY = {
  image: "Add a banner image.",
  title: "Enter a title for the banner.",
  product: "Choose a product.",
  category: "Choose a category.",
  dates: "The end date is before the start date.",
  order: "Enter a whole number from 0 to 999.",
  notShown:
    "The banner and its picture are saved, but it is still switched off. Press Save banner again to show it in the app.",
} as const;

const schema = z
  .object({
    title: z.string(),
    subtitle: z.string(),
    link_type: z.enum(["none", "product", "category"]),
    product_id: z.string(),
    category_id: z.string(),
    starts_on: z.string(),
    ends_on: z.string(),
    sort_order: z.string(),
    is_active: z.boolean(),
  })
  .superRefine((values, ctx) => {
    const fail = (path: keyof typeof values, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });

    if (values.title.trim() === "") fail("title", COPY.title);
    else if (values.title.trim().length > TITLE_MAX) fail("title", `Title can have up to ${TITLE_MAX} characters.`);
    if (values.subtitle.trim().length > SUBTITLE_MAX) {
      fail("subtitle", `Subtitle can have up to ${SUBTITLE_MAX} characters.`);
    }
    if (values.link_type === "product" && values.product_id === "") fail("product_id", COPY.product);
    if (values.link_type === "category" && values.category_id === "") fail("category_id", COPY.category);
    if (values.starts_on !== "" && values.ends_on !== "" && values.ends_on < values.starts_on) {
      fail("ends_on", COPY.dates);
    }
    if (parseOrder(values.sort_order) === null) fail("sort_order", COPY.order);
  });

type FormValues = z.infer<typeof schema>;
type FieldName = keyof FormValues;

const FIELD_NAMES: readonly FieldName[] = [
  "title",
  "subtitle",
  "link_type",
  "product_id",
  "category_id",
  "starts_on",
  "ends_on",
  "sort_order",
  "is_active",
];

const EMPTY: FormValues = {
  title: "",
  subtitle: "",
  link_type: "none",
  product_id: "",
  category_id: "",
  starts_on: "",
  ends_on: "",
  sort_order: "0",
  is_active: true,
};

/** A whole number from 0 to 999 from typed text, or null. Digits only. */
function parseOrder(text: string): number | null {
  const cleaned = text.trim();
  if (!/^\d{1,3}$/.test(cleaned)) return null;
  return Number.parseInt(cleaned, 10);
}

function valuesFrom(banner: BannerAdminOut): FormValues {
  return {
    title: banner.title,
    subtitle: banner.subtitle ?? "",
    link_type: banner.link_type,
    product_id: banner.link_type === "product" ? (banner.link_id ?? "") : "",
    category_id: banner.link_type === "category" ? (banner.link_id ?? "") : "",
    starts_on: banner.starts_on ?? "",
    ends_on: banner.ends_on ?? "",
    sort_order: String(banner.sort_order),
    is_active: banner.is_active,
  };
}

/** The saved product link as the picker shows it: the server's label is "Product: {name}". */
function pickedFrom(banner: BannerAdminOut | undefined): PickedProduct | null {
  if (!banner || banner.link_type !== "product" || !banner.link_id) return null;
  const name = banner.link_label?.replace(/^Product:\s*/, "") ?? "";
  return { id: banner.link_id, name: name || "Selected product", sku: null };
}

const blankToNull = (value: string) => (value.trim() === "" ? null : value.trim());

/** What goes to the server. Dates stay "YYYY-MM-DD" strings (whole days in India time). */
function fieldsFrom(values: FormValues): BannerFields {
  const linkId =
    values.link_type === "product" ? values.product_id : values.link_type === "category" ? values.category_id : "";
  return {
    title: values.title.trim(),
    subtitle: blankToNull(values.subtitle),
    link_type: values.link_type,
    link_id: linkId === "" ? null : linkId,
    starts_on: blankToNull(values.starts_on),
    ends_on: blankToNull(values.ends_on),
    sort_order: parseOrder(values.sort_order) ?? 0,
    is_active: values.is_active,
  };
}

/** The per-file message for a picture the server refused or could not be reached for. */
function uploadMessage(error: unknown, name: string): string {
  if (error instanceof ApiError) {
    if (error.status === 415 || error.code === "unsupported_media_type") return notAPhoto(name);
    if (error.status === 413 || error.code === "image_too_large") return photoTooBig(name);
    if (error.status === 422 && error.code === "image_unreadable") return notAPhoto(name);
    if (error.code === "network_error") return `${name} was not added. ${MESSAGES.network}`;
  }
  return `${name} was not added. Something went wrong. Try again in a moment.`;
}

/** Active categories for the select: "Tea" and "Tea / Green tea". A saved hidden choice stays visible. */
function categoryChoices(categories: CategoryOut[], selected: string): Array<{ id: string; label: string }> {
  const choices: Array<{ id: string; label: string }> = [];
  const keep = (category: CategoryOut) => category.is_active || category.id === selected;
  const label = (category: CategoryOut, text: string) => (category.is_active ? text : `${text} (hidden)`);
  for (const { parent, children } of categoryOptions(categories)) {
    if (keep(parent)) choices.push({ id: parent.id, label: label(parent, parent.name) });
    for (const child of children) {
      if (keep(child) && (parent.is_active || child.id === selected)) {
        choices.push({ id: child.id, label: label(child, `${parent.name} / ${child.name}`) });
      }
    }
  }
  return choices;
}

interface BannerFormProps {
  /** Present when editing. */
  banner?: BannerAdminOut;
  /** Edit only: fetch the banner again, replacing any edits. */
  onReload?: () => Promise<void>;
}

function BannerForm({ banner: existing, onReload }: BannerFormProps) {
  const editing = existing !== undefined;
  usePageTitle(existing ? existing.title : "New banner");
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [formError, setFormError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [hasSavedImage, setHasSavedImage] = useState(existing?.image_url != null);
  const [picked, setPicked] = useState<PickedProduct | null>(pickedFrom(existing));
  const [leaving, setLeaving] = useState<string | null>(null);
  /**
   * The banner this form edits and the version it holds (T-04-106): the one it loaded, moved on only
   * by this page's own saves. A new banner has none until the first save creates it, so a retry after
   * a failed picture upload does not create it twice. Never read from the live cache.
   */
  const target = useRef<{ id: string; version: string } | null>(
    existing ? { id: existing.id, version: existing.updated_at } : null,
  );
  /**
   * A new banner is created switched off and only switched on after its picture is saved, so a failed
   * upload never leaves a live banner with no picture. True while this page owes that switch-on.
   */
  const awaitingSwitchOn = useRef(false);
  /** The chosen picture is on the server already (a retry after the switch-on failed must not send it again). */
  const pictureSent = useRef(false);

  const categories = useQuery({ queryKey: categoriesKey, queryFn: listCategories });

  const {
    register,
    handleSubmit,
    getValues,
    reset,
    setError,
    setValue,
    watch,
    formState: { errors, isSubmitting, isDirty, dirtyFields },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: existing ? valuesFrom(existing) : EMPTY,
    mode: "onBlur",
    reValidateMode: "onChange",
  });
  const dirty = isDirty || file !== null;
  useUnsavedChangesGuard(dirty);

  const title = watch("title");
  const subtitle = watch("subtitle");
  const linkType = watch("link_type");
  const categoryId = watch("category_id");
  const isActive = watch("is_active");

  // The saved picture, fetched with the sign-in, until a new one is chosen.
  const saved = useBannerImageUrl(existing?.image_url ?? null, existing?.updated_at ?? "");

  // The chosen picture shows in the preview from an object URL that is revoked when it is replaced.
  useEffect(() => {
    if (!file) {
      setFileUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // The category options arrive after the form opens. A select cannot hold a value that has no
  // option yet, so once they are there the saved choice is put back in (it is not an edit).
  useEffect(() => {
    if (categories.data) setValue("category_id", getValues("category_id"));
  }, [categories.data, getValues, setValue]);

  // After a save or delete the form is clean (reset below); only then may the page leave without asking.
  const announced = useRef(false);
  useEffect(() => {
    if (leaving === null || dirty || announced.current) return;
    announced.current = true;
    toast.success(leaving);
    navigate("/promotions");
  }, [leaving, dirty, navigate, toast]);

  function showFailure(error: unknown) {
    if (error instanceof ApiError && error.status === 409 && error.code === "changed_elsewhere") {
      setStale(true);
      return;
    }
    if (error instanceof ApiError && error.status === 422) {
      if (error.code === "link_invalid") {
        const field = getValues("link_type") === "category" ? "category_id" : "product_id";
        setError(field, { type: "server", message: error.message }, { shouldFocus: true });
        return;
      }
      if (error.code === "invalid_date_range") {
        setError("ends_on", { type: "server", message: COPY.dates }, { shouldFocus: true });
        return;
      }
    }
    if (applyServerErrors(error, setError, FIELD_NAMES)) return;
    setFormError(genericMessage(error));
  }

  function onFiles(chosen: PickedFiles) {
    setProblems(chosen.refused);
    const next = chosen.accepted[0];
    if (next) {
      pictureSent.current = false;
      setFile(next);
      setImageError(null);
    }
  }

  const hasImage = file !== null || hasSavedImage;

  async function onValid(values: FormValues) {
    setFormError(null);
    if (!hasImage) {
      setImageError(COPY.image);
      return;
    }
    let result: BannerAdminOut | null = null;
    try {
      if (target.current === null) {
        // Created switched off: it goes live only after the picture is saved (below).
        awaitingSwitchOn.current = values.is_active;
        result = await createBanner({ ...fieldsFrom(values), is_active: false });
        target.current = { id: result.id, version: result.updated_at };
        reset(values);
      } else if (Object.keys(dirtyFields).length > 0) {
        result = await updateBanner(target.current.id, {
          ...fieldsFrom(values),
          // Still waiting for the picture: stay off, whatever the switch says.
          ...(awaitingSwitchOn.current ? { is_active: false } : {}),
          expected_updated_at: target.current.version,
        });
        target.current = { id: result.id, version: result.updated_at };
        reset(values);
      }
    } catch (error) {
      if (target.current === null) awaitingSwitchOn.current = false; // nothing was created
      showFailure(error);
      return;
    }
    const id = target.current.id;
    if (file && !pictureSent.current) {
      try {
        result = await uploadBannerImage(id, file);
      } catch (error) {
        void queryClient.invalidateQueries({ queryKey: promotionKeys.banners });
        const messages = [uploadMessage(error, file.name)];
        if (awaitingSwitchOn.current) {
          messages.push("The banner is saved but switched off. Add the picture and save again to show it.");
        }
        setProblems(messages);
        return;
      }
      pictureSent.current = true;
      target.current = { id: result.id, version: result.updated_at };
      setHasSavedImage(true);
    }
    if (awaitingSwitchOn.current) {
      if (values.is_active) {
        try {
          result = await updateBanner(id, { is_active: true, expected_updated_at: target.current.version });
        } catch (error) {
          void queryClient.invalidateQueries({ queryKey: promotionKeys.banners });
          if (error instanceof ApiError && error.status === 409 && error.code === "changed_elsewhere") {
            showFailure(error);
          } else {
            setFormError(COPY.notShown);
          }
          return;
        }
        target.current = { id: result.id, version: result.updated_at };
      }
      awaitingSwitchOn.current = false;
    }
    if (result) queryClient.setQueryData(promotionKeys.banner(id), result);
    void queryClient.invalidateQueries({ queryKey: promotionKeys.banners });
    setProblems([]);
    setFile(null);
    reset(values);
    setLeaving("Banner saved.");
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // The picture is not a form field, so its "missing" message is raised here, beside the field errors.
    if (!hasImage) setImageError(COPY.image);
    return handleSubmit(onValid)(event);
  }

  async function remove(banner: BannerAdminOut) {
    const ok = await confirm({
      title: `Delete banner "${banner.title}"?`,
      body: "It disappears from the app home screen straight away. This cannot be undone.",
      confirmLabel: "Delete banner",
      cancelLabel: "Keep banner",
      destructive: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await deleteBanner(banner.id);
    } catch (error) {
      setDeleting(false);
      setFormError(genericMessage(error));
      return;
    }
    void queryClient.invalidateQueries({ queryKey: promotionKeys.banners });
    // Nothing is left to protect: the form is made clean so leaving does not ask.
    reset(getValues());
    setFile(null);
    setLeaving("Banner deleted.");
  }

  async function reload() {
    if (!onReload) return;
    setReloading(true);
    try {
      await onReload();
    } finally {
      setReloading(false);
    }
  }

  const choices = categoryChoices(categories.data ?? [], categoryId);
  const previewSrc = fileUrl ?? saved.url;

  return (
    <div className="page-content">
      <PageHeader title={existing ? existing.title : "Add banner"} />
      <form className="card form-card banner-form-card" onSubmit={onSubmit} noValidate>
        {stale ? (
          <div style={{ marginBottom: "var(--space-md)" }}>
            <Callout tone="danger" role="alert">
              <p>{CHANGED_ELSEWHERE}</p>
              <div className="callout-actions">
                <Button variant="secondary" pending={reloading} pendingLabel="Reloading…" onClick={() => void reload()}>
                  Reload banner
                </Button>
                <span>Your unsaved edits will be replaced.</span>
              </div>
            </Callout>
          </div>
        ) : null}
        {formError ? (
          <div style={{ marginBottom: "var(--space-md)" }}>
            <Callout tone="danger" role="alert">
              {formError}
            </Callout>
          </div>
        ) : null}
        <p className="text-small text-muted">* Required</p>

        <div className="banner-media" style={{ marginTop: "var(--space-md)" }}>
          <div className="field banner-upload">
            <span className="field-label">
              Banner image <span aria-hidden="true">*</span>
            </span>
            <ImageUpload remaining={1} maxFiles={1} onFiles={onFiles} />
            {file ? <p className="text-small">Chosen: {file.name}</p> : null}
            {imageError ? <p className="field-error">{imageError}</p> : null}
          </div>
          <div className="banner-preview-block">
            <span className="field-label">Preview</span>
            <BannerPreview imageSrc={previewSrc} title={title} subtitle={subtitle} />
            <p className="text-small text-muted">This is how it looks in the app.</p>
          </div>
        </div>
        <p className="field-hint">
          Use a wide picture about twice as wide as it is tall, for example 1200 × 540. Keep the important part in
          the middle. JPEG, PNG or WebP, up to 8 MB.
        </p>
        {problems.length > 0 ? (
          <div style={{ marginTop: "var(--space-sm)" }}>
            <Callout tone="danger" role="alert">
              <ul className="photo-problems">
                {problems.map((message, index) => (
                  <li key={`${index}-${message}`}>{message}</li>
                ))}
              </ul>
            </Callout>
          </div>
        ) : null}

        <div className="form-grid" style={{ marginTop: "var(--space-md)" }}>
          <div className="field-wide">
            <FormField label="Title" required hint="Shown on the banner in large letters." error={errors.title?.message}>
              {(control) => (
                <>
                  <input {...control} className="input" maxLength={TITLE_MAX} autoComplete="off" {...register("title")} />
                  {title.length >= TITLE_COUNTER_FROM ? (
                    <span className="field-counter">
                      {title.length} / {TITLE_MAX}
                    </span>
                  ) : null}
                </>
              )}
            </FormField>
          </div>
          <div className="field-wide">
            <FormField label="Subtitle" hint="Shown under the title." error={errors.subtitle?.message}>
              {(control) => (
                <>
                  <input
                    {...control}
                    className="input"
                    maxLength={SUBTITLE_MAX}
                    autoComplete="off"
                    {...register("subtitle")}
                  />
                  {subtitle.length >= SUBTITLE_COUNTER_FROM ? (
                    <span className="field-counter">
                      {subtitle.length} / {SUBTITLE_MAX}
                    </span>
                  ) : null}
                </>
              )}
            </FormField>
          </div>

          <div className="field-wide banner-link-section">
            <fieldset className="radio-cards">
              <legend>When tapped, open</legend>
              <label className="radio-card">
                <input type="radio" value="none" {...register("link_type")} />
                <span>
                  <span className="radio-card-title">Nothing</span>
                  <span className="radio-card-help">The banner is just a picture.</span>
                </span>
              </label>
              <label className="radio-card">
                <input type="radio" value="product" {...register("link_type")} />
                <span>
                  <span className="radio-card-title">A product</span>
                  <span className="radio-card-help">Opens one product.</span>
                </span>
              </label>
              <label className="radio-card">
                <input type="radio" value="category" {...register("link_type")} />
                <span>
                  <span className="radio-card-title">A category</span>
                  <span className="radio-card-help">Opens a category or sub-category.</span>
                </span>
              </label>
            </fieldset>
            {linkType === "product" ? (
              <EntityPicker
                label="Product"
                value={picked}
                error={errors.product_id?.message}
                onChange={(next) => {
                  setPicked(next);
                  setValue("product_id", next?.id ?? "", { shouldDirty: true, shouldValidate: next !== null });
                }}
              />
            ) : null}
            {linkType === "category" ? (
              <FormField label="Category" required error={errors.category_id?.message}>
                {(control) => (
                  <select {...control} className="input" {...register("category_id")}>
                    <option value="">Choose category</option>
                    {choices.map((choice) => (
                      <option key={choice.id} value={choice.id}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                )}
              </FormField>
            ) : null}
          </div>

          <FormField label="Start date" hint="Leave blank to start now." error={errors.starts_on?.message}>
            {(control) => <input {...control} className="input" type="date" {...register("starts_on")} />}
          </FormField>
          <FormField label="End date" hint="Leave blank to keep showing it." error={errors.ends_on?.message}>
            {(control) => <input {...control} className="input" type="date" {...register("ends_on")} />}
          </FormField>
          <FormField
            label="Order"
            hint="Banners are shown from the smallest number to the largest."
            error={errors.sort_order?.message}
          >
            {(control) => (
              <input
                {...control}
                className="input"
                type="number"
                inputMode="numeric"
                min={0}
                max={999}
                {...register("sort_order")}
              />
            )}
          </FormField>
          <Switch
            label="Show this banner"
            checked={isActive}
            onChange={(checked) => setValue("is_active", checked, { shouldDirty: true })}
          />
        </div>

        <div className="form-actions">
          <Button type="submit" disabled={stale || deleting} pending={isSubmitting} pendingLabel="Saving…">
            Save banner
          </Button>
          <Link to="/promotions" className="button button-secondary">
            Back to promotions
          </Link>
          {editing && existing ? (
            <Button
              variant="destructive-outline"
              disabled={isSubmitting}
              pending={deleting}
              pendingLabel="Deleting…"
              onClick={() => void remove(existing)}
            >
              Delete banner
            </Button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

/** Names the page while the real form (which names it after the banner) is not on screen yet. */
function Title({ text }: { text: string }) {
  usePageTitle(text);
  return null;
}

function EditBanner({ id }: { id: string }) {
  // The page keeps the banner as it was when opened (and as this page changed it): a background
  // refetch would silently move the "changed by someone else" check forward (T-04-106).
  const query = useQuery({
    queryKey: promotionKeys.banner(id),
    queryFn: () => getBanner(id),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [reloads, setReloads] = useState(0);

  if (query.isPending) {
    return (
      <div className="page-content" aria-busy="true">
        <Title text="Edit banner" />
        <PageHeader title="Edit banner" />
        <div className="card form-card" style={{ display: "grid", gap: "var(--space-md)" }}>
          <Skeleton width="40%" />
          <Skeleton />
          <Skeleton />
          <Skeleton width="70%" />
        </div>
      </div>
    );
  }
  if (query.isError || !query.data) {
    if (query.error instanceof ApiError && query.error.status === 404) {
      return (
        <div className="page-content">
          <Title text="Edit banner" />
          <div className="state-box" role="alert">
            <h2>That banner no longer exists.</h2>
            <p className="text-muted">It may have been removed. Go back to the list.</p>
            <div className="state-actions">
              <Link to="/promotions" className="button button-secondary">
                Back to promotions
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="page-content">
        <Title text="Edit banner" />
        <ErrorState things="this banner" onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return (
    <BannerForm
      key={`${query.data.id}:${reloads}`}
      banner={query.data}
      onReload={async () => {
        await query.refetch();
        setReloads((count) => count + 1);
      }}
    />
  );
}

/** /promotions/banners/new adds a banner; /promotions/banners/:bannerId edits one. */
export function BannerFormPage() {
  const { bannerId } = useParams();
  return bannerId ? <EditBanner id={bannerId} /> : <BannerForm />;
}
