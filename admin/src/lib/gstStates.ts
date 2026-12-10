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
  "That GSTIN doesn't look right. It has 15 letters and numbers, for example 33ABCDE1234F1Z7.";

/** Same text as backend `accounts.GSTIN_CHECK_MESSAGE` (UI-SPEC B5). Used by the Members form. */
export const GSTIN_CHECK_MESSAGE =
  "That GSTIN does not look right. It has 15 letters and numbers, and the last character is a check letter. Check each character.";

// The GSTIN check digit (character 15) is a Luhn mod-36 code over characters 1-14.
// Mirrors gstin_check_char / gstin_checksum_ok in backend/app/services/gst_states.py.
const GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The check character for the first 14 characters, or null if any is outside 0-9A-Z. */
export function gstinCheckChar(first14: string): string | null {
  if (first14.length !== 14) return null;
  let total = 0;
  for (let index = 0; index < 14; index += 1) {
    const value = GSTIN_CHARSET.indexOf(first14[index]);
    if (value < 0) return null;
    const product = value * (index % 2 === 0 ? 1 : 2);
    total += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARSET[(36 - (total % 36)) % 36];
}

/** True when a 15-character GSTIN's last character is the right check digit. */
export function gstinChecksumOk(gstin: string): boolean {
  return gstin.length === 15 && gstinCheckChar(gstin.slice(0, 14)) === gstin[14];
}
