import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useParams } from "react-router";
import { z } from "zod";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { ErrorState } from "../../components/ErrorState";
import { FormField } from "../../components/FormField";
import { PageHeader } from "../../components/PageHeader";
import { Skeleton } from "../../components/Skeleton";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { usePageTitle } from "../../hooks/usePageTitle";
import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";
import { ApiError } from "../../lib/api";
import { applyServerErrors, genericMessage, uppercased } from "../../lib/formErrors";
import { parseGstInput, parseMoneyInput } from "../../lib/format";
import { sameVersion } from "../../lib/version";
import { categoriesKey, listCategories } from "../categories/api";
import { CategoryOptions } from "../categories/CategoryOptions";
import { PhotosCard } from "./PhotosCard";
import { StockCard } from "./StockCard";
import { StockHistoryCard } from "./StockHistoryCard";
import {
  createProduct,
  getProduct,
  invalidateProducts,
  productKeys,
  updateProduct,
  type ProductDetailAdminOut,
  type ProductFields,
  type StockAdjustOut,
} from "./api";

const SKU_PATTERN = /^[A-Z0-9][A-Z0-9._-]{0,39}$/;
const HSN_PATTERN = /^\d{4}(\d{2}){0,2}$/;
const DESCRIPTION_MAX = 2000;
const DESCRIPTION_COUNTER_FROM = 1800;
const MAX_QTY = 1_000_000;
const UNITS = ["kg", "g", "litre", "ml", "pcs", "pack", "box", "carton", "dozen"];

const CHANGED_ELSEWHERE = "This product was changed by someone else. Reload to see their changes.";

const COPY = {
  money: "Enter an amount like 1234.50.",
  gst: "Enter a percent from 0 to 40.",
  count: "Enter a whole number of 1 or more.",
  stock: "Enter a whole number of 0 or more.",
  tooBig: "Enter a number up to 10,00,000.",
  sku: "Use letters, numbers, dots, dashes or underscores, up to 40 characters.",
  skuTaken: "Another product already uses this SKU.",
  hsn: "Enter 4, 6 or 8 digits.",
  notLeaf: "Choose a sub-category. Products cannot go straight into a category that has sub-categories.",
} as const;

/** A whole number from typed text, or null. Digits only, so nothing goes through float parsing. */
function parseCount(text: string): number | null {
  const cleaned = text.trim();
  if (!/^\d{1,9}$/.test(cleaned)) return null;
  return Number.parseInt(cleaned, 10);
}

interface SchemaOptions {
  /** Create only: opening stock is typed. Editing never changes stock here. */
  creating: boolean;
}

function buildSchema({ creating }: SchemaOptions) {
  return z
    .object({
      name: z.string(),
      sku: z.string(),
      category_id: z.string(),
      description: z.string().max(DESCRIPTION_MAX, "Description can have up to 2,000 characters."),
      unit: z.string(),
      pack_size: z.string().max(80, "Pack size can have up to 80 characters."),
      hsn_code: z.string(),
      gst_rate: z.string(),
      moq: z.string(),
      qty_step: z.string(),
      price: z.string(),
      mrp: z.string(),
      icon: z.string(),
      is_active: z.boolean(),
      stock_qty: z.string(),
    })
    .superRefine((values, ctx) => {
      const fail = (path: keyof typeof values, message: string) =>
        ctx.addIssue({ code: "custom", path: [path], message });

      if (values.name.trim() === "") fail("name", "Enter name.");
      else if (values.name.trim().length > 200) fail("name", "Name can have up to 200 characters.");

      const sku = values.sku.trim().toUpperCase();
      if (sku === "") fail("sku", "Enter SKU.");
      else if (!SKU_PATTERN.test(sku)) fail("sku", COPY.sku);

      if (values.category_id === "") fail("category_id", "Choose category.");

      const unit = values.unit.trim();
      if (unit === "") fail("unit", "Enter unit.");
      else if (unit.length > 40) fail("unit", "Unit can have up to 40 characters.");

      const hsn = values.hsn_code.trim();
      if (hsn !== "" && !HSN_PATTERN.test(hsn)) fail("hsn_code", COPY.hsn);

      if (values.gst_rate.trim() === "") fail("gst_rate", "Enter GST rate.");
      else if (parseGstInput(values.gst_rate) === null) fail("gst_rate", COPY.gst);

      for (const field of ["moq", "qty_step"] as const) {
        const count = parseCount(values[field]);
        if (count === null || count < 1) fail(field, COPY.count);
        else if (count > MAX_QTY) fail(field, COPY.tooBig);
      }

      if (values.price.trim() === "") fail("price", "Enter price.");
      else if (parseMoneyInput(values.price) === null) fail("price", COPY.money);

      if (values.mrp.trim() !== "" && parseMoneyInput(values.mrp) === null) fail("mrp", COPY.money);

      if (values.icon.trim().length > 16) fail("icon", "Use a single emoji.");

      if (creating) {
        const stock = parseCount(values.stock_qty);
        if (stock === null) fail("stock_qty", COPY.stock);
        else if (stock > MAX_QTY) fail("stock_qty", COPY.tooBig);
      }
    });
}

