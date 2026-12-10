// Field checks for the Request an account form. Each returns null when the value is fine, otherwise
// the sentence to show under the field. The server repeats every rule (backend
// app/routers/account_requests.py) and stays the authority; these only give the answer sooner.
import { GSTIN_PATTERN, gstinChecksumOk, stateName } from "./gstStates";

// ---- names ---------------------------------------------------------------------------------------

/** Digits and symbols that never appear in a shop or person's name. */
const NAME_FORBIDDEN = /[0-9@#$%^*_+=[\]{}<>\\|/~`"!?;:]/;
/** True when the text has a Latin letter or a character from an Indian script (Devanagari to Sinhala). */
function hasLetter(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || (code >= 0x900 && code <= 0xdff)) return true;
  }
  return false;
}

export const NAME_COPY = {
  businessEmpty: "Enter business name.",
  businessShort: "Enter the shop's full name: at least 3 characters, with letters.",
  contactEmpty: "Enter contact person.",
  contactShape: "Enter the person's name using letters only. No numbers or symbols.",
  contactShort: "Enter the person's full name: at least 2 letters.",
} as const;

export function businessNameProblem(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return NAME_COPY.businessEmpty;
  if (value.length < 3 || !hasLetter(value)) return NAME_COPY.businessShort;
  return null;
}

