// Quantity rule and the display-only line total (D-20, APP-03, SEC-04).
// A valid quantity is moq + k x step. The line total is integer paise, rounded half up, and only
// for showing next to the stepper: the server's figures replace it after every cart response.
// Money strings are read with string operations and whole numbers, never a floating-point parse.

/** The largest quantity the server accepts (backend MAX_QTY). */
export const MAX_QTY = 1_000_000;

export function validQuantity(q: number, moq: number, step: number): boolean {
  return Number.isInteger(q) && step > 0 && q >= moq && (q - moq) % step === 0;
}

/** One step up, but never past MAX_QTY (then the quantity stays as it is). */
export function stepUp(q: number, moq: number, step: number): number {
  const next = Math.max(moq, q + step);
  return next > MAX_QTY ? q : next;
}

/** One step down, or null when that would go below the minimum (the caller shows the message). */
export function stepDown(q: number, moq: number, step: number): number | null {
  const next = q - step;
  return next < moq ? null : next;
}

/** "100.00" becomes 10000. A third decimal digit rounds half up. Not money gives 0. */
export function toPaise(price: string): number {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(price.trim());
  if (!match) return 0;
  const fraction = match[2] ?? "";
  let paise = BigInt(match[1] + fraction.slice(0, 2).padEnd(2, "0"));
  if (fraction.length > 2 && fraction[2] >= "5") paise += 1n;
  return Number(paise);
}

/** 240000 becomes "2400.00". */
export function paiseToString(paise: number): string {
  const digits = Math.max(0, Math.trunc(paise)).toString().padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** GST rate such as "5.00" or "2.5" in hundredths of a percent (500, 250). */
function rateInHundredths(rate: string): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(rate.trim());
  if (!match) return 0n;
  return BigInt(match[1] + (match[2] ?? "").slice(0, 2).padEnd(2, "0"));
}

export interface LineTotal {
  sub: number;
  gst: number;
  total: number;
}

/** Subtotal, GST (half up to a whole paisa) and total, all in paise. */
export function lineTotalPaise(pricePaise: number, qty: number, gstRate: string): LineTotal {
  const sub = BigInt(pricePaise) * BigInt(qty);
  // gst = sub x rate% = sub x hundredths / 10000, rounded half up.
  const gst = (sub * rateInHundredths(gstRate) * 2n + 10000n) / 20000n;
  return { sub: Number(sub), gst: Number(gst), total: Number(sub + gst) };
}
