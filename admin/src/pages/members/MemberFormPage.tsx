import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { FormField } from "../../components/FormField";
import { PageHeader } from "../../components/PageHeader";
import { TempPasswordDialog } from "../../components/TempPasswordDialog";
import { useToast } from "../../components/Toast";
import { usePageTitle } from "../../hooks/usePageTitle";
import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";
import { ApiError } from "../../lib/api";
import { applyServerErrors, genericMessage, uppercased } from "../../lib/formErrors";
import { GSTIN_MESSAGE, GSTIN_PATTERN, GST_STATES } from "../../lib/gstStates";
import { normalisePhone } from "../../lib/phone";
import { createMember, invalidateMembers, type MemberCreateBody } from "./api";

const USERNAME_PATTERN = /^[a-z0-9_.-]{3,32}$/;
const ADDRESS_MAX = 500;
const ADDRESS_COUNTER_FROM = 400;

const COPY = {
  username: "Use 3 to 32 letters, numbers, dots, dashes or underscores.",
  usernameTaken: "That username is already taken. Choose another.",
  phone: "Enter a 10-digit mobile number.",
  addressMax: "Address can have up to 500 characters.",
  businessMax: "Business name can have up to 200 characters.",
  contactMax: "Contact person can have up to 120 characters.",
} as const;

const schema = z
  .object({
    role: z.enum(["member", "admin"]),
    username: z.string(),
    business_name: z.string().max(200, COPY.businessMax),
    contact_name: z.string().max(120, COPY.contactMax),
    phone: z.string(),
    gstin: z.string(),
    address: z.string().max(ADDRESS_MAX, COPY.addressMax),
    state_code: z.string(),
  })
  .superRefine((values, ctx) => {
    const fail = (path: keyof typeof values, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    const member = values.role === "member";
    if (!USERNAME_PATTERN.test(values.username.trim().toLowerCase())) {
      fail("username", values.username.trim() === "" ? "Enter username." : COPY.username);
    }
    if (member && values.business_name.trim() === "") fail("business_name", "Enter business name.");
    if (values.contact_name.trim() === "") fail("contact_name", "Enter contact person.");
    if (values.phone.trim() === "") {
      if (member) fail("phone", "Enter phone.");
    } else if (normalisePhone(values.phone) === null) {
      fail("phone", COPY.phone);
    }
    if (member && values.address.trim() === "") fail("address", "Enter address.");
    if (member && values.state_code === "") fail("state_code", "Choose state.");
    if (values.gstin.trim() !== "" && !GSTIN_PATTERN.test(values.gstin.trim().toUpperCase())) {
      fail("gstin", GSTIN_MESSAGE);
    }
  });

type FormValues = z.infer<typeof schema>;
type FieldName = keyof FormValues;

const FIELD_NAMES: readonly FieldName[] = [
  "role",
  "username",
  "business_name",
  "contact_name",
  "phone",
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
  gstin: "",
  address: "",
  state_code: "",
};

const blankToNull = (value: string) => (value.trim() === "" ? null : value.trim());

function toBody(values: FormValues): MemberCreateBody {
  return {
    username: values.username.trim().toLowerCase(),
    role: values.role,
    business_name: blankToNull(values.business_name),
    contact_name: blankToNull(values.contact_name),
    phone: values.phone.trim() === "" ? null : normalisePhone(values.phone),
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

export function MemberFormPage() {
  usePageTitle("Add member");
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    watch,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY,
    mode: "onBlur",
    reValidateMode: "onChange",
  });
  useUnsavedChangesGuard(isDirty);

  const role = watch("role");
  const address = watch("address");
  const member = role === "member";
  const optionalHint = member ? undefined : "Optional for admins";

  async function onSubmit(values: FormValues) {
    setFormError(null);
    let created: Awaited<ReturnType<typeof createMember>>;
    try {
      created = await createMember(toBody(values));
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.code === "username_taken") {
        setError("username", { type: "server", message: COPY.usernameTaken }, { shouldFocus: true });
      } else if (!applyServerErrors(error, setError, FIELD_NAMES)) {
        setFormError(
          error instanceof ApiError && error.status === 422 && error.code === "validation_error" &&
            typeof (error.body as { detail?: unknown })?.detail === "string"
            ? error.message
            : genericMessage(error),
        );
      }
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

  function closeDialog() {
    if (!issued) return;
    const { memberId, username } = issued;
    setIssued(null); // the password is dropped here
    toast.success(`Account created for ${username}.`);
    navigate(`/members/${memberId}`);
  }

  return (
    <div className="page-content">
      <PageHeader title="Add member" />
      <form className="card form-card" onSubmit={handleSubmit(onSubmit)} noValidate>
        {formError ? (
          <div style={{ marginBottom: "var(--space-md)" }}>
            <Callout tone="danger" role="alert">
              {formError}
            </Callout>
          </div>
        ) : null}
        <p className="text-small text-muted">* Required</p>

        <div className="form-section" style={{ marginTop: "var(--space-md)" }}>
          <fieldset className="radio-cards">
            <legend>Account type</legend>
            <label className="radio-card">
              <input type="radio" value="member" {...register("role")} />
              <span>
                <span className="radio-card-title">Member</span>
                <span className="radio-card-help">A shop that orders from the app.</span>
              </span>
            </label>
            <label className="radio-card">
              <input type="radio" value="admin" {...register("role")} />
              <span>
                <span className="radio-card-title">Admin</span>
                <span className="radio-card-help">
                  Staff who manage this panel. Admins can change products, stock, members and
                  settings. All admins have the same rights.
                </span>
              </span>
            </label>
          </fieldset>
        </div>

        <div className="form-section">
          <h2 className="form-section-title">Login</h2>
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
        </div>

        <div className="form-section">
          <h2 className="form-section-title">Business</h2>
          <div className="form-grid">
            <FormField
              label="Business name"
              required={member}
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
              required={member}
              hint={optionalHint}
              error={errors.phone?.message}
            >
              {(control) => (
                <input {...control} className="input" type="tel" autoComplete="off" {...register("phone")} />
              )}
            </FormField>
            <FormField
              label="GSTIN"
              hint="Leave blank if the shop is not GST registered."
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
                required={member}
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
              required={member}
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
          <Button type="submit" pending={isSubmitting} pendingLabel="Creating…">
            Create account
          </Button>
          <Link to="/members" className="button button-secondary">
            Back to members
          </Link>
        </div>
      </form>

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
