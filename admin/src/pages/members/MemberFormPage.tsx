import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useParams } from "react-router";
import { z } from "zod";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { useConfirm } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { FormField } from "../../components/FormField";
import { Icon } from "../../components/Icon";
import { PageHeader } from "../../components/PageHeader";
import { Skeleton } from "../../components/Skeleton";
import { TempPasswordDialog } from "../../components/TempPasswordDialog";
import { useToast } from "../../components/Toast";
import { usePageTitle } from "../../hooks/usePageTitle";
import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";
import { ApiError } from "../../lib/api";
import { applyServerErrors, genericMessage, uppercased } from "../../lib/formErrors";
import {
  GSTIN_CHECK_MESSAGE,
  GSTIN_MESSAGE,
  GSTIN_PATTERN,
  GST_STATES,
  gstinChecksumOk,
} from "../../lib/gstStates";
import { normalisePhone } from "../../lib/phone";
import { sameVersion } from "../../lib/version";
import { AccountAccessCard, LAST_ADMIN, OWN_ACCOUNT } from "./AccountAccessCard";
import {
  createMember,
  getMember,
  invalidateMembers,
  memberKeys,
  updateMember,
  type MemberCreateBody,
  type MemberOut,
  type MemberRole,
} from "./api";
import { PaymentOptionsCard } from "./PaymentOptionsCard";

const USERNAME_PATTERN = /^[a-z0-9_.-]{3,32}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ADDRESS_MAX = 500;
const ADDRESS_COUNTER_FROM = 400;

const CHANGED_ELSEWHERE = "This member was changed by someone else. Reload to see their changes.";

const COPY = {
  username: "Use 3 to 32 letters, numbers, dots, dashes or underscores.",
  usernameTaken: "That username is already taken. Choose another.",
  phone: "Enter a 10-digit mobile number.",
  email: "Enter a valid email address.",
  emailMax: "Email can have up to 254 characters.",
  addressMax: "Address can have up to 500 characters.",
  businessMax: "Business name can have up to 200 characters.",
  contactMax: "Contact person can have up to 120 characters.",
} as const;

interface SchemaOptions {
  /** On the admin's own account the account type cannot change, so the radios are not read. */
  fixedRole?: MemberRole;
  /** Create only: the username is typed. On edit it is read-only. */
  checkUsername: boolean;
  /** Edit only: the GSTIN as saved. Left unchanged, its check letter is not checked again (IN-10). */
  storedGstin?: string | null;
}

function buildSchema({ fixedRole, checkUsername, storedGstin }: SchemaOptions) {
  return z
    .object({
      role: z.enum(["member", "admin"]).optional(),
      username: z.string().optional(),
      business_name: z.string().max(200, COPY.businessMax),
      contact_name: z.string().max(120, COPY.contactMax),
      phone: z.string(),
      email: z.string().max(254, COPY.emailMax),
      gstin: z.string(),
      address: z.string().max(ADDRESS_MAX, COPY.addressMax),
      state_code: z.string(),
    })
    .superRefine((values, ctx) => {
      const fail = (path: keyof typeof values, message: string) =>
        ctx.addIssue({ code: "custom", path: [path], message });
      const member = (fixedRole ?? values.role ?? "member") === "member";
      const username = (values.username ?? "").trim().toLowerCase();
      if (checkUsername && !USERNAME_PATTERN.test(username)) {
        fail("username", username === "" ? "Enter username." : COPY.username);
      }
      if (member && values.business_name.trim() === "") fail("business_name", "Enter business name.");
      if (values.contact_name.trim() === "") fail("contact_name", "Enter contact person.");
      if (values.phone.trim() === "") {
        if (member) fail("phone", "Enter phone.");
      } else if (normalisePhone(values.phone) === null) {
        fail("phone", COPY.phone);
      }
      const email = values.email.trim();
      if (email !== "" && !EMAIL_PATTERN.test(email)) {
        fail("email", COPY.email);
      }
      if (member && values.address.trim() === "") fail("address", "Enter address.");
      if (member && values.state_code === "") fail("state_code", "Choose state.");
      const gstin = values.gstin.trim().toUpperCase();
      if (gstin !== "") {
        if (!GSTIN_PATTERN.test(gstin)) fail("gstin", GSTIN_MESSAGE);
        else if (gstin !== (storedGstin ?? "") && !gstinChecksumOk(gstin)) fail("gstin", GSTIN_CHECK_MESSAGE);
      }
    });
}

