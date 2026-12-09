// Enforces the owner's 2026-12-09 npm approval.
// Source of truth: .planning/phases/02-catalogue-stock-admin-panel/02-APPROVALS.md
// Run: npm run check:approved   (prints "approved: ok" on success)
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// The 21 approved pins (runtime 8, dev 13). Nothing else may be installed directly.
const APPROVED = [
  "react@19.3.1",
  "react-dom@19.3.1",
  "react-router@8.5.3",
  "@tanstack/react-query@5.108.4",
  "@supabase/supabase-js@2.119.2",
  "react-hook-form@7.92.0",
  "zod@4.6.7",
  "@hookform/resolvers@7.0.9",
  "vite@8.3.8",
  "@vitejs/plugin-react@6.3.0",
  "typescript@7.0.2",
  "oxlint@1.95.0",
  "@types/react@19.3.1",
  "@types/react-dom@19.3.0",
  "@types/node@24.19.2",
  "vitest@5.1.1",
  "jsdom@29.1.1",
  "@testing-library/react@16.3.3",
  "@testing-library/dom@10.4.2",
  "@testing-library/user-event@14.6.13",
  "@testing-library/jest-dom@8.0.0",
];

// The only packages allowed to declare an install script, each with a reason.
const ALLOWED_INSTALL_SCRIPTS = [
  {
    match: (name) => name === "esbuild",
    why: "its install script only checks its platform binary, which npm already installs as an optional @esbuild/<platform> dependency; scripts are disabled by --ignore-scripts",
  },
  {
    match: (name) => name.startsWith("@rolldown/binding-"),
    why: "prebuilt native binary for the bundler delivered as an optional platform package; no script needs to run",
  },
  {
    // Owner approved this exception on 2026-12-09 (reply "a"); see the addendum in 02-APPROVALS.md.
    // fsevents is a transitive, optional, macOS-only dependency of the approved vite@8.3.8
    // (lockfile: optional, os darwin). It is not installed on Windows and installs run with
    // --ignore-scripts, so its install script never runs.
    match: (name) => name === "fsevents",
    why: "optional macOS-only file watcher pulled in by vite; never installed on Windows and its script is disabled by --ignore-scripts",
  },
];

const failures = [];
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const declared = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };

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