type FormValues = z.infer<ReturnType<typeof buildSchema>>;
type FieldName = keyof FormValues;

const FIELD_NAMES: readonly FieldName[] = [
  "name",
  "sku",
  "category_id",
  "description",
  "unit",
  "pack_size",
  "hsn_code",
  "gst_rate",
  "moq",
  "qty_step",
  "price",
  "mrp",
  "icon",
  "is_active",
  "stock_qty",
];

const EMPTY: FormValues = {
  name: "",
  sku: "",
  category_id: "",
  description: "",
  unit: "",
  pack_size: "",
  hsn_code: "",
  gst_rate: "",
  moq: "1",
  qty_step: "1",
  price: "",
  mrp: "",
  icon: "",
  is_active: true,
  stock_qty: "0",
};

function valuesFrom(product: ProductDetailAdminOut): FormValues {
  return {
    name: product.name,
    sku: product.sku,
    category_id: product.category_id,
    description: product.description ?? "",
    unit: product.unit ?? "",
    pack_size: product.pack_size ?? "",
    hsn_code: product.hsn_code ?? "",
    gst_rate: product.gst_rate,
    moq: String(product.moq),
    qty_step: String(product.qty_step),
    price: product.price,
    mrp: product.mrp ?? "",
    icon: product.icon ?? "",
    is_active: product.is_active,
    stock_qty: "0",
  };
}

const blankToNull = (value: string) => (value.trim() === "" ? null : value.trim());

/** What goes to the server. Money and GST stay strings; counts are whole numbers; no float anywhere. */
function fieldsFrom(values: FormValues): ProductFields {
  return {
    sku: values.sku.trim().toUpperCase(),
    name: values.name.trim(),
    category_id: values.category_id,
    description: blankToNull(values.description),
    unit: values.unit.trim(),
    pack_size: blankToNull(values.pack_size),
    hsn_code: blankToNull(values.hsn_code),
    icon: blankToNull(values.icon),
    moq: parseCount(values.moq) ?? 1,
    qty_step: parseCount(values.qty_step) ?? 1,
    price: parseMoneyInput(values.price) ?? "",
    mrp: values.mrp.trim() === "" ? null : parseMoneyInput(values.mrp),
    gst_rate: parseGstInput(values.gst_rate) ?? "",
    is_active: values.is_active,
  };
}

/** A plain error message the API sends for a rule that is not tied to one field. */
function detailMessage(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  const detail = (error.body as { detail?: unknown } | null)?.detail;
  return typeof detail === "string" ? detail : null;
}

