import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { ErrorState } from "../../components/ErrorState";
import { FormField } from "../../components/FormField";
import { PageHeader } from "../../components/PageHeader";
import { Skeleton } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";
import { usePageTitle } from "../../hooks/usePageTitle";
import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";
import { ApiError } from "../../lib/api";
import { applyServerErrors, genericMessage, uppercased } from "../../lib/formErrors";
import { GSTIN_PATTERN, GST_STATES, gstinChecksumOk } from "../../lib/gstStates";
import { getSettings, saveSettings, settingsKey, type SettingsOut } from "./api";

const ADDRESS_MAX = 500;
const ADDRESS_MIN = 15;
const LEGAL_NAME_MIN = 3;
/** A 6-digit Indian PIN code (backend _PIN_CODE_RE). */
const PIN_CODE_PATTERN = /\b[1-9][0-9]{5}\b/;
const ADDRESS_COUNTER_FROM = 400;
// D-22: invoice numbers are PREFIX/YY-YY/NNNN (at most 16 characters, GST Rule 46).
const PREFIX_MAX = 5;
const PREFIX_PATTERN = /^[A-Z0-9]{1,5}$/;
// The e-mail rules mirror SettingsIn._email_valid in backend/app/routers/admin_settings.py.
// Domain labels are letters, digits and inner hyphens; the top-level domain is 2-24 letters.
// Empty labels are impossible, so this also refuses consecutive dots in the domain.
const EMAIL_DOMAIN_PATTERN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;
// The local part: RFC 5322 atext and dots, minus "?", "&" and "=", which could add mailto: parameters.
const EMAIL_LOCAL_PATTERN = /^[A-Za-z0-9!#$%'*+/^_`{|}~.-]+$/;
const COMMON_EMAIL_PROVIDERS = [
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.in",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "rediffmail.com",
  "icloud.com",
] as const;
/** Real mail domains that sit within the edit distance of a provider above; never "correct" them. */
const EMAIL_NEAR_MISSES_OK = new Set([
  "ymail.com",
  "mail.com",
  "email.com",
  "yahoo.co.uk",
  "yahoo.co.jp",
  "yahoo.co.id",
  "yahoo.ca",
  "live.ca",
  "live.cn",
  "hotmail.ca",
]);
const EMAIL_TYPO_DISTANCE = 2;

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current.push(
        Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

/** The common provider this domain looks like a typo of, or null. */
function likelyProviderTypo(rawDomain: string): string | null {
  const domain = rawDomain.toLowerCase();
  if ((COMMON_EMAIL_PROVIDERS as readonly string[]).includes(domain) || EMAIL_NEAR_MISSES_OK.has(domain)) {
    return null;
  }
  for (const provider of COMMON_EMAIL_PROVIDERS) {
    if (domain.startsWith(provider) && /^[a-z]+$/.test(domain.slice(provider.length))) return provider;
  }
  let best: string | null = null;
  let bestDistance = EMAIL_TYPO_DISTANCE + 1;
  for (const provider of COMMON_EMAIL_PROVIDERS) {
    const distance = editDistance(domain, provider);
    if (distance < bestDistance) {
      best = provider;
      bestDistance = distance;
    }
  }
  return best;
}

/** null when the address is fine, otherwise the message to show. */
function alertEmailProblem(email: string): string | null {
  if (email.length > 254 || email.split("@").length !== 2) return COPY.email;
  const [local, domain] = email.split("@");
  if (local === "" || !EMAIL_LOCAL_PATTERN.test(local) || local.includes("..") || local.startsWith(".") || local.endsWith(".")) {
    return COPY.email;
  }
  const provider = likelyProviderTypo(domain);
  if (provider !== null) return COPY.emailTypo(local, provider);
  if (!EMAIL_DOMAIN_PATTERN.test(domain)) return COPY.email;
  return null;
}

const COPY = {
  legalName: "Enter legal name.",
  legalNameMax: "Legal name can have up to 200 characters.",
  legalNameShape: "Legal name needs at least 3 characters, including letters.",
  gstin: "Enter GSTIN.",
  // The same wording as backend/app/routers/admin_settings.py.
  gstinLength: (n: number) => `A GSTIN has exactly 15 characters. You typed ${n}.`,
  gstinFormat: "This GSTIN doesn't follow the GST format, for example 33ABCDE1234F1Z7.",
  gstinChecksum: "This GSTIN's last character doesn't match — please check for a typo.",
  gstinState: "The first two digits of the GSTIN must match the state.",
  address: "Enter address.",
  addressMax: "Address can have up to 500 characters.",
  addressPin: "Include the full address with the 6-digit PIN code.",
  state: "Choose state.",
  prefix: "Enter invoice prefix.",
  prefixShape: "Invoice prefix is 1 to 5 letters or numbers, for example INV.",
  email: "Enter an e-mail address like name@example.com.",
  emailTypo: (user: string, provider: string) => `Did you mean ${user}@${provider}?`,
  lowStock: "Enter a whole number of 0 or more.",
  lowStockMax: "Enter a whole number from 0 to 1,00,000.",
  minutes: "Enter a number from 10 to 1440.",
  changedElsewhere: "These settings were changed by someone else. Reload to see their changes.",
  saved: "Settings saved.",
} as const;

/** The numbers are typed as text so a half-typed value never turns into 0 or NaN. */
const schema = z
  .object({
    legal_name: z.string(),
    gstin: z.string(),
    address: z.string(),
    state_code: z.string(),
    invoice_prefix: z.string(),
    alert_email: z.string(),
    low_stock_threshold: z.string(),
    payment_timeout_minutes: z.string(),
  })
  .superRefine((values, ctx) => {
    const fail = (path: keyof typeof values, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });

    const legal = values.legal_name.trim();
    if (legal === "") fail("legal_name", COPY.legalName);
    else if (legal.length > 200) fail("legal_name", COPY.legalNameMax);
    else if ([...legal].length < LEGAL_NAME_MIN || !/\p{L}/u.test(legal)) {
      fail("legal_name", COPY.legalNameShape);
    }

    const gstin = values.gstin.trim().toUpperCase();
    const gstinLength = [...gstin].length;
    if (gstin === "") fail("gstin", COPY.gstin);
    else if (gstinLength !== 15) fail("gstin", COPY.gstinLength(gstinLength));
    else if (!GSTIN_PATTERN.test(gstin)) fail("gstin", COPY.gstinFormat);
    else if (values.state_code !== "" && gstin.slice(0, 2) !== values.state_code) {
      fail("gstin", COPY.gstinState);
    } else if (!gstinChecksumOk(gstin)) fail("gstin", COPY.gstinChecksum);

    const address = values.address.trim();
    if (address === "") fail("address", COPY.address);
    else if (address.length > ADDRESS_MAX) fail("address", COPY.addressMax);
    else if ([...address].length < ADDRESS_MIN || !PIN_CODE_PATTERN.test(address)) {
      fail("address", COPY.addressPin);
    }

    if (values.state_code === "") fail("state_code", COPY.state);

    const prefix = values.invoice_prefix.trim().toUpperCase();
    if (prefix === "") fail("invoice_prefix", COPY.prefix);
    else if (!PREFIX_PATTERN.test(prefix)) fail("invoice_prefix", COPY.prefixShape);

    const email = values.alert_email.trim();
    const emailProblem = email === "" ? null : alertEmailProblem(email);
    if (emailProblem !== null) fail("alert_email", emailProblem);

    const low = values.low_stock_threshold.trim();
    if (!/^[0-9]+$/.test(low)) fail("low_stock_threshold", COPY.lowStock);
    else if (Number(low) > 100000) fail("low_stock_threshold", COPY.lowStockMax);

    const minutes = values.payment_timeout_minutes.trim();
    if (!/^[0-9]+$/.test(minutes) || Number(minutes) < 10 || Number(minutes) > 1440) {
      fail("payment_timeout_minutes", COPY.minutes);
    }
  });

type FormValues = z.infer<typeof schema>;
type FieldName = keyof FormValues;

const FIELD_NAMES: readonly FieldName[] = [
  "legal_name",
  "gstin",
  "address",
  "state_code",
  "invoice_prefix",
  "alert_email",
  "low_stock_threshold",
  "payment_timeout_minutes",
];

function valuesFrom(settings: SettingsOut): FormValues {
  return {
    legal_name: settings.legal_name ?? "",
    gstin: settings.gstin ?? "",
    address: settings.address ?? "",
    state_code: settings.state_code ?? "",
    invoice_prefix: settings.invoice_prefix,
    alert_email: settings.alert_email ?? "",
    low_stock_threshold: String(settings.low_stock_threshold),
    payment_timeout_minutes: String(settings.payment_timeout_minutes),
  };
}

interface SettingsFormProps {
  settings: SettingsOut;
  onReload: () => Promise<void>;
}

function SettingsForm({ settings, onReload }: SettingsFormProps) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [reloading, setReloading] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    trigger,
    watch,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: valuesFrom(settings),
    mode: "onBlur",
    reValidateMode: "onChange",
  });
  useUnsavedChangesGuard(isDirty);

  // Saved settings can predate a rule (for example a 6-character invoice prefix from before D-22):
  // check them on open so the admin sees what to fix before saving.
  const hasSavedRow = settings.updated_at !== null;
  useEffect(() => {
    if (hasSavedRow) void trigger();
  }, [hasSavedRow, trigger]);

  const address = watch("address");
  const stateCode = watch("state_code");

  async function onSubmit(values: FormValues) {
    setFormError(null);
    const email = values.alert_email.trim();
    let saved: SettingsOut;
    try {
      saved = await saveSettings({
        legal_name: values.legal_name.trim(),
        gstin: values.gstin.trim().toUpperCase(),
        address: values.address.trim(),
        state_code: values.state_code,
        invoice_prefix: values.invoice_prefix.trim().toUpperCase(),
        alert_email: email === "" ? null : email,
        low_stock_threshold: Number(values.low_stock_threshold),
        payment_timeout_minutes: Number(values.payment_timeout_minutes),
        expected_updated_at: settings.updated_at,
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.code === "changed_elsewhere") {
        setStale(true);
      } else if (!applyServerErrors(error, setError, FIELD_NAMES)) {
        setFormError(genericMessage(error));
      }
      return;
    }
    queryClient.setQueryData(settingsKey, saved);
    reset(valuesFrom(saved));
    toast.success(COPY.saved);
  }

  async function reload() {
    setReloading(true);
    try {
      await onReload();
    } finally {
      setReloading(false);
    }
  }

  return (
    <form className="page-content form-card" onSubmit={handleSubmit(onSubmit)} noValidate>
      {stale ? (
        <Callout tone="danger" role="alert">
          <p>{COPY.changedElsewhere}</p>
          <div className="state-actions" style={{ marginTop: "var(--space-sm)" }}>
            <Button
              variant="secondary"
              pending={reloading}
              pendingLabel="Reloading…"
              onClick={() => void reload()}
            >
              Reload settings
            </Button>
            <span>Your unsaved edits will be replaced.</span>
          </div>
        </Callout>
      ) : null}
      {formError ? (
        <Callout tone="danger" role="alert">
          {formError}
        </Callout>
      ) : null}
      <p className="text-small text-muted">* Required</p>

      <section className="card form-section" aria-labelledby="business-details-title">
        <h2 id="business-details-title" className="form-section-title">
          Business details
        </h2>
        <p className="text-small text-muted">These details are printed on your GST invoices.</p>
        <FormField label="Legal name" required error={errors.legal_name?.message}>
          {(control) => <input {...control} className="input" {...register("legal_name")} />}
        </FormField>
        <FormField label="GSTIN" required error={errors.gstin?.message}>
          {(control) => (
            <input
              {...control}
              className="input"
              autoCapitalize="characters"
              spellCheck={false}
              {...uppercased(register("gstin"))}
            />
          )}
        </FormField>
        <FormField label="Address" required error={errors.address?.message}>
          {(control) => (
            <>
              <textarea
                {...control}
                className="input"
                rows={3}
                maxLength={ADDRESS_MAX}
                {...register("address")}
              />
              {address.length >= ADDRESS_COUNTER_FROM ? (
                <span className="field-counter">
                  {address.length} / {ADDRESS_MAX}
                </span>
              ) : null}
            </>
          )}
        </FormField>
        <div className="form-grid">
          <FormField label="State" required error={errors.state_code?.message}>
            {(control) => (
              <select {...control} className="input" {...register("state_code")}>
                <option value="">Choose state</option>
                {GST_STATES.map((state) => (
                  <option key={state.code} value={state.code}>
                    {state.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <FormField label="State code" hint="Filled in automatically from the state.">
            {(control) => (
              <input
                {...control}
                className="input"
                value={stateCode}
                readOnly
                tabIndex={-1}
              />
            )}
          </FormField>
        </div>
        <div className="form-grid">
          <FormField
            label="Invoice prefix"
            required
            hint="Starts every invoice number, for example INV/26-27/0001."
            error={errors.invoice_prefix?.message}
          >
            {(control) => (
              <input
                {...control}
                className="input"
                maxLength={PREFIX_MAX}
                autoCapitalize="characters"
                spellCheck={false}
                {...uppercased(register("invoice_prefix"))}
              />
            )}
          </FormField>
          <FormField
            label="Alert e-mail"
            hint="New-order alerts will be sent here."
            error={errors.alert_email?.message}
          >
            {(control) => (
              <input
                {...control}
                className="input"
                type="email"
                autoComplete="off"
                {...register("alert_email")}
              />
            )}
          </FormField>
        </div>
      </section>

      <section className="card form-section" aria-labelledby="stock-alerts-title">
        <h2 id="stock-alerts-title" className="form-section-title">
          Stock alerts
        </h2>
        <FormField
          label="Low stock level"
          required
          hint="A product shows as Low stock when it has this many or fewer left."
          error={errors.low_stock_threshold?.message}
        >
          {(control) => (
            <input
              {...control}
              className="input"
              inputMode="numeric"
              autoComplete="off"
              {...register("low_stock_threshold")}
            />
          )}
        </FormField>
      </section>

      <section className="card form-section" aria-labelledby="online-payments-title">
        <h2 id="online-payments-title" className="form-section-title">
          Online payments
        </h2>
        <FormField
          label="Payment timeout (minutes)"
          required
          hint="An online order that is not paid within this time is cancelled and its stock goes back. Orders on credit are not affected."
          error={errors.payment_timeout_minutes?.message}
        >
          {(control) => (
            <input
              {...control}
              className="input"
              inputMode="numeric"
              autoComplete="off"
              {...register("payment_timeout_minutes")}
            />
          )}
        </FormField>
      </section>

      <div className="form-actions form-actions-sticky">
        <Button type="submit" disabled={stale} pending={isSubmitting} pendingLabel="Saving…">
          Save settings
        </Button>
        <Button
          variant="secondary"
          disabled={!isDirty || isSubmitting}
          onClick={() => {
            reset(valuesFrom(settings));
            setFormError(null);
          }}
        >
          Discard changes
        </Button>
      </div>
    </form>
  );
}

export function SettingsPage() {
  usePageTitle("Settings");
  // Keep the settings as they were when opened (and as this page saved them): a background refetch
  // would silently move the "changed by someone else" check forward.
  const query = useQuery({
    queryKey: settingsKey,
    queryFn: getSettings,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [reloads, setReloads] = useState(0);

  return (
    <div className="page-content">
      <PageHeader title="Settings" />
      {query.isPending ? (
        <div className="card form-card" aria-busy="true" style={{ display: "grid", gap: "var(--space-md)" }}>
          <Skeleton width="40%" />
          <Skeleton />
          <Skeleton />
          <Skeleton width="70%" />
        </div>
      ) : query.isError || !query.data ? (
        <ErrorState things="settings" onRetry={() => void query.refetch()} />
      ) : (
        <SettingsForm
          key={reloads}
          settings={query.data}
          onReload={async () => {
            await query.refetch();
            setReloads((count) => count + 1);
          }}
        />
      )}
    </div>
  );
}
