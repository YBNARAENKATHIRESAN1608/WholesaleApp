import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { z } from "zod";
import { ApiError, apiFetch } from "../lib/api";
import { Button } from "../components/Button";
import { Callout } from "../components/Callout";
import { FormField } from "../components/FormField";
import { Icon } from "../components/Icon";
import { LogoTile } from "../components/LogoTile";
import { PasswordInput } from "../components/PasswordInput";
import { useToast } from "../components/Toast";
import { MESSAGES, useAuth } from "./AuthProvider";

const MIN_LENGTH = 10;
const MAX_BYTES = 72; // the API limit is 72 bytes (bcrypt)

const COPY = {
  enterCurrent: "Enter your temporary password.",
  tooShort: "Use at least 10 characters.",
  tooLong: "That password is too long. Use 72 characters or fewer.",
  badLength: "Choose a password of 10 to 72 characters.",
  confirmRequired: "Enter your new password again.",
  mismatch: "The two passwords do not match.",
  same: "Choose a password different from your temporary one.",
  wrongCurrent: "The temporary password is not right. Check it and try again.",
  weak: "That password is too easy to guess. Add more letters, numbers or symbols.",
  tooFast: "You are doing that too fast. Wait a minute and try again.",
  authDown: "The sign-in service is not responding. Nothing was changed. Try again in a minute.",
  saveFailed: "We could not save your changes. Nothing was changed. Try again in a moment.",
  success: "Password changed. You are all set.",
  notConfirmed: "Your password was changed, but we could not confirm your sign-in. Please wait a moment and try again, or sign out and sign in with your new password.",
} as const;

const byteLength = (value: string) => new TextEncoder().encode(value).length;

const schema = z
  .object({
    current: z.string().min(1, COPY.enterCurrent),
    next: z
      .string()
      .min(MIN_LENGTH, COPY.tooShort)
      .refine((value) => byteLength(value) <= MAX_BYTES, COPY.tooLong),
    confirm: z.string().min(1, COPY.confirmRequired),
  })
  .superRefine((values, ctx) => {
    if (values.next && values.next === values.current) {
      ctx.addIssue({ code: "custom", path: ["next"], message: COPY.same });
    }
    if (values.confirm && values.confirm !== values.next) {
      ctx.addIssue({ code: "custom", path: ["confirm"], message: COPY.mismatch });
    }
  });

type FormValues = z.infer<typeof schema>;

const EMPTY: FormValues = { current: "", next: "", confirm: "" };

/** Map the documented POST /me/password failures to the UI-SPEC wording. */
function messageFor(error: unknown): string {
  if (!(error instanceof ApiError)) return COPY.saveFailed;
  if (error.status === 403 && error.code === "invalid_current_password") return COPY.wrongCurrent;
  if (error.status === 422 && error.code === "password_unchanged") return COPY.same;
  if (error.status === 422 && error.code === "weak_password") return COPY.weak;
  if (error.status === 422) return COPY.badLength;
  if (error.status === 429) return COPY.tooFast;
  if (error.status === 502) return COPY.authDown;
  if (error.status === 401) return MESSAGES.sessionEnded;
  if (error.code === "network_error") return MESSAGES.network;
  if (error.status >= 500) return MESSAGES.server;
  return COPY.saveFailed;
}

function ChecklistItem({ met, children }: { met: boolean; children: string }) {
  return (
    <li data-met={met}>
      <Icon name={met ? "check" : "circle"} />
      <span>
        {children}
        <span className="visually-hidden">{met ? " (done)" : " (not yet)"}</span>
      </span>
    </li>
  );
}

export function ChangePasswordPage() {
  const { recheck, signOut } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY,
    mode: "onBlur",
    reValidateMode: "onChange",
  });

  const current = watch("current");
  const next = watch("next");
  const tooLong = byteLength(next) > MAX_BYTES;

  async function onSubmit(values: FormValues) {
    setFormError(null);
    try {
      await apiFetch("/me/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: values.current, new_password: values.next }),
      });
    } catch (error) {
      setFormError(messageFor(error));
      reset(EMPTY); // never leave passwords in the form after a failure
      return;
    }
    // The password is saved. Go Home only when the server confirms this is an admin; otherwise
    // recheck has already moved the session (sign-in screen with a notice) or it stays on this page.
    if (await recheck()) {
      toast.success(COPY.success);
      navigate("/", { replace: true });
    } else {
      setFormError(COPY.notConfirmed);
      reset(EMPTY);
    }
  }

  async function onSignOut() {
    await signOut();
    navigate("/login", { replace: true });
  }

  return (
    <main className="login-page">
      <div className="card login-card">
        <LogoTile />
        <h1>Choose a new password</h1>
        <p>You are using a temporary password. Choose your own password to continue.</p>
        <form className="form-stack" onSubmit={handleSubmit(onSubmit)} noValidate>
          {formError ? (
            <Callout tone="danger" role="alert">
              {formError}
            </Callout>
          ) : null}
          <p className="text-small text-muted">* Required</p>
          <FormField label="Current (temporary) password" required error={errors.current?.message}>
            {(control) => (
              <PasswordInput
                {...control}
                autoComplete="current-password"
                {...register("current")}
              />
            )}
          </FormField>
          <FormField
            label="New password"
            required
            hint={tooLong && !errors.next ? COPY.tooLong : undefined}
            error={errors.next?.message}
          >
            {(control) => (
              <PasswordInput {...control} autoComplete="new-password" {...register("next")} />
            )}
          </FormField>
          <ul className="checklist" aria-label="Password rules">
            <ChecklistItem met={next.length >= MIN_LENGTH}>At least 10 characters</ChecklistItem>
            <ChecklistItem met={next.length > 0 && next !== current}>
              Different from your temporary password
            </ChecklistItem>
          </ul>
          <FormField label="Confirm new password" required error={errors.confirm?.message}>
            {(control) => (
              <PasswordInput {...control} autoComplete="new-password" {...register("confirm")} />
            )}
          </FormField>
          <Button
            type="submit"
            fullWidth
            pending={isSubmitting}
            pendingLabel="Saving…"
          >
            Save new password
          </Button>
        </form>
      </div>
      <div className="login-footer">
        <Button variant="text" onClick={onSignOut}>
          Sign out
        </Button>
      </div>
    </main>
  );
}
