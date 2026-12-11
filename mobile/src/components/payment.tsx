// Layout shared by every state of the Payment screen (UI-SPEC "PaymentResultView"): a centred 64dp icon
// circle, optional order summary, Heading, Body muted, optional Callout, then the buttons. The screen
// keeps its own "Payment" header without a back button.
import { Ionicons } from "@expo/vector-icons";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";

import { ApiError, errorMessage } from "../lib/api";
import { downloadAndShareInvoice } from "../lib/invoice";
import { colors, radius, space } from "../theme/tokens";
import { useToast } from "./Toast";
import { Button, Callout, type CalloutTone, Text } from "./ui";

type IconName = ComponentProps<typeof Ionicons>["name"];

export const INVOICE_COPY = {
  notReady: "The invoice is not ready yet. Please call the shop.",
  notFound: "We could not find that invoice.",
  failed: "We could not download the invoice. Check your internet connection and try again.",
} as const;

/**
 * The member's sentence for a failed invoice download (UI-SPEC A5). The server's own wording, which
 * for 409 tells the owner to open Settings, is never shown to a member (UI-43, T-04-125).
 */
export function invoiceErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "offline") return errorMessage(error);
    if (error.status === 409) return INVOICE_COPY.notReady;
    if (error.status === 404) return INVOICE_COPY.notFound;
    if (error.status === 401) return errorMessage(error);
  }
  return INVOICE_COPY.failed;
}

/**
 * "Download invoice" (UI-SPEC "InvoiceButton"): a secondary button with a download icon, "Preparing
 * invoice…" while it works. On success the system share/open sheet shows the PDF; on failure a toast
 * says why and the button is idle again. Render it only when the order has an invoice.
 */
export function InvoiceButton({ orderId, invoiceNo }: { orderId: string; invoiceNo: string }) {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  const download = async () => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await downloadAndShareInvoice(orderId, invoiceNo);
    } catch (error) {
      toast.show(invoiceErrorMessage(error), { tone: "error" });
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  return (
    <Button
      variant="secondary"
      icon="download-outline"
      label="Download invoice"
      pendingLabel="Preparing invoice…"
      pending={pending}
      onPress={() => void download()}
    />
  );
}

export interface PaymentOptionRowProps {
  title: string;
  hint: string;
  selected: boolean;
  onPress?: () => void;
  /** One fixed, selected row with no choice (a member without credit): no radio role, no press. */
  readOnly?: boolean;
}

/**
 * A payment option on Checkout (UI-SPEC "PaymentOptionRow"): 72+ high, radius 16, 1.5 border; selected
 * is an accent border on the peach tint. A radio with a checked state, or a plain row when read-only.
 * The selected state is carried by the filled dot icon as well as colour.
 */
export function PaymentOptionRow({ title, hint, selected, onPress, readOnly = false }: PaymentOptionRowProps) {
  const frame = {
    minHeight: 72,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: space.md,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: selected ? colors.accent : colors.fieldBorder,
    backgroundColor: selected ? colors.accentTint : colors.card,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
  };
  const content = (
    <>
      <Ionicons
        name={selected ? "radio-button-on" : "radio-button-off"}
        size={24}
        color={selected ? colors.accent : colors.fieldBorder}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <View style={{ flex: 1 }}>
        <Text role="bodyStrong">{title}</Text>
        <Text role="small" muted>
          {hint}
        </Text>
      </View>
    </>
  );
  if (readOnly) {
    return (
      <View testID="payment-option-readonly" accessible style={frame}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={frame}
    >
      {content}
    </Pressable>
  );
}

export type ResultTone = "accent" | "danger" | "warning";

const TONE: Record<ResultTone, { background: string; icon: string }> = {
  accent: { background: colors.peach, icon: colors.accentPressed },
  danger: { background: colors.destructiveTint, icon: colors.destructive },
  warning: { background: colors.warningBackground, icon: colors.warningText },
};

export interface ResultAction {
  label: string;
  /** The "-ing" form shown while pending, for example "Opening payment…". */
  pendingLabel?: string;
  pending?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

export interface PaymentResultViewProps {
  icon: IconName;
  tone?: ResultTone;
  /** Order number, total and chip, shown under the icon (Ready and Opening). */
  summary?: ReactNode;
  heading?: string;
  body?: string;
  /** A quiet line under the summary, for example "Still opening. This can take a moment." */
  note?: string;
  callout?: { tone: CalloutTone; text: string };
  primary?: ResultAction;
  secondary?: ResultAction;
  /** Waiting for the server: a spinner instead of the icon, no buttons, announced politely. */
  busy?: boolean;
}

export function PaymentResultView({
  icon,
  tone = "accent",
  summary,
  heading,
  body,
  note,
  callout,
  primary,
  secondary,
  busy = false,
}: PaymentResultViewProps) {
  const look = TONE[tone];
  return (
    <View
      testID={busy ? "payment-checking" : "payment-result"}
      accessibilityLiveRegion={busy ? "polite" : undefined}
      style={{ gap: space.lg }}
    >
      <View style={{ alignItems: "center", gap: space.sm }}>
        <View
          testID="payment-icon"
          style={{
            width: 64,
            height: 64,
            borderRadius: radius.pill,
            backgroundColor: look.background,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {busy ? (
            <ActivityIndicator
              color={look.icon}
              size="large"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          ) : (
            <Ionicons
              name={icon}
              size={32}
              color={look.icon}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          )}
        </View>
        {summary}
        {heading ? (
          <Text role="heading" accessibilityRole="header" style={{ textAlign: "center" }}>
            {heading}
          </Text>
        ) : null}
        {body ? (
          <Text role="body" muted style={{ textAlign: "center" }}>
            {body}
          </Text>
        ) : null}
        {note ? (
          <Text role="small" muted style={{ textAlign: "center" }}>
            {note}
          </Text>
        ) : null}
      </View>
      {callout ? <Callout tone={callout.tone}>{callout.text}</Callout> : null}
      {busy || (!primary && !secondary) ? null : (
        <View style={{ gap: space.sm }}>
          {primary ? (
            <Button
              label={primary.label}
              pendingLabel={primary.pendingLabel}
              pending={primary.pending}
              disabled={primary.disabled}
              onPress={primary.onPress}
            />
          ) : null}
          {secondary ? (
            <Button
              variant="secondary"
              label={secondary.label}
              disabled={secondary.disabled}
              onPress={secondary.onPress}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}
