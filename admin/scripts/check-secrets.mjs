// Fails when the built admin panel (dist/) contains text that belongs to a server secret.
// Run: npm run build && npm run check:secrets   (prints "no secrets found" on success)
// Only file names and the matched pattern are printed, never the surrounding text.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

// "sb_secret_" only counts when a key follows it: supabase-js itself contains the bare prefix
// (`startsWith("sb_secret_")`, used to refuse such a key in a browser), and that is not a secret.
const PATTERNS = [
  { name: "service_role", regex: /service_role/ },
  { name: "sb_secret_<key>", regex: /sb_secret_[A-Za-z0-9_-]{8,}/ },
  { name: "SUPABASE_SERVICE", regex: /SUPABASE_SERVICE/ },
  { name: "SERVICE_ROLE_KEY", regex: /SERVICE_ROLE_KEY/ },
];

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

if (!existsSync(dist)) {
  console.error("dist/ is missing: run `npm run build` first");
  process.exit(1);
}

let found = 0;
for (const file of files(dist)) {
  const text = readFileSync(file, "latin1");
  for (const { name, regex } of PATTERNS) {
    if (regex.test(text)) {
      console.error(`${relative(root, file)}: contains ${name}`);
      found += 1;
    }
  }
}

if (found > 0) process.exit(1);
console.log("no secrets found");
