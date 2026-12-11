// Field checks for the Request an account form. Each returns null when the value is fine, otherwise
// the sentence to show under the field. The server repeats every rule (backend
// app/routers/account_requests.py) and stays the authority; these only give the answer sooner.
import { GSTIN_PATTERN, gstinChecksumOk, stateName } from "./gstStates";

// ---- names ---------------------------------------------------------------------------------------

/**
 * A letter: Latin (with accents) or a character of an Indian script (U+0900-U+0DFF, vowel signs
 * included) that is not one of its digits or the danda full stops. Same test as the server's
 * _is_letter.
 */
function isLetter(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) return true;
  if (code >= 0xc0 && code <= 0x24f) return code !== 0xd7 && code !== 0xf7;
  if (code >= 0x900 && code <= 0xdff) {
    const offset = code & 0x7f;
    return code !== 0x964 && code !== 0x965 && !(offset >= 0x66 && offset <= 0x6f);
  }
  return false;
}

/** Zero-width joiners, typed inside words by some Indian-language keyboards. */
const JOINERS = "‌‍";

/** Phone keyboards turn ' into a curly quote and -- into a long dash; read them as typed plainly. */
export function tidy(value: string): string {
  return value.replace(/[‘’ʼ]/g, "'").replace(/[–—]/g, "-");
}

function hasLetter(value: string): boolean {
  for (const char of value) if (isLetter(char)) return true;
  return false;
}

/** Every character is a letter, an allowed extra, or (when allowed) a digit 0-9. */
function only(value: string, extra: string, digits: boolean): boolean {
  for (const char of value) {
    if (isLetter(char) || extra.includes(char) || (digits && char >= "0" && char <= "9")) continue;
    return false;
  }
  return true;
}

export const NAME_COPY = {
  businessEmpty: "Enter business name.",
  businessShort: "Enter the business name: at least 2 characters, with letters.",
  businessLong: "A business name can have at most 150 characters.",
  businessCharacters: "Use letters, numbers, spaces and & . - ' / , ( ) only.",
  contactEmpty: "Enter contact person.",
  contactShape: "Use letters only. Spaces, dots ( . ), apostrophes and hyphens are fine.",
  contactShort: "Enter the full name: at least 3 characters.",
  contactLong: "A name can have at most 100 characters.",
} as const;

export function businessNameProblem(raw: string): string | null {
  const value = tidy(raw.trim());
  if (value === "") return NAME_COPY.businessEmpty;
  if (value.length < 2 || !hasLetter(value)) return NAME_COPY.businessShort;
  if (value.length > 150) return NAME_COPY.businessLong;
  if (!only(value, " &.-'/,()" + JOINERS, true)) return NAME_COPY.businessCharacters;
  return null;
}

export function contactNameProblem(raw: string): string | null {
  const value = tidy(raw.trim());
  if (value === "") return NAME_COPY.contactEmpty;
  if (!only(value, " .'-" + JOINERS, false) || !hasLetter(value)) return NAME_COPY.contactShape;
  if (value.length < 3) return NAME_COPY.contactShort;
  if (value.length > 100) return NAME_COPY.contactLong;
  return null;
}

// ---- mobile number -------------------------------------------------------------------------------

export const PHONE_COPY = {
  empty: "Enter mobile number.",
  letters: "A mobile number has digits only.",
  length: (n: number) => `A mobile number has exactly 10 digits. You typed ${n}.`,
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
  registeredEmpty: "Choose Yes or No.",
  required: "Enter your GSTIN, or choose No for GST registered.",
  length: (n: number) => `A GSTIN has exactly 15 letters and numbers. You typed ${n}.`,
  format: "This is not in the GSTIN format: 2-digit state code, 10-character PAN, then 3 more.",
  unknownState: (code: string) => `A GSTIN starts with a 2-digit state code. "${code}" is not a state code.`,
  wrongState: (gstinState: string, chosen: string) =>
    `This GSTIN is registered in ${gstinState}, but you chose ${chosen}. Choose the right state or check the GSTIN.`,
  checksum: "This GSTIN's last character does not match the rest. Check each character for a typo.",
} as const;

