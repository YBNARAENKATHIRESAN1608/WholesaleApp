// The one Supabase client of the member app. Only the public URL and the anon/publishable key are
// ever read here (T-03-67): no service key, ever. The values are referenced statically because
// Expo inlines `process.env.EXPO_PUBLIC_*` at bundle time and ignores dynamic lookups.
import { focusManager } from "@tanstack/react-query";
import { createClient } from "@supabase/supabase-js";
import { AppState } from "react-native";

import { chunkedSecureStorage } from "./secureStorage";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY. " +
      "Run backend/scripts/write_mobile_env.py to write mobile/.env.local, then reload the app.",
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: chunkedSecureStorage,
    storageKey: "wholesale-member-auth",
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false, // no OAuth or magic links in this app
  },
});

// Registered once, at module level: refresh tokens only while the app is in the foreground, and
// tell React Query when the app comes back so visible queries refetch.
AppState.addEventListener("change", (state) => {
  focusManager.setFocused(state === "active");
  if (state === "active") {
    void supabase.auth.startAutoRefresh();
  } else {
    void supabase.auth.stopAutoRefresh();
  }
});

/** Members sign in with a synthetic e-mail built from their username (D-01). */
export const toEmail = (username: string): string =>
  `${username.trim().toLowerCase()}@members.invalid`;