type FormValues = z.infer<ReturnType<typeof buildSchema>>;
type FieldName = keyof FormValues;

const FIELD_NAMES: readonly FieldName[] = [
  "role",
  "username",
  "business_name",
  "contact_name",
  "phone",
  "email",
  "gstin",
  "address",
  "state_code",
];

const EMPTY: FormValues = {
  role: "member",
  username: "",
  business_name: "",
  contact_name: "",
  phone: "",
  email: "",
  gstin: "",
  address: "",
  state_code: "",
};

function valuesFrom(member: MemberOut): FormValues {
  return {
    role: member.role,
    username: member.username,
    business_name: member.business_name ?? "",
    contact_name: member.contact_name ?? "",
    phone: member.phone ?? "",
    email: member.email ?? "",
    gstin: member.gstin ?? "",
    address: member.address ?? "",
    state_code: member.state_code ?? "",
  };
}

const blankToNull = (value: string) => (value.trim() === "" ? null : value.trim());

function fieldsFrom(values: FormValues) {
  return {
    business_name: blankToNull(values.business_name),
    contact_name: blankToNull(values.contact_name),
    phone: values.phone.trim() === "" ? null : normalisePhone(values.phone),
    email: values.email.trim() === "" ? null : values.email.trim().toLowerCase(),
    gstin: values.gstin.trim() === "" ? null : values.gstin.trim().toUpperCase(),
    address: blankToNull(values.address),
    state_code: values.state_code === "" ? null : values.state_code,
  };
}

/** What the one-time dialog shows. It lives in this component's state only (T-02-39). */
interface Issued {
  title: string;
  recipientName: string;
  username: string;
  password: string;
  memberId: string;
}

/** A plain error message sent by the API for a rule that is not tied to one field. */
function detailMessage(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  const detail = (error.body as { detail?: unknown } | null)?.detail;
  return typeof detail === "string" ? detail : null;
}

interface MemberFormProps {
  /** Present when editing. */
  member?: MemberOut;
  /** Edit only: fetch the account again, replacing any edits. */
  onReload?: () => Promise<void>;
}

