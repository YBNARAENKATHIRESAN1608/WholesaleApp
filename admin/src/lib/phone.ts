/** The same clean-up the server does: spaces and dashes out, then "+91", "91" or "0" off the front. */
export function normalisePhone(value: string): string | null {
  let digits = value.trim().replace(/[ -]/g, "");
  if (digits.startsWith("+91")) digits = digits.slice(3);
  else if (digits.startsWith("91") && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith("0") && digits.length === 11) digits = digits.slice(1);
  return /^[0-9]{10}$/.test(digits) ? digits : null;
}
