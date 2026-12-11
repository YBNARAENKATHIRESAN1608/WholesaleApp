import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { MESSAGES } from "../../auth/AuthProvider";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { FormField } from "../../components/FormField";
import { ImageUpload, notAPhoto, photoTooBig, type PickedFiles } from "../../components/ImageUpload";
import { PageHeader } from "../../components/PageHeader";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { usePageTitle } from "../../hooks/usePageTitle";
import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";
import { ApiError } from "../../lib/api";
import { applyServerErrors, genericMessage } from "../../lib/formErrors";
import {
  createBanner,
  invalidatePromotions,
  uploadBannerImage,
  type BannerFields,
} from "./api";
import { BannerPreview } from "./BannerPreview";
import "./promotions.css";

const TITLE_MAX = 60;
const SUBTITLE_MAX = 100;
/** A counter shows from 80 percent of the limit. */
const TITLE_COUNTER_FROM = 48;
const SUBTITLE_COUNTER_FROM = 80;

const COPY = {
  image: "Add a banner image.",
  title: "Enter a title for the banner.",
  order: "Enter a whole number from 0 to 999.",
} as const;

const schema = z
  .object({
    title: z.string(),
    subtitle: z.string(),
    link_type: z.enum(["none", "product", "category"]),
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
    if (parseOrder(values.sort_order) === null) fail("sort_order", COPY.order);
  });

type FormValues = z.infer<typeof schema>;
type FieldName = keyof FormValues;

const FIELD_NAMES: readonly FieldName[] = [
  "title",
  "subtitle",
  "link_type",
  "starts_on",
  "ends_on",
  "sort_order",
  "is_active",
];

const EMPTY: FormValues = {
  title: "",
  subtitle: "",
  link_type: "none",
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

const blankToNull = (value: string) => (value.trim() === "" ? null : value.trim());

/** What goes to the server. Dates stay "YYYY-MM-DD" strings (whole days in India time). */
function fieldsFrom(values: FormValues): BannerFields {
  return {
    title: values.title.trim(),
    subtitle: blankToNull(values.subtitle),
    link_type: "none",
    link_id: null,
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

function BannerForm() {
  usePageTitle("New banner");
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [formError, setFormError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [leaving, setLeaving] = useState<string | null>(null);
  /** The banner this form has already created: a retry after a failed picture upload does not create it twice. */
  const created = useRef<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    setValue,
    watch,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY,
    mode: "onBlur",
    reValidateMode: "onChange",
  });
  const dirty = isDirty || file !== null;
  useUnsavedChangesGuard(dirty);

  const title = watch("title");
  const subtitle = watch("subtitle");
  const isActive = watch("is_active");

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

  // After a save the form is clean (reset below); only then may the page leave without asking.
  const announced = useRef(false);
  useEffect(() => {
    if (leaving === null || dirty || announced.current) return;
    announced.current = true;
    toast.success(leaving);
    navigate("/promotions");
  }, [leaving, dirty, navigate, toast]);

  function showFailure(error: unknown) {
    if (applyServerErrors(error, setError, FIELD_NAMES)) return;
    setFormError(genericMessage(error));
  }

  function onFiles(picked: PickedFiles) {
    setProblems(picked.refused);
    const next = picked.accepted[0];
    if (next) {
      setFile(next);
      setImageError(null);
    }
  }

  async function onValid(values: FormValues) {
    setFormError(null);
    if (file === null) {
      setImageError(COPY.image);
      return;
    }
    if (created.current === null) {
      let banner;
      try {
        banner = await createBanner(fieldsFrom(values));
      } catch (error) {
        showFailure(error);
        return;
      }
      created.current = banner.id;
      void invalidatePromotions(queryClient);
      reset(values);
    }
    try {
      await uploadBannerImage(created.current, file);
    } catch (error) {
      setProblems([uploadMessage(error, file.name)]);
      return;
    }
    void invalidatePromotions(queryClient);
    setProblems([]);
    setFile(null);
    reset(values);
    setLeaving("Banner saved.");
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // The picture is not a form field, so its "missing" message is raised here, beside the field errors.
    if (file === null) setImageError(COPY.image);
    return handleSubmit(onValid)(event);
  }

  const titleCount = title.length;
  const subtitleCount = subtitle.length;
  const imageErrorId = "banner-image-error";
  const imageLabelId = "banner-image-label";

  return (
    <div className="page-content">
      <PageHeader title="Add banner" />
      <form className="card form-card banner-form-card" onSubmit={onSubmit} noValidate>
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
            <span id={imageLabelId} className="field-label">
              Banner image <span aria-hidden="true">*</span>
            </span>
            <ImageUpload remaining={1} maxFiles={1} onFiles={onFiles} />
            {file ? <p className="text-small">Chosen: {file.name}</p> : null}
            {imageError ? (
              <p id={imageErrorId} className="field-error">
                {imageError}
              </p>
            ) : null}
          </div>
          <div className="banner-preview-block">
            <span className="field-label">Preview</span>
            <BannerPreview imageSrc={fileUrl} title={title} subtitle={subtitle} />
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
                  {titleCount >= TITLE_COUNTER_FROM ? (
                    <span className="field-counter">
                      {titleCount} / {TITLE_MAX}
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
                  {subtitleCount >= SUBTITLE_COUNTER_FROM ? (
                    <span className="field-counter">
                      {subtitleCount} / {SUBTITLE_MAX}
                    </span>
                  ) : null}
                </>
              )}
            </FormField>
          </div>

          <fieldset className="radio-cards field-wide">
            <legend>When tapped, open</legend>
            <label className="radio-card">
              <input type="radio" value="none" {...register("link_type")} />
              <span>
                <span className="radio-card-title">Nothing</span>
                <span className="radio-card-help">The banner is just a picture.</span>
              </span>
            </label>
          </fieldset>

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
          <Button type="submit" pending={isSubmitting} pendingLabel="Saving…">
            Save banner
          </Button>
          <Link to="/promotions" className="button button-secondary">
            Back to promotions
          </Link>
        </div>
      </form>
    </div>
  );
}

/** /promotions/banners/new adds a banner; /promotions/banners/:bannerId edits one. */
export function BannerFormPage() {
  return <BannerForm />;
}
