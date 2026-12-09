import { apiJson } from "../../lib/api";

/** GET /admin/settings (Plan 02-01). Before the first save the text fields are null and updated_at is null. */
export interface SettingsOut {
  legal_name: string | null;
  gstin: string | null;
  address: string | null;
  state: string | null;
  state_code: string | null;
  invoice_prefix: string;
  alert_email: string | null;
  low_stock_threshold: number;
  payment_timeout_minutes: number;
  updated_at: string | null;
}

export interface SettingsBody {
  legal_name: string;
  gstin: string;
  address: string;
  state_code: string;
  invoice_prefix: string;
  alert_email: string | null;
  low_stock_threshold: number;
  payment_timeout_minutes: number;
  /** The version this screen loaded; null on the first save. A different one gives 409 changed_elsewhere. */
  expected_updated_at: string | null;
}

/** Other screens read the low stock level from this query (Plan 02-12). */
export const settingsKey = ["settings"] as const;

export function getSettings(): Promise<SettingsOut> {
  return apiJson<SettingsOut>("/admin/settings");
}

export function saveSettings(body: SettingsBody): Promise<SettingsOut> {
  return apiJson<SettingsOut>("/admin/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