/** `registered` is "yes", "no" or "" (not chosen). A GSTIN is needed only for "yes". */
export function gstinProblem(raw: string, stateCode: string, registered: string): string | null {
  if (registered !== "yes") return null;
  const gstin = raw.trim().toUpperCase().replace(/\s/g, "");
  if (gstin === "") return GSTIN_COPY.required;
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

export const ADDRESS_COPY = {
  line1Empty: "Enter door number and street.",
  line1Short: "Enter the door number and street: at least 5 characters.",
  lineLong: (n: number) => `This line can have at most ${n} characters.`,
  areaEmpty: "Enter area or locality.",
  cityEmpty: "Enter city or town.",
  districtEmpty: "Enter district.",
  place: (what: string) => `Enter the ${what}: at least 2 characters, with letters.`,
  pinEmpty: "Enter PIN code.",
  pin: "A PIN code has exactly 6 digits and does not start with 0.",
} as const;

// The address built from the parts must fit the 500-character address on members and orders.
export function line1Problem(raw: string): string | null {
  const value = tidy(raw.trim());
  if (value === "") return ADDRESS_COPY.line1Empty;
  if (value.length < 5) return ADDRESS_COPY.line1Short;
  if (value.length > 120) return ADDRESS_COPY.lineLong(120);
  return null;
}

export function line2Problem(raw: string): string | null {
  return tidy(raw.trim()).length > 100 ? ADDRESS_COPY.lineLong(100) : null;
}

/** Area, city or district: 2 to 50 characters with a letter. */
export function placeProblem(raw: string, what: "area or locality" | "city or town" | "district"): string | null {
  const value = tidy(raw.trim());
  if (value === "") {
    return what === "district" ? ADDRESS_COPY.districtEmpty : what === "city or town" ? ADDRESS_COPY.cityEmpty : ADDRESS_COPY.areaEmpty;
  }
  if (value.length < 2 || !hasLetter(value)) return ADDRESS_COPY.place(what);
  if (value.length > 50) return ADDRESS_COPY.lineLong(50);
  return null;
}

export function pincodeProblem(raw: string): string | null {
  const value = raw.replace(/ /g, "");
  if (value === "") return ADDRESS_COPY.pinEmpty;
  return /^[1-9][0-9]{5}$/.test(value) ? null : ADDRESS_COPY.pin;
}

// ---- username ------------------------------------------------------------------------------------

/** Names that would look like the shop itself or its staff (backend RESERVED_USERNAMES). */
const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "owner", "staff", "support", "help", "helpdesk", "shop", "seller",
  "wholesale", "wholesaler", "manager", "root", "system", "test", "null", "account", "accounts",
  "billing", "info", "contact", "service", "official",
]);
/** Words that may not appear anywhere in a username (backend RESERVED_USERNAME_PARTS). */
const RESERVED_USERNAME_PARTS = ["admin", "support", "official", "helpdesk"];

export const USERNAME_COPY = {
  hint: "4 to 30 characters. Start with a letter, then letters, numbers, dot ( . ) or underscore ( _ ). No spaces. Capital letters are fine: you can log in with small or capital letters.",
  empty: "Enter username.",
  length: (n: number) => `A username has 4 to 30 characters. You typed ${n}.`,
  start: "A username must start with a letter.",
  spaces: "A username cannot have spaces.",
  characters: "Use only letters, numbers, dot ( . ) or underscore ( _ ).",
  ending: "A username cannot end with a dot or underscore, or have two of them together.",
  reserved: "That username is kept for the shop. Choose another.",
} as const;

export function usernameProblem(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (value === "") return USERNAME_COPY.empty;
  if (/\s/.test(value)) return USERNAME_COPY.spaces;
  if (!/^[a-z0-9._]*$/.test(value)) return USERNAME_COPY.characters;
  if (!/^[a-z]/.test(value)) return USERNAME_COPY.start;
  if (value.length < 4 || value.length > 30) return USERNAME_COPY.length(value.length);
  if (/[._]$/.test(value) || /[._]{2}/.test(value)) return USERNAME_COPY.ending;
  if (RESERVED_USERNAMES.has(value) || RESERVED_USERNAME_PARTS.some((part) => value.includes(part))) {
    return USERNAME_COPY.reserved;
  }
  return null;
}
