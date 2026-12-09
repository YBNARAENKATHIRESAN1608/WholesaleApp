import { vi } from "vitest";

// Kept apart from utils.tsx on purpose: vi.mock("../lib/supabase") loads this file while the app
// modules that utils.tsx imports are still loading, so it must not import any of them.

/** The fake auth client behind mockSupabase(). Tests read and change it directly. */
export const fakeAuth = {
  session: null as { access_token: string } | null,
  getSession: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  refreshSession: vi.fn(),
  onAuthStateChange: vi.fn(),
};

/** Put the fake auth client back to its defaults. `signedIn` decides whether a stored session exists. */
export function resetSupabase(signedIn = true): void {
  fakeAuth.session = signedIn ? { access_token: "tok" } : null;
  fakeAuth.getSession.mockReset().mockImplementation(async () => ({
    data: { session: fakeAuth.session },
  }));
  fakeAuth.signInWithPassword.mockReset().mockImplementation(async () => {
    fakeAuth.session = { access_token: "tok" };
    return { data: { session: fakeAuth.session }, error: null };
  });
  fakeAuth.signOut.mockReset().mockImplementation(async () => {
    fakeAuth.session = null;
    return { error: null };
  });
  fakeAuth.refreshSession.mockReset().mockResolvedValue({ error: { message: "no refresh" } });
  fakeAuth.onAuthStateChange
    .mockReset()
    .mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
}

/** The replacement module for `vi.mock("../lib/supabase", ...)`. Keeps the real `toEmail`. */
export async function mockSupabase() {
  const actual = await vi.importActual<typeof import("../lib/supabase")>("../lib/supabase");
  return {
    ...actual,
    supabase: {
      auth: {
        getSession: fakeAuth.getSession,
        signInWithPassword: fakeAuth.signInWithPassword,
        signOut: fakeAuth.signOut,
        refreshSession: fakeAuth.refreshSession,
        onAuthStateChange: fakeAuth.onAuthStateChange,
      },
    },
  };
}