function Affixed({ prefix, suffix, children }: { prefix?: string; suffix?: string; children: ReactNode }) {
  return (
    <div className={`input-affix ${prefix ? "input-affix-prefix" : "input-affix-suffix"}`}>
      {prefix ? (
        <span className="affix" aria-hidden="true">
          {prefix}
        </span>
      ) : null}
      {children}
      {suffix ? (
        <span className="affix affix-end" aria-hidden="true">
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

interface ProductFormProps {
  /** Present when editing. */
  product?: ProductDetailAdminOut;
  /** Edit only: fetch the product again, replacing any edits. */
  onReload?: () => Promise<void>;
}

function ProductForm({ product: existing, onReload }: ProductFormProps) {
  const editing = existing !== undefined;
  usePageTitle(existing ? existing.name : "Add product");
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const unitListId = useId();

  const [formError, setFormError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  /**
   * The version this form edits (T-02-43): the one it loaded, moved on only by this page's own
   * saves and by its own stock changes when nobody else changed the product in between. It is
   * never read from the live cache, which other refreshes can move.
   */
  const version = useRef(existing?.updated_at ?? "");

  const categories = useQuery({ queryKey: categoriesKey, queryFn: listCategories });

  const schema = useMemo(() => buildSchema({ creating: !editing }), [editing]);
  const {
    register,
    handleSubmit,
    getValues,
    reset,
    setError,
    setValue,
    watch,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: existing ? valuesFrom(existing) : EMPTY,
    mode: "onBlur",
    reValidateMode: "onChange",
  });
  useUnsavedChangesGuard(isDirty);

  const description = watch("description");
  const isActive = watch("is_active");

  // The category options arrive after the form opens. A select cannot hold a value that has no
  // option yet, so once they are there the saved choice is put back in (it is not an edit).
  useEffect(() => {
    if (categories.data) setValue("category_id", getValues("category_id"));
  }, [categories.data, getValues, setValue]);

  // After a create the form is clean (reset below); only then may the page leave without asking.
  const announced = useRef(false);
  useEffect(() => {
    if (createdId === null || isDirty || announced.current) return;
    announced.current = true;
    toast.success("Product added. You can now add photos.");
    navigate(`/products/${createdId}`);
  }, [createdId, isDirty, navigate, toast]);

  function showFailure(error: unknown) {
    if (error instanceof ApiError && error.status === 409) {
      if (error.code === "sku_taken") {
        setError("sku", { type: "server", message: COPY.skuTaken }, { shouldFocus: true });
        return;
      }
      if (error.code === "changed_elsewhere") {
        setStale(true);
        return;
      }
    }
    if (error instanceof ApiError && error.status === 422 && error.code === "category_not_leaf") {
      setError("category_id", { type: "server", message: COPY.notLeaf }, { shouldFocus: true });
      return;
    }
    if (applyServerErrors(error, setError, FIELD_NAMES)) return;
    setFormError(detailMessage(error) ?? genericMessage(error));
  }

  async function create(values: FormValues) {
    let created: ProductDetailAdminOut;
    try {
      created = await createProduct({
        ...fieldsFrom(values),
        stock_qty: parseCount(values.stock_qty) ?? 0,
      });
    } catch (error) {
      showFailure(error);
      return;
    }
    queryClient.setQueryData(productKeys.detail(created.id), created);
    void invalidateProducts(queryClient);
    reset(values);
    setCreatedId(created.id);
  }

  async function save(account: ProductDetailAdminOut, values: FormValues) {
    let saved: ProductDetailAdminOut;
    try {
      saved = await updateProduct(account.id, {
        ...fieldsFrom(values),
        expected_updated_at: version.current,
      });
    } catch (error) {
      showFailure(error);
      return;
    }
    version.current = saved.updated_at;
    reset(valuesFrom(saved));
    queryClient.setQueryData(productKeys.detail(saved.id), saved);
    void invalidateProducts(queryClient);
    toast.success("Product saved.");
  }

  /** After a stock change: move on only if the version before it is the one this form holds. */
  function stockAdjusted(result: StockAdjustOut) {
    if (sameVersion(result.previous_updated_at, version.current)) version.current = result.updated_at;
    else setStale(true); // someone else saved the product: the typed values are kept, save is blocked
  }

  async function onSubmit(values: FormValues) {
    setFormError(null);
    if (existing) await save(existing, values);
    else await create(values);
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

  const count = description.length;

  return (
    <div className="page-content">
      <PageHeader title={existing ? existing.name : "Add product"} />
      <div className="product-layout">
        <form className="card form-card product-form-card" onSubmit={handleSubmit(onSubmit)} noValidate>
          {stale ? (
            <div style={{ marginBottom: "var(--space-md)" }}>
              <Callout tone="danger" role="alert">
                <p>{CHANGED_ELSEWHERE}</p>
                <div className="callout-actions">
                  <Button
                    variant="secondary"
                    pending={reloading}
                    pendingLabel="Reloading…"
                    onClick={() => void reload()}
                  >
                    Reload product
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
          <h2 className="form-section-title">Product details</h2>
          <p className="text-small text-muted">* Required</p>

          <div className="form-grid" style={{ marginTop: "var(--space-md)" }}>
            <FormField label="Name" required error={errors.name?.message}>
              {(control) => <input {...control} className="input" maxLength={200} {...register("name")} />}
            </FormField>
            <FormField
              label="SKU"
              required
              hint="Your own product code. CSV imports match products by this code."
              error={errors.sku?.message}
            >
              {(control) => (
                <input
                  {...control}
                  className="input"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={40}
                  {...uppercased(register("sku"))}
                />
              )}
            </FormField>
            <div className="field-wide">
              <FormField label="Category" required error={errors.category_id?.message}>
                {(control) => (
                  <select {...control} className="input" {...register("category_id")}>
                    <option value="">Choose category</option>
                    <CategoryOptions categories={categories.data ?? []} leafOnly />
                  </select>
                )}
              </FormField>
            </div>
            <div className="field-wide">
              <FormField label="Description" error={errors.description?.message}>
                {(control) => (
                  <>
                    <textarea
                      {...control}
                      className="input"
                      rows={4}
                      maxLength={DESCRIPTION_MAX}
                      {...register("description")}
                    />
                    {count >= DESCRIPTION_COUNTER_FROM ? (
                      <span className="field-counter">
                        {count.toLocaleString("en-US")} / {DESCRIPTION_MAX.toLocaleString("en-US")}
                      </span>
                    ) : null}
                  </>
                )}
              </FormField>
            </div>
            <FormField label="Unit" required hint="How it is sold." error={errors.unit?.message}>
              {(control) => (
                <>
                  <input
                    {...control}
                    className="input"
                    list={unitListId}
                    autoComplete="off"
                    maxLength={40}
                    {...register("unit")}
                  />
                  <datalist id={unitListId}>
                    {UNITS.map((unit) => (
                      <option key={unit} value={unit} />
                    ))}
                  </datalist>
                </>
              )}
            </FormField>
            <FormField label="Pack size" hint="For example: 24 x 1 kg" error={errors.pack_size?.message}>
              {(control) => <input {...control} className="input" maxLength={80} {...register("pack_size")} />}
            </FormField>
            <FormField label="HSN code" hint="Keep any leading zero." error={errors.hsn_code?.message}>
              {(control) => (
                <input
                  {...control}
                  className="input"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={8}
                  {...register("hsn_code")}
                />
              )}
            </FormField>
            <FormField
              label="GST rate"
              required
              hint="In percent, for example 5 or 18."
              error={errors.gst_rate?.message}
            >
              {(control) => (
                <Affixed suffix="%">
                  <input
                    {...control}
                    className="input"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    max="40"
                    {...register("gst_rate")}
                  />
                </Affixed>
              )}
            </FormField>
            <FormField
              label="Minimum order quantity"
              required
              hint="The smallest quantity a retailer can order."
              error={errors.moq?.message}
            >
              {(control) => (
                <input {...control} className="input" inputMode="numeric" autoComplete="off" {...register("moq")} />
              )}
            </FormField>
            <FormField
              label="Order in multiples of"
              required
              hint="Quantity goes up in steps of this. Use 1 for any quantity."
              error={errors.qty_step?.message}
            >
              {(control) => (
                <input
                  {...control}
                  className="input"
                  inputMode="numeric"
                  autoComplete="off"
                  {...register("qty_step")}
                />
              )}
            </FormField>
            <FormField
              label="Price ex-GST"
              required
              hint="Price per unit before GST."
              error={errors.price?.message}
            >
              {(control) => (
                <Affixed prefix="₹">
                  <input {...control} className="input" inputMode="decimal" autoComplete="off" {...register("price")} />
                </Affixed>
              )}
            </FormField>
            <FormField
              label="MRP"
              hint="The printed maximum retail price. Optional."
              error={errors.mrp?.message}
            >
              {(control) => (
                <Affixed prefix="₹">
                  <input {...control} className="input" inputMode="decimal" autoComplete="off" {...register("mrp")} />
                </Affixed>
              )}
            </FormField>
            <FormField
              label="Icon"
              hint="Shown instead of a photo until you add one."
              error={errors.icon?.message}
            >
              {(control) => <input {...control} className="input" autoComplete="off" {...register("icon")} />}
            </FormField>
            <Switch
              label="Show to retailers"
              hint="Hidden products cannot be found or ordered, but stay in old orders."
              checked={isActive}
              onChange={(checked) => setValue("is_active", checked, { shouldDirty: true })}
            />
            {editing ? null : (
              <FormField
                label="Opening stock"
                required
                hint="How many you have right now. Later changes use Adjust stock so there is a record."
                error={errors.stock_qty?.message}
              >
                {(control) => (
                  <input
                    {...control}
                    className="input"
                    inputMode="numeric"
                    autoComplete="off"
                    {...register("stock_qty")}
                  />
                )}
              </FormField>
            )}
          </div>

          <div className="form-actions">
            {editing ? (
              <Button type="submit" disabled={stale} pending={isSubmitting} pendingLabel="Saving…">
                Save product
              </Button>
            ) : (
              <Button type="submit" pending={isSubmitting} pendingLabel="Adding…">
                Add product
              </Button>
            )}
            <Link to="/products" className="button button-secondary">
              Back to products
            </Link>
          </div>
        </form>

        <aside className="product-side">
          {existing ? (
            <>
              <PhotosCard product={existing} />
              <StockCard product={existing} onAdjusted={stockAdjusted} />
              <StockHistoryCard productId={existing.id} />
            </>
          ) : (
            <section className="card side-card" aria-disabled="true" aria-labelledby="photos-card-title">
              <h2 id="photos-card-title">Photos</h2>
              <p>Save the product first, then add photos.</p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

/** Names the page while the real form (which names it after the product) is not on screen yet. */
function Title({ text }: { text: string }) {
  usePageTitle(text);
  return null;
}

function EditProduct({ id }: { id: string }) {
  // The page keeps the product as it was when opened (and as this page changed it): a background
  // refetch would silently move the "changed by someone else" check forward (T-02-43).
  const query = useQuery({
    queryKey: productKeys.detail(id),
    queryFn: () => getProduct(id),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [reloads, setReloads] = useState(0);

  if (query.isPending) {
    return (
      <div className="page-content" aria-busy="true">
        <Title text="Edit product" />
        <PageHeader title="Edit product" />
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
          <Title text="Edit product" />
          <div className="state-box" role="alert">
            <h2>That product no longer exists.</h2>
            <p className="text-muted">It may have been removed. Go back to the list.</p>
            <div className="state-actions">
              <Link to="/products" className="button button-secondary">
                Back to products
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="page-content">
        <Title text="Edit product" />
        <ErrorState things="this product" onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return (
    <ProductForm
      key={`${query.data.id}:${reloads}`}
      product={query.data}
      onReload={async () => {
        await query.refetch();
        setReloads((count) => count + 1);
      }}
    />
  );
}

/** /products/new adds a product; /products/:productId edits one. */
export function ProductFormPage() {
  const { productId } = useParams();
  return productId ? <EditProduct id={productId} /> : <ProductForm />;
}
