// Fails when the exported app bundle (dist/) or app.json contains text that belongs to a server secret.
// Run: npm run bundle && npm run check:secrets   (prints "no secrets found" on success)
// Only file names and the matched pattern are printed, never the surrounding text.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const appJson = join(root, "app.json");

// "sb_secret_" only counts when a key follows it: supabase-js itself contains the bare prefix
// (`startsWith("sb_secret_")`, used to refuse such a key in a browser), and that is not a secret.
const PATTERNS = [
  { name: "service_role", regex: /service_role/ },
  { name: "sb_secret_<key>", regex: /sb_secret_[A-Za-z0-9_-]{8,}/ },
  { name: "SUPABASE_SERVICE", regex: /SUPABASE_SERVICE/ },
  { name: "SERVICE_ROLE_KEY", regex: /SERVICE_ROLE_KEY/ },
  { name: "SMTP_PASSWORD", regex: /SMTP_PASSWORD/ },
  { name: "EXPO_PUBLIC_*SERVICE", regex: /EXPO_PUBLIC_[A-Z_]*SERVICE/ },
];

// A JWT is three base64url parts; its payload is a JSON object, so it starts with "eyJ". A legacy
// Supabase service key is such a JWT, and its "role":"service_role" claim is base64url-encoded,
// so the plain-text patterns above can never see it: the payload has to be decoded.
const JWT = /[A-Za-z0-9_-]+\.(eyJ[A-Za-z0-9_-]+)\.[A-Za-z0-9_-]*/g;

/** The role claim of a base64url JWT payload, or null when it does not decode to an object. */
function jwtRole(payload) {
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return claims && typeof claims === "object" && typeof claims.role === "string" ? claims.role : null;
  } catch {
    return null;
  }
}

/** The names of every secret pattern found in `text`. Never returns the matched text itself. */
export function findSecrets(text) {
  const found = PATTERNS.filter(({ regex }) => regex.test(text)).map(({ name }) => name);
  for (const match of text.matchAll(JWT)) {
    if (jwtRole(match[1]) === "service_role") {
      found.push("service_role JWT");
      break;
    }
  }
  return found;
}

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

function main() {
  if (!existsSync(dist)) {
    console.error("dist/ is missing: run `npm run bundle` first");
    process.exit(1);
  }

  const targets = [...files(dist)];
  if (existsSync(appJson)) targets.push(appJson);

  let found = 0;
  for (const file of targets) {
    const text = readFileSync(file, "latin1");
    for (const name of findSecrets(text)) {
      console.error(`${relative(root, file)}: contains ${name}`);
      found += 1;
    }
  }

  if (found > 0) process.exit(1);
  console.log("no secrets found");
}

// Run only as a script (`node scripts/check-secrets.mjs`), not when a test imports findSecrets.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
