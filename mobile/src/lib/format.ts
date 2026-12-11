// Display formats for the member app (UI-SPEC "Money, dates and numbers", UI-06).
// Money arrives as a string from the server. Everything here is string work: no number formatter of
// the JavaScript engine is used, because its Indian-locale data differs between Android builds.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** India is fixed at +05:30 all year (no daylight saving). */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** "1234567" becomes "12,34,567": the last three digits, then groups of two. */
function lakhGroup(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${head},${digits.slice(-3)}`;
}

/** "1234.5" becomes "₹1,234.50" and "123456.5" becomes "₹1,23,456.50". Not a number gives "". */
export function formatMoney(value: string): string {
  const text = value.trim();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return "";
  const negative = match[1] === "-";
  let whole = match[2].replace(/^0+(?=\d)/, "");
  const fraction = match[3] ?? "";
  let cents = fraction.slice(0, 2).padEnd(2, "0");
  // Round half up on the third decimal digit (the server already sends two decimals).
  if (fraction.length > 2 && fraction[2] >= "5") {
    const bumped = (BigInt(whole + cents) + 1n).toString().padStart(3, "0");
    whole = bumped.slice(0, -2);
    cents = bumped.slice(-2);
  }
  const isZero = /^0+$/.test(whole + cents);
  return `${negative && !isZero ? "-" : ""}₹${lakhGroup(whole)}.${cents}`;
}

/** 120000 becomes "1,20,000". */
export function formatQty(n: number): string {
  if (!Number.isFinite(n)) return "";
  const digits = Math.trunc(Math.abs(n)).toString();
  return `${n < 0 ? "-" : ""}${lakhGroup(digits)}`;
}

interface IndiaParts {
  day: number;
  month: number;
  year: number;
  hour: number;
  minute: number;
}

function indiaParts(iso: string): IndiaParts | null {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return null;
  const shifted = new Date(time + IST_OFFSET_MS);
  return {
    day: shifted.getUTCDate(),
    month: shifted.getUTCMonth(),
    year: shifted.getUTCFullYear(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

/** An ISO timestamp becomes "9 Dec 2026" in India time. An invalid date gives "—". */
export function formatDate(iso: string): string {
  const p = indiaParts(iso);
  if (!p) return "—";
  return `${p.day} ${MONTHS[p.month]} ${p.year}`;
}

/** An ISO timestamp becomes "9 Dec 2026, 4:30 pm" in India time. An invalid date gives "—". */
export function formatDateTime(iso: string): string {
  const p = indiaParts(iso);
  if (!p) return "—";
  const period = p.hour >= 12 ? "pm" : "am";
  const hour12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${p.day} ${MONTHS[p.month]} ${p.year}, ${hour12}:${String(p.minute).padStart(2, "0")} ${period}`;
}

/**
 * The payment deadline as a clock time in India: "4:40 pm" when it falls on today's India date,
 * "10 Dec, 4:40 pm" on any other day. `now` is only for tests. An invalid date gives "—".
 */
export function formatDeadline(iso: string, now: Date = new Date()): string {
  const p = indiaParts(iso);
  if (!p) return "—";
  const today = indiaParts(now.toISOString());
  const period = p.hour >= 12 ? "pm" : "am";
  const hour12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const clock = `${hour12}:${String(p.minute).padStart(2, "0")} ${period}`;
  const sameDay = today !== null && today.day === p.day && today.month === p.month && today.year === p.year;
  return sameDay ? clock : `${p.day} ${MONTHS[p.month]}, ${clock}`;
}

/** plural(1, "item") is "1 item", plural(3, "item") is "3 items", plural(3, "sub-category", "sub-categories") is "3 sub-categories". */
export function plural(n: number, one: string, many: string = `${one}s`): string {
  return `${formatQty(n)} ${n === 1 ? one : many}`;
}

/** "5.00" becomes "5%" and "2.50" becomes "2.5%". String work only. Not a rate gives "". */
export function formatGst(rate: string): string {
  const text = rate.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return "";
  const trimmed = text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
  return `${trimmed}%`;
}
