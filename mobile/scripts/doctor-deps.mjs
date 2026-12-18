// Dependency check against the SDK 58 map shipped inside the pinned expo package.
// Why offline: Expo's online list publishes newer patch versions faster than the project's
// 14-day rule allows, so an online `expo install --check` would demand packages that are not
// allowed yet. The offline check uses the same source of truth as the approvals records
// (expo@58.1.1 bundledNativeModules.json). The online drift and the dates each newer version
// becomes eligible are recorded in
// .planning/quick/261218-ins-upgrade-mobile-app-from-expo-sdk-57-to-s/261218-ins-APPROVALS.md
// Run: npm run doctor:deps   (prints "Dependencies are up to date" on success)
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const cliPath = require.resolve("expo/bin/cli");
const mobileDir = join(dirname(fileURLToPath(import.meta.url)), "..");

const result = spawnSync(process.execPath, [cliPath, "install", "--check"], {
  cwd: mobileDir,
  stdio: "inherit",
  env: { ...process.env, EXPO_OFFLINE: "1" },
});

process.exit(result.status ?? 1);
