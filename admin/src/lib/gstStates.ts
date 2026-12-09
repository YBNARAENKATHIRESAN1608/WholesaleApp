// GST state codes, transcribed from backend/app/services/gst_states.py (the single source for the
// server's validation). There is no code 25 or 28. Keep both files in step.

export interface GstState {
  code: string;
  name: string;
}

const PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["01", "Jammu and Kashmir"],
  ["02", "Himachal Pradesh"],
  ["03", "Punjab"],
  ["04", "Chandigarh"],
  ["05", "Uttarakhand"],
  ["06", "Haryana"],
  ["07", "Delhi"],
  ["08", "Rajasthan"],
  ["09", "Uttar Pradesh"],
  ["10", "Bihar"],
  ["11", "Sikkim"],
  ["12", "Arunachal Pradesh"],
  ["13", "Nagaland"],
  ["14", "Manipur"],
  ["15", "Mizoram"],
  ["16", "Tripura"],
  ["17", "Meghalaya"],
  ["18", "Assam"],
  ["19", "West Bengal"],
  ["20", "Jharkhand"],
  ["21", "Odisha"],
  ["22", "Chhattisgarh"],
  ["23", "Madhya Pradesh"],
  ["24", "Gujarat"],
  ["26", "Dadra and Nagar Haveli and Daman and Diu"],
  ["27", "Maharashtra"],
  ["29", "Karnataka"],
  ["30", "Goa"],
  ["31", "Lakshadweep"],
  ["32", "Kerala"],
  ["33", "Tamil Nadu"],
  ["34", "Puducherry"],
  ["35", "Andaman and Nicobar Islands"],
  ["36", "Telangana"],
  ["37", "Andhra Pradesh"],
  ["38", "Ladakh"],
  ["97", "Other Territory"],
  ["99", "Centre Jurisdiction"],
];

/** All 38 codes, sorted by name for the State select. */
export const GST_STATES: readonly GstState[] = PAIRS.map(([code, name]) => ({ code, name })).sort(
  (a, b) => a.name.localeCompare(b.name, "en"),
);

/** "33" gives "Tamil Nadu"; an unknown code gives "". */
export function stateName(code: string | null | undefined): string {
  return GST_STATES.find((state) => state.code === code)?.name ?? "";
}

/** The same 15-character shape the server checks (backend GSTIN_RE). */
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const GSTIN_MESSAGE =
  "That GSTIN doesn't look right. It has 15 letters and numbers, for example 33ABCDE1234F1Z5.";
