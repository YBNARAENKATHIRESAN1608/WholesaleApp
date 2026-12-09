import { createClient } from "@supabase/supabase-js";

function requireEnv(name: "VITE_SUPABASE_URL" | "VITE_SUPABASE_ANON_KEY"): string {
  const value = import.meta.env[name] as string | undefined;
  if (!value) {
    throw new Error(`Missing ${name}. Copy admin/.env.example to admin/.env.local and fill it in.`);
  }
  return value;
}

// Only the public URL and the anon/publishable key are ever read here. No service key, ever.
export const supabase = createClient(
  requireEnv("VITE_SUPABASE_URL"),
  requireEnv("VITE_SUPABASE_ANON_KEY"),
  {
    auth: {
      storage: window.sessionStorage, // tab-scoped; cleared when the tab closes
      storageKey: "wholesale-admin-auth",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false, // no OAuth or magic links in this app
    },
  },
);

/** Members and admins sign in with a synthetic email built from their username. */
export const toEmail = (username: string): string =>
  `${username.trim().toLowerCase()}@members.invalid`;
