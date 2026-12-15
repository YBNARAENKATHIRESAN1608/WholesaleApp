import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { invalidateMembers, putMemberChange, setMemberCredit, type MemberOut } from "./api";
import "./payment-options.css";

const CREDIT_FAILED = "We could not change credit. Nothing was changed. Try again in a moment.";

interface PaymentOptionsCardProps {
  member: MemberOut;
  /**
   * Called after the change with the account's version before and after it, so the edit form can
   * move its own version on only when nobody else changed the account (T-02-43).
   */
  onVersionChange?: (previous: string, next: string) => void;
}

/**
 * "Pay later on credit" for one Member account (PAY-04, D-07, UI-SPEC B7). The switch saves at
 * once and is not part of "Save changes". Turning it on asks first; turning it off does not.
 */
export function PaymentOptionsCard({ member, onVersionChange }: PaymentOptionsCardProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  // The value being saved. While it is set the switch shows it; a failure clears it, which rolls the
  // switch back to what the server last said (T-04-98).
  const [saving, setSaving] = useState<boolean | null>(null);

  const business = member.business_name ?? member.contact_name ?? member.username;
  const shown = saving ?? member.credit_allowed;

  async function onChange(next: boolean) {
    if (saving !== null) return;
    if (next) {
      const ok = await confirm({
        title: `Allow ${business} to pay later on credit?`,
        body: `${business} will be able to place orders without paying online. You will need to collect the money yourself and mark each order paid.`,
        confirmLabel: "Allow credit",
        cancelLabel: "Keep credit off",
        safeFirst: true,
      });
      if (!ok) return;
    }
    setSaving(next);
    try {
      const saved = await setMemberCredit(member.id, next);
      const result = { member: saved, previous_updated_at: member.updated_at };
      putMemberChange(queryClient, result);
      void invalidateMembers(queryClient);
      onVersionChange?.(result.previous_updated_at, saved.updated_at);
      toast.success(`Credit is ${saved.credit_allowed ? "on" : "off"} for ${business}.`);
    } catch {
      toast.error(CREDIT_FAILED);
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="card form-card form-section payment-options" aria-labelledby="payment-options-title">
      <h2 id="payment-options-title" className="form-section-title">
        Payment options
      </h2>
      <Switch
        label="Allow pay later on credit"
        checked={shown}
        disabled={saving !== null}
        busy={saving !== null}
        hint={`When this is on, ${business} can choose Pay later on credit at checkout. You collect the money yourself and mark the order paid. It is off by default.`}
        onChange={(next) => void onChange(next)}
      />
      <p className="text-small text-muted payment-options-note">
        Orders already placed on credit stay on credit.
      </p>
    </section>
  );
}
