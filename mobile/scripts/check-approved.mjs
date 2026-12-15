// Enforces the approved npm pins for the member app (Phase 3, D-01, D-16).
// Source of truth: .planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md
// (sections c and d, and the "Addendum (plan 03-11)" with the resolved pins).
// Run: npm run check:approved   (prints "approved: ok" on success)
// Scope: direct dependencies only. Transitive packages are covered by `npm audit`.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Every direct pin (runtime and dev). Nothing else may be installed directly.
const APPROVED = [
  // Section (c): runtime
  "expo@57.0.34",
  "react@19.2.3",
  "react-native@0.86.3",
  "expo-router@57.0.32",
  "expo-linking@57.0.14",
  "expo-constants@57.0.25",
  "expo-status-bar@57.0.1",
  "expo-linear-gradient@57.0.2",
  "expo-secure-store@57.0.4",
  "expo-image@57.0.5",
  "expo-notifications@57.0.26",
  "expo-device@57.0.2",
  "expo-crypto@57.0.4",
  "expo-splash-screen@57.0.12",
  "expo-font@57.0.4",
  "@expo/metro-runtime@57.0.19",
  "react-native-screens@4.26.2",
  "react-native-safe-area-context@5.7.0",
  "@tanstack/react-query@5.108.4",
  "@supabase/supabase-js@2.119.2",
  // Section (d) addendum: runtime
  "@expo/vector-icons@15.1.1", // icon font (Ionicons)
  "react-native-reanimated@4.5.1", // required peer of expo-router's react-native-drawer-layout; SDK 57 pin
  "react-native-worklets@0.10.1", // required peer of reanimated and expo-modules-core; SDK 57 pin
  "react-native-gesture-handler@2.32.0", // required peer of react-native-drawer-layout; SDK 57 range ~2.32.0
  "expo-asset@57.0.22", // hard dependency of expo, pinned directly so it is hoisted where expo-font can resolve it (icon font loading)
  "react-dom@19.2.3", // peer of expo-router and @expo/metro-runtime; equals react (SDK 57 pin)
  // Phase 4, 04-APPROVALS section (c): runtime, SDK 57 bundled pins (plan 04-17)
  "expo-web-browser@57.0.3", // in-app checkout browser for the Razorpay page (D-01), works in Expo Go
  "expo-file-system@57.0.7", // writes the downloaded invoice PDF to the app's cache
  "expo-sharing@57.0.27", // share/open sheet for the invoice PDF
  // Section (c): dev
  "jest-expo@57.0.6",
  "typescript@6.0.3",
  "oxlint@1.95.0",
  // Section (d) addendum: dev
  "jest@29.7.0", // jest-expo 57 is built on Jest 29
  "@types/jest@29.5.14", // types for Jest 29
  "@types/react@19.2.18", // jest-expo devDependency range ~19.2.0
  "@testing-library/react-native@13.3.3", // component tests (v14 needs the unapproved test-renderer)
  "@react-native/jest-preset@0.86.3", // required peer of jest-expo@57.0.6
  "react-test-renderer@19.2.3", // required peer of @testing-library/react-native; equals react
];

// The only packages allowed to declare an install script, each with a reason.
const ALLOWED_INSTALL_SCRIPTS = [
  {
    match: (name) => name === "@parcel/watcher",
    why: "Jest file watcher; the prebuilt platform package (@parcel/watcher-win32-x64) is used and the from-source install script never runs under --ignore-scripts",
  },
  {
    match: (name) => name === "fsevents",
    why: "optional macOS-only file watcher; never installed on Windows and its script is disabled by --ignore-scripts",
  },
];

const failures = [];
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const declared = { ...pkg.dependencies, ...pkg.devDependencies };

const exact = /^\d+\.\d+\.\d+$/;
for (const [name, version] of Object.entries(declared)) {
  if (!exact.test(version)) {
    failures.push(`not an exact version: ${name}@${version}`);
  }
}

const actual = Object.entries(declared).map(([n, v]) => `${n}@${v}`).sort();
const approved = [...APPROVED].sort();
for (const item of actual) {
  if (!approved.includes(item)) failures.push(`not approved: ${item}`);
}
for (const item of approved) {
  if (!actual.includes(item)) failures.push(`approved but missing: ${item}`);
}

const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
for (const [path, entry] of Object.entries(lock.packages ?? {})) {
  if (!entry.hasInstallScript) continue;
  const name = path.replace(/^.*node_modules\//, "");
  if (!ALLOWED_INSTALL_SCRIPTS.some((rule) => rule.match(name))) {
    failures.push(`install script without a named exception: ${name}`);
  }
}

if (failures.length > 0) {
  for (const line of failures) console.error(line);
  process.exit(1);
}
console.log("approved: ok");