export function contactNameProblem(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return NAME_COPY.contactEmpty;
  if (NAME_FORBIDDEN.test(value) || !hasLetter(value)) return NAME_COPY.contactShape;
  if (value.replace(/[\s.'-]/g, "").length < 2) return NAME_COPY.contactShort;
  return null;
}

// ---- mobile number -------------------------------------------------------------------------------

export const PHONE_COPY = {
  empty: "Enter mobile number.",
  letters: "A mobile number has digits only.",
  length: (n: number) => `A mobile number has 10 digits. You typed ${n}.`,
  start: "A mobile number starts with 6, 7, 8 or 9.",
} as const;

/** "+91 98400 00001" gives "9840000001"; spaces and dashes are ignored. Same rules as the server. */
export function phoneDigits(raw: string): string {
  let digits = raw.trim().replace(/[ -]/g, "");
  if (digits.startsWith("+91")) digits = digits.slice(3);
  else if (digits.startsWith("91") && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith("0") && digits.length === 11) digits = digits.slice(1);
  return digits;
}

export function phoneProblem(raw: string): string | null {
  if (raw.trim() === "") return PHONE_COPY.empty;
  const digits = phoneDigits(raw);
  if (!/^[0-9]*$/.test(digits)) return PHONE_COPY.letters;
  if (digits.length !== 10) return PHONE_COPY.length(digits.length);
  if (!/^[6-9]/.test(digits)) return PHONE_COPY.start;
  return null;
}

// ---- e-mail (mirrors backend app/services/emailcheck.py) -------------------------------------------

const EMAIL_DOMAIN_PATTERN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;
const EMAIL_LOCAL_PATTERN = /^[A-Za-z0-9!#$%'*+/^_`{|}~.-]+$/;
const COMMON_EMAIL_PROVIDERS = [
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.in",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "rediffmail.com",
  "icloud.com",
] as const;
const EMAIL_NEAR_MISSES_OK = new Set([
  "ymail.com",
  "mail.com",
  "email.com",
  "yahoo.co.uk",
  "yahoo.co.jp",
  "yahoo.co.id",
  "yahoo.ca",
  "live.ca",
  "live.cn",
  "hotmail.ca",
]);
const EMAIL_TYPO_DISTANCE = 2;

export const EMAIL_COPY = {
  empty: "Enter e-mail.",
  shape: "Enter an e-mail address like name@example.com.",
  typo: (user: string, provider: string) => `Did you mean ${user}@${provider}?`,
} as const;

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current.push(Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    previous = current;
  }
  return previous[b.length];
}

function likelyProviderTypo(rawDomain: string): string | null {
  const domain = rawDomain.toLowerCase();
  if ((COMMON_EMAIL_PROVIDERS as readonly string[]).includes(domain) || EMAIL_NEAR_MISSES_OK.has(domain)) return null;
  for (const provider of COMMON_EMAIL_PROVIDERS) {
    if (domain.startsWith(provider) && /^[a-z]+$/.test(domain.slice(provider.length))) return provider;
  }
  let best: string | null = null;
  let bestDistance = EMAIL_TYPO_DISTANCE + 1;
  for (const provider of COMMON_EMAIL_PROVIDERS) {
    const distance = editDistance(domain, provider);
    if (distance < bestDistance) {
      best = provider;
      bestDistance = distance;
    }
  }
  return best;
}

export function emailProblem(raw: string): string | null {
  const email = raw.trim();
  if (email === "") return EMAIL_COPY.empty;
  if (email.length > 254 || email.split("@").length !== 2) return EMAIL_COPY.shape;
  const [local, domain] = email.split("@");
  if (local === "" || !EMAIL_LOCAL_PATTERN.test(local) || local.includes("..") || local.startsWith(".") || local.endsWith(".")) {
    return EMAIL_COPY.shape;
  }
  const provider = likelyProviderTypo(domain);
  if (provider !== null) return EMAIL_COPY.typo(local, provider);
  if (!EMAIL_DOMAIN_PATTERN.test(domain)) return EMAIL_COPY.shape;
  return null;
}

// ---- GSTIN ---------------------------------------------------------------------------------------

export const GSTIN_COPY = {
  length: (n: number) => `A GSTIN has exactly 15 letters and numbers. You typed ${n}.`,
  format: "This is not in the GSTIN format. Example: 33ABCDE1234F1Z7 (state code, PAN, then 3 more).",
  unknownState: (code: string) => `A GSTIN starts with a 2-digit state code. "${code}" is not a state code.`,
  wrongState: (gstinState: string, chosen: string) =>
    `This GSTIN is registered in ${gstinState}, but you chose ${chosen}. Choose the right state or check the GSTIN.`,
  checksum: "This GSTIN's last character does not match the rest. Check each character for a typo.",
} as const;

/** Problems with an optional GSTIN; blank is fine. `stateCode` is the chosen state, or "". */
export function gstinProblem(raw: string, stateCode: string): string | null {
  const gstin = raw.trim().toUpperCase().replace(/\s/g, "");
  if (gstin === "") return null;
  if (gstin.length !== 15) return GSTIN_COPY.length(gstin.length);
  if (!GSTIN_PATTERN.test(gstin)) return GSTIN_COPY.format;
  const prefix = gstin.slice(0, 2);
  const gstinState = stateName(prefix);
  if (gstinState === "") return GSTIN_COPY.unknownState(prefix);
  if (stateCode !== "" && prefix !== stateCode) return GSTIN_COPY.wrongState(gstinState, stateName(stateCode));
  if (!gstinChecksumOk(gstin)) return GSTIN_COPY.checksum;
  return null;
}

// ---- address -------------------------------------------------------------------------------------

export const ADDRESS_MIN = 15;
/** A 6-digit Indian PIN code, the same pattern the server uses. */
const PIN_CODE_PATTERN = /\b[1-9][0-9]{5}\b/;

export const ADDRESS_COPY = {
  empty: "Enter address.",
  short: "Enter the full address: shop number, street, area and city.",
  pin: "Add the 6-digit PIN code to the address, for example 600001.",
} as const;

export function addressProblem(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return ADDRESS_COPY.empty;
  if (value.length < ADDRESS_MIN || !hasLetter(value)) return ADDRESS_COPY.short;
  if (!PIN_CODE_PATTERN.test(value)) return ADDRESS_COPY.pin;
  return null;
}

// ---- username ------------------------------------------------------------------------------------

export const USERNAME_COPY = {
  hint: "The name you will type to log in, for example lakshmi.stores. Use small letters and numbers, at least 3. No spaces. You may also use . - or _",
  empty: "Enter username.",
  short: "A username needs at least 3 characters.",
  long: "A username can have at most 32 characters.",
  spaces: "A username cannot have spaces. Use a dot or _ instead, for example lakshmi.stores",
  characters: "Use only letters a to z, numbers 0 to 9, and . - or _ in a username.",
} as const;

export function usernameProblem(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (value === "") return USERNAME_COPY.empty;
  if (/\s/.test(value)) return USERNAME_COPY.spaces;
  if (!/^[a-z0-9_.-]*$/.test(value)) return USERNAME_COPY.characters;
  if (value.length < 3) return USERNAME_COPY.short;
  if (value.length > 32) return USERNAME_COPY.long;
  return null;
}
