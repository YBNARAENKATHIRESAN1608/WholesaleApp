// Display formats for the admin panel (UI-SPEC "Money, dates and numbers", D-16).
// Money is a string from the API. The browser never does arithmetic on it: Number() below is
// for display only, and typed input is normalised with string operations.

const MONEY = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const QTY = new Intl.NumberFormat("en-IN");

const DATE_TIME = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kolkata",
});

// Fixed names: the month text ICU produces for en-IN varies between versions ("Sep" or "Sept").
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "1234.5" becomes "₹1,234.50" and "123456.5" becomes "₹1,23,456.50". Not a number gives "". */
export function formatMoney(value: string): string {
  if (value.trim() === "") return "";
  const number = Number(value);
  return Number.isFinite(number) ? MONEY.format(number) : "";
}

/** 120000 becomes "1,20,000". */
export function formatQty(n: number): string {
  return QTY.format(n);
}

/** An ISO timestamp becomes "9 Dec 2026, 4:30 pm" in India time. An invalid date gives "—". */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const parts: Record<string, string> = {};
  for (const part of DATE_TIME.formatToParts(date)) parts[part.type] = part.value;
  const month = MONTHS[Number(parts.month) - 1];
  const period = (parts.dayPeriod ?? "").toLowerCase();
  return `${parts.day} ${month} ${parts.year}, ${parts.hour}:${parts.minute} ${period}`;
}

const MONEY_INPUT = /^\d{1,10}(\.\d{1,2})?$/;

/**
 * Typed money ("₹1,234.50", "1234.5") becomes a two-decimal string ("1234.50"), or null when it is
 * not a valid amount (more than two decimals, letters, a sign, more than 10 whole digits).
 */
export function parseMoneyInput(text: string): string | null {
  const cleaned = text.replace(/[\s₹,]/g, "");
  if (!MONEY_INPUT.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  const digits = whole.replace(/^0+(?=\d)/, "");
  return `${digits}.${fraction.padEnd(2, "0")}`;
}

/** "18.00" becomes "18%" and "5.50" becomes "5.5%". String work only, never a float (D-16). */
export function formatGst(value: string): string {
  const text = value.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return "";
  const trimmed = text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
  return `${trimmed}%`;
}

/**
 * Typed GST rate ("18", "5.5", "12.25%") becomes a two-decimal string ("18.00"), or null when it is
 * not a rate from 0 to 40 with at most two decimals. String work only, never a float (D-16).
 */
export function parseGstInput(text: string): string | null {
  const match = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(text.replace(/[\s%]/g, ""));
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, "");
  const fraction = (match[2] ?? "").padEnd(2, "0");
  if (whole.length === 2 && whole > "40") return null;
  if (whole === "40" && fraction !== "00") return null;
  return `${whole}.${fraction}`;
}