function MemberForm({ member: existing, onReload }: MemberFormProps) {
  const editing = existing !== undefined;
  usePageTitle(editing ? "Edit member" : "Add member");
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { username: me } = useAuth();
  const isSelf =
    editing && me !== null && existing.username.toLowerCase() === me.toLowerCase();

  const [formError, setFormError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  /**
   * The version this form edits (T-02-43): the one it loaded, moved on only by this page's own
   * saves and by its own access changes when nobody else changed the account in between. It is
   * never read from the live cache, which other refreshes can move.
   */
  const version = useRef(existing?.updated_at ?? "");
  const [reloading, setReloading] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);

  const fixedRole = isSelf ? existing.role : undefined;
  const schema = useMemo(
    () => buildSchema({ fixedRole, checkUsername: !editing, storedGstin: existing?.gstin }),
    [fixedRole, editing, existing?.gstin],
  );
  const {
    register,
    handleSubmit,
    reset,
    setError,
    watch,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: existing ? valuesFrom(existing) : EMPTY,
    mode: "onBlur",
    reValidateMode: "onChange",
  });
  useUnsavedChangesGuard(isDirty);

  const watchedRole = watch("role") ?? "member";
  const role = fixedRole ?? watchedRole;
  const address = watch("address");
  const isMember = role === "member";
  const optionalHint = isMember ? undefined : "Optional for admins";

  function showFailure(error: unknown) {
    if (error instanceof ApiError && error.status === 409) {
      if (error.code === "username_taken") {
        setError("username", { type: "server", message: COPY.usernameTaken }, { shouldFocus: true });
        return;
      }
      if (error.code === "changed_elsewhere") {
        setStale(true);
        return;
      }
      if (error.code === "last_admin") return setFormError(LAST_ADMIN);
      if (error.code === "cannot_modify_self") return setFormError(OWN_ACCOUNT);
    }
    if (applyServerErrors(error, setError, FIELD_NAMES)) return;
    setFormError(detailMessage(error) ?? genericMessage(error));
  }

  async function create(values: FormValues) {
    const body: MemberCreateBody = {
      username: (values.username ?? "").trim().toLowerCase(),
      role,
      ...fieldsFrom(values),
    };
    let created: Awaited<ReturnType<typeof createMember>>;
    try {
      created = await createMember(body);
    } catch (error) {
      showFailure(error);
      return;
    }
    // The form is saved: leaving it must not ask "Leave without saving?".
    reset(values);
    void invalidateMembers(queryClient);
    setIssued({
      title: "Account created",
      recipientName:
        created.member.business_name ?? created.member.contact_name ?? created.member.username,
      username: created.member.username,
      password: created.temporary_password,
      memberId: created.member.id,
    });
  }

  async function save(account: MemberOut, values: FormValues) {
    const roleChanged = !isSelf && role !== account.role;
    if (roleChanged) {
      const toAdmin = role === "admin";
      const ok = await confirm(
        toAdmin
          ? {
              title: `Make ${account.username} an admin?`,
              body: "Admins can change products, stock, members and settings. All admins have the same rights.",
              confirmLabel: "Make admin",
              cancelLabel: "Keep as member",
            }
          : {
              title: `Change ${account.username} to a member?`,
              body: "They will lose access to this admin panel and can only use the shop app.",
              confirmLabel: "Change to member",
              cancelLabel: "Keep as admin",
              destructive: true,
            },
      );
      if (!ok) return;
    }
    let saved: MemberOut;
    try {
      saved = await updateMember(account.id, {
        ...fieldsFrom(values),
        ...(roleChanged ? { role } : {}),
        expected_updated_at: version.current,
      });
    } catch (error) {
      showFailure(error);
      return;
    }
    version.current = saved.updated_at;
    reset(valuesFrom(saved));
    queryClient.setQueryData(memberKeys.one(saved.id), saved);
    void invalidateMembers(queryClient);
    toast.success("Changes saved.");
  }

  /** After an access change: move on only if the version before it is the one this form holds. */
  function accessChanged(previous: string, next: string) {
    if (sameVersion(previous, version.current)) version.current = next;
    else setStale(true); // someone else saved the account: the typed values are kept, save is blocked
  }

  async function onSubmit(values: FormValues) {
    setFormError(null);
    if (existing) await save(existing, values);
    else await create(values);
  }

  function closeDialog() {
    if (!issued) return;
    const { memberId, username } = issued;
    setIssued(null); // the password is dropped here
    toast.success(`Account created for ${username}.`);
    navigate(`/members/${memberId}`);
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

  const ownAccountHint = isSelf ? OWN_ACCOUNT : undefined;

  return (
    <div className="page-content">
      <PageHeader title={editing ? "Edit member" : "Add member"} />
      <form className="card form-card" onSubmit={handleSubmit(onSubmit)} noValidate>
        {stale ? (
          <div style={{ marginBottom: "var(--space-md)" }}>
            <Callout tone="danger" role="alert">
              <p>{CHANGED_ELSEWHERE}</p>
              <div className="state-actions" style={{ marginTop: "var(--space-sm)" }}>
                <Button variant="secondary" pending={reloading} pendingLabel="Reloading…" onClick={() => void reload()}>
                  Reload member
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

        <div className="form-section" style={{ marginTop: "var(--space-md)" }}>
          <fieldset className="radio-cards" aria-describedby={ownAccountHint ? "own-account-hint" : undefined}>
            <legend>Account type</legend>
            <label className="radio-card">
              <input
                type="radio"
                value="member"
                disabled={isSelf}
                {...register("role")}
              />
              <span>
                <span className="radio-card-title">Member</span>
                <span className="radio-card-help">A shop that orders from the app.</span>
              </span>
            </label>
            <label className="radio-card">
              <input
                type="radio"
                value="admin"
                disabled={isSelf}
                {...register("role")}
              />
              <span>
                <span className="radio-card-title">Admin</span>
                <span className="radio-card-help">
                  Staff who manage this panel. Admins can change products, stock, members and
                  settings. All admins have the same rights.
                </span>
              </span>
            </label>
          </fieldset>
          {ownAccountHint ? (
            <p id="own-account-hint" className="field-hint">
              {ownAccountHint}
            </p>
          ) : null}
        </div>

        <div className="form-section">
          <h2 className="form-section-title">Login</h2>
          {existing ? (
            <FormField
              label="Username"
              hint="The username is locked. It is what the member types to sign in, so it cannot be changed."
            >
              {(control) => (
                <div className="field-readonly">
                  <Icon name="lock" />
                  <input
                    {...control}
                    className="input"
                    style={{ border: 0, background: "transparent", padding: 0 }}
                    value={existing.username}
                    readOnly
                  />
                </div>
              )}
            </FormField>
          ) : (
            <FormField
              label="Username"
              required
              hint="The member types this to sign in. 3 to 32 letters, numbers, dots, dashes or underscores. It cannot be changed later."
              error={errors.username?.message}
            >
              {(control) => (
                <input
                  {...control}
                  className="input"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  {...register("username")}
                />
              )}
            </FormField>
          )}
        </div>

        <div className="form-section">
          <h2 className="form-section-title">Business</h2>
          <div className="form-grid">
            <FormField
              label="Business name"
              required={isMember}
              hint={optionalHint}
              error={errors.business_name?.message}
            >
              {(control) => <input {...control} className="input" {...register("business_name")} />}
            </FormField>
            <FormField label="Contact person" required error={errors.contact_name?.message}>
              {(control) => <input {...control} className="input" {...register("contact_name")} />}
            </FormField>
            <FormField
              label="Phone"
              required={isMember}
              hint={optionalHint}
              error={errors.phone?.message}
            >
              {(control) => (
                <input
                  {...control}
                  className="input"
                  type="tel"
                  autoComplete="off"
                  {...register("phone")}
                />
              )}
            </FormField>
            <FormField
              label="Email"
              hint="Optional. Order thank-you and GST invoice emails are sent here."
              error={errors.email?.message}
            >
              {(control) => (
                <input
                  {...control}
                  className="input"
                  type="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  {...register("email")}
                />
              )}
            </FormField>
            <FormField
              label="GSTIN"
              hint="Leave blank if the shop is not GST registered. Example: 33ABCDE1234F1Z7."
              error={errors.gstin?.message}
            >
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
            <div className="field-wide">
              <FormField
                label="Address"
                required={isMember}
                hint={optionalHint}
                error={errors.address?.message}
              >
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
            </div>
            <FormField
              label="State"
              required={isMember}
              hint={optionalHint}
              error={errors.state_code?.message}
            >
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
          </div>
        </div>

        <div className="form-actions">
          {editing ? (
            <Button type="submit" disabled={stale} pending={isSubmitting} pendingLabel="Saving…">
              Save changes
            </Button>
          ) : (
            <Button type="submit" pending={isSubmitting} pendingLabel="Creating…">
              Create account
            </Button>
          )}
          <Link to="/members" className="button button-secondary">
            Back to members
          </Link>
        </div>
      </form>

      {existing && existing.role === "member" ? (
        <PaymentOptionsCard member={existing} onVersionChange={accessChanged} />
      ) : null}

      {existing ? <AccountAccessCard member={existing} isSelf={isSelf} onVersionChange={accessChanged} /> : null}

      <TempPasswordDialog
        open={issued !== null}
        title={issued?.title ?? "Account created"}
        recipientName={issued?.recipientName ?? ""}
        username={issued?.username ?? ""}
        password={issued?.password ?? ""}
        onClose={closeDialog}
      />
    </div>
  );
}

function EditMember({ id }: { id: string }) {
  usePageTitle("Edit member");
  // The page keeps the account as it was when opened (and as this page changed it): a background
  // refetch would silently move the "changed by someone else" check forward.
  const query = useQuery({
    queryKey: memberKeys.one(id),
    queryFn: () => getMember(id),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [reloads, setReloads] = useState(0);

  if (query.isPending) {
    return (
      <div className="page-content" aria-busy="true">
        <PageHeader title="Edit member" />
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
          <div className="state-box" role="alert">
            <h2>That member no longer exists.</h2>
            <p className="text-muted">It may have been removed. Go back to the list.</p>
            <div className="state-actions">
              <Link to="/members" className="button button-secondary">
                Back to members
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="page-content">
        <ErrorState things="this member" onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return (
    <MemberForm
      key={`${query.data.id}:${reloads}`}
      member={query.data}
      onReload={async () => {
        await query.refetch();
        setReloads((count) => count + 1);
      }}
    />
  );
}

/** /members/new creates an account; /members/:memberId edits one. */
export function MemberFormPage() {
  const { memberId } = useParams();
  return memberId ? <EditMember id={memberId} /> : <MemberForm />;
}
