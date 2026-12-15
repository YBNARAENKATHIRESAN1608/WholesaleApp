// Online payment in the member app (D-01, D-03, UI-22). The Razorpay checkout page is served by our
// own API and opened in the system's in-app browser (expo-web-browser works in Expo Go; no WebView
// and no Razorpay native module). The page returns to the app through a deep link. That link is
// untrusted: its `result` only chooses the first message, the order read from the server decides.
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";

import { apiBaseUrl } from "./api";

/** The three words the checkout page puts in `result` (UI-SPEC A, Surface C). */
export const PAYMENT_RESULTS = ["success", "dismissed", "failed"] as const;
export type PaymentResult = (typeof PAYMENT_RESULTS)[number];

export function isPaymentResult(value: unknown): value is PaymentResult {
  return typeof value === "string" && (PAYMENT_RESULTS as readonly string[]).includes(value);
}

/**
 * The address the checkout page sends the member back to: wholesale://payment-result in a build, and
 * exp://host/--/payment-result in Expo Go (the server accepts both, 04-04).
 */
export function returnUrl(): string {
  return Linking.createURL("payment-result");
}

/** `result` from a returned address, or null when it is missing or not one of the three words. */
export function parseResult(url: string): PaymentResult | null {
  const match = /[?&]result=([^&#]*)/.exec(url);
  if (!match) return null;
  let value = match[1];
  try {
    value = decodeURIComponent(value);
  } catch {
    return null;
  }
  return isPaymentResult(value) ? value : null;
}

export interface CheckoutOutcome {
  /** How the browser session ended: through the deep link, or closed by the member or the system. */
  type: "success" | "cancel" | "dismiss";
  /** The page's own verdict, only when the deep link came back. Never proof of payment. */
  result: PaymentResult | null;
}

/**
 * Opens the checkout page (API address + the one-time path, never a login token: D-01) and waits until
 * the browser session ends, whichever way it ended.
 */
export async function openCheckout(path: string): Promise<CheckoutOutcome> {
  const outcome = await WebBrowser.openAuthSessionAsync(`${apiBaseUrl()}${path}`, returnUrl());
  if (outcome.type === "success") {
    return { type: "success", result: parseResult(outcome.url) };
  }
  return { type: outcome.type === "cancel" ? "cancel" : "dismiss", result: null };
}
