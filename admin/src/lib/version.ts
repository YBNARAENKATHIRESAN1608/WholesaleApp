/**
 * Versions are the server's `updated_at` timestamps (T-02-43). Two of them name the same version
 * when they are the same instant, to the microsecond, whatever UTC offset the server wrote.
 */
export function sameVersion(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const fraction = (value: string) => (/\.(\d+)/.exec(value)?.[1] ?? "").padEnd(6, "0");
  const at = (value: string) => Date.parse(value);
  return !Number.isNaN(at(a)) && at(a) === at(b) && fraction(a) === fraction(b);
}
