import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { useConfirm } from "../../components/ConfirmDialog";
import { TempPasswordDialog } from "../../components/TempPasswordDialog";
import { useToast } from "../../components/Toast";
import { ApiError } from "../../lib/api";
import { genericMessage } from "../../lib/formErrors";
import {
  activateMember,
  deactivateMember,
  invalidateMembers,
  putMemberChange,
  putPasswordReset,
  resetPassword,
  type MemberChangedOut,
  type MemberOut,
} from "./api";

export const OWN_ACCOUNT = "You cannot change or deactivate your own account.";
export const LAST_ADMIN = "This is the last active admin. Make another admin first.";

const DEACTIVATED_CLEAN = "Account deactivated. Their access is already blocked.";
/** The server answers `login_block_pending` when the sign-in service did not confirm the block. */
const DEACTIVATED_PENDING =
  "Account deactivated. They can no longer use the app — our server already refuses every request from this account. The sign-in service did not confirm the block, so their login screen may still accept the password.";

type Busy = "reset" | "deactivate" | "activate" | null;

/** The one-time password of a reset. It lives in this component's state only (T-02-39). */
interface Reset {
  password: string;
}

function failureMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) {
    if (error.code === "cannot_modify_self") return OWN_ACCOUNT;
    if (error.code === "last_admin") return LAST_ADMIN;
  }
  return genericMessage(error);
}

interface AccountAccessCardProps {
  member: MemberOut;
  /** The signed-in admin's own account: it cannot be deactivated here (D-03). */
  isSelf: boolean;
  /**
   * Called after an access change with the account's version before and after it, so the edit
   * form can move its own version on only when nobody else changed the account (T-02-43).
   */
  onVersionChange?: (previous: string, next: string) => void;
}

export function AccountAccessCard({ member, isSelf, onVersionChange }: AccountAccessCardProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [reset, setReset] = useState<Reset | null>(null);

  const recipientName = member.business_name ?? member.contact_name ?? member.username;

  function accountChanged(result: MemberChangedOut) {
    putMemberChange(queryClient, result);
    void invalidateMembers(queryClient);
    onVersionChange?.(result.previous_updated_at, result.member.updated_at);
  }

  async function onReset() {
    setError(null);
    const ok = await confirm({
      title: `Reset password for ${member.username}?`,
      body: "A new temporary password will be created. Their current password stops working and they will be signed out.",
      confirmLabel: "Reset password",
      cancelLabel: "Keep current password",
    });
    if (!ok) return;
    setBusy("reset");
    try {
      // A plain call, not a mutation: the mutation cache would keep the password.
      const result = await resetPassword(member.id);
      setReset({ password: result.temporary_password });
      // The reset moved the account's version on: without this the next Save would get a false
      // "changed by someone else" (WR-05). Only the two versions are passed on, not the password.
      const versions = { previous_updated_at: result.previous_updated_at, updated_at: result.updated_at };
      putPasswordReset(queryClient, member.id, versions);
      onVersionChange?.(versions.previous_updated_at, versions.updated_at);
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  async function onDeactivate() {
    setError(null);
    const ok = await confirm({
      title: `Deactivate ${member.username}?`,
      body: "They will be signed out straight away and cannot sign in until you reactivate the account. Their old orders are kept.",
      confirmLabel: "Deactivate account",
      cancelLabel: "Keep account active",
      destructive: true,
    });
    if (!ok) return;
    setBusy("deactivate");
    try {
      const result = await deactivateMember(member.id);
      accountChanged(result);
      if (result.warning === "login_block_pending") toast.warning(DEACTIVATED_PENDING);
      else toast.success(DEACTIVATED_CLEAN);
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  async function onActivate() {
    setError(null);
    setBusy("activate");
    try {
      const result = await activateMember(member.id);
      accountChanged(result);
      toast.success(`Account reactivated. ${member.username} can sign in again.`);
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card form-card form-section" aria-labelledby="account-access-title">
      <h2 id="account-access-title" className="form-section-title">
        Account access
      </h2>
      {error ? (
        <Callout tone="danger" role="alert">
          {error}
        </Callout>
      ) : null}
      <div className="access-row">
        {member.is_active ? <Badge tone="success">Active</Badge> : <Badge tone="danger">Deactivated</Badge>}
        <p>
          {member.is_active
            ? "This account can sign in."
            : "This account is deactivated and cannot sign in."}
        </p>
      </div>

      <div className="access-row">
        <Button
          variant="secondary"
          pending={busy === "reset"}
          pendingLabel="Resetting…"
          disabled={busy !== null}
          onClick={() => void onReset()}
        >
          Reset password
        </Button>
        <p className="field-hint">
          Creates a new temporary password. The member must choose their own at next sign in.
        </p>
      </div>

      <div className="access-row">
        {member.is_active ? (
          <Button
            variant="destructive-outline"
            pending={busy === "deactivate"}
            pendingLabel="Deactivating…"
            disabled={isSelf || busy !== null}
            aria-describedby={isSelf ? "own-account-deactivate" : undefined}
            onClick={() => void onDeactivate()}
          >
            Deactivate account
          </Button>
        ) : (
          <Button
            variant="secondary"
            pending={busy === "activate"}
            pendingLabel="Reactivating…"
            disabled={busy !== null}
            onClick={() => void onActivate()}
          >
            Reactivate account
          </Button>
        )}
        <p className="field-hint">
          Blocks sign in straight away, even if they are already signed in. Old orders are kept.
        </p>
        {isSelf ? (
          <p id="own-account-deactivate" className="field-hint">
            {OWN_ACCOUNT}
          </p>
        ) : null}
      </div>

      <TempPasswordDialog
        open={reset !== null}
        title="Password reset"
        recipientName={recipientName}
        username={member.username}
        password={reset?.password ?? ""}
        onClose={() => setReset(null)}
      />
    </section>
  );
}
