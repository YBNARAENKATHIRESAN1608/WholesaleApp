// Enforces the approved npm pins for the member app (Phase 3, D-01, D-16).
// Source of truth: .planning/phases/03-member-app-cart-checkout-orders/03-APPROVALS.md
// (sections c and d, and the "Addendum (plan 03-11)" with the resolved pins).
// SDK 58 upgrade (quick 261218-ins): .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md
// Run: npm run check:approved   (prints "approved: ok" on success)
// Scope: direct dependencies only. Transitive packages are covered by `npm audit`.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Every direct pin (runtime and dev). Nothing else may be installed directly.
const APPROVED = [
  // Runtime: Expo SDK 58 pins (expo@58.1.1 bundledNativeModules.json; all published 14+ days before 2026-12-18)
  "expo@58.1.1",
  "react@19.3.0",
  "react-native@0.88.1",
  "expo-router@58.0.34",
  "expo-linking@58.0.17",
  "expo-constants@58.0.16",
  "expo-status-bar@58.0.5",
  "expo-linear-gradient@58.0.4",
  "expo-secure-store@58.0.3",
  "expo-image@58.0.19",
  "expo-notifications@58.1.11",
  "expo-device@58.0.5",
  "expo-crypto@58.0.9",
  "expo-splash-screen@58.0.15",
  "expo-font@58.0.12",
  "@expo/metro-runtime@58.0.18",
  "react-native-screens@4.30.1",
  "react-native-safe-area-context@5.11.1",
  "@tanstack/react-query@5.108.4", // not part of the Expo SDK
  "@supabase/supabase-js@2.119.2", // not part of the Expo SDK
  "@expo/vector-icons@15.1.1", // icon font (Ionicons); expo@58.1.1 range ^15.0.2
  "react-native-reanimated@4.7.1", // required peer of expo-router's react-native-drawer-layout; SDK 58 pin
  "react-native-worklets@0.13.0", // required peer of reanimated and expo-modules-core; SDK 58 pin
  "react-native-gesture-handler@3.3.0", // required peer of react-native-drawer-layout; SDK 58 range ~3.3.0
  "expo-asset@58.0.21", // hard dependency of expo, pinned directly so it is hoisted where expo-font can resolve it (icon font loading)
  "react-dom@19.3.0", // peer of expo-router and @expo/metro-runtime; equals react (SDK 58 pin)
  "expo-web-browser@58.1.0", // in-app checkout browser for the Razorpay page, works in Expo Go
  "expo-file-system@58.0.16", // writes the downloaded invoice PDF to the app's cache
  "expo-sharing@58.0.24", // share/open sheet for the invoice PDF
  // Dev
  "jest-expo@58.0.16",
  "typescript@6.0.3",
  "oxlint@1.95.0",
  "jest@30.5.2", // jest-expo 58 is built on Jest 30 (babel-jest, @jest/globals and environments at ^30)
  "@types/jest@30.0.0", // types for Jest 30
  "@types/react@19.3.3", // jest-expo@58.0.16 devDependency range ~19.3.0
  "@testing-library/react-native@14.1.1", // component tests; v14 because expo-router@58.0.34 declares the optional peer >= 14.0.0 (v13 gives ERESOLVE)
  "@react-native/jest-preset@0.88.1", // required peer of jest-expo@58.0.16 (^0.88.1); 0.88.2 is under 14 days old
  "test-renderer@1.3.0", // required peer of @testing-library/react-native 14; equals jest-expo@58.0.16's own dependency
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
