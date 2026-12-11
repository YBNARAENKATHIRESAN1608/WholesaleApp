// Session state of the member app (ported from the admin panel's AuthProvider).
//
// `endSession` is the ONLY way out of the signed-in state (AR-09 / IN-03 for the app, T-03-63):
// explicit log out, the SIGNED_OUT auth event, a 401 that survived one refresh, 403 account_inactive
// and a non-member role all end here. It runs the registered hooks first (for example push token
// removal), signs out locally, empties the query cache and both expo-image caches, and only then
// shows Login. Query data lives in memory only, so nothing survives a session end.
import { useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { ApiError, apiJson, onSessionEnded, type SessionEndReason } from "../lib/api";
import { supabase, toEmail } from "../lib/supabase";
import { registerForPush, unregisterPush } from "../notifications/register";

export type AuthStatus = "checking" | "signed-out" | "needs-password-change" | "member";

export interface MeOut {
  id: string;
  username: string;
  role: string;
  business_name: string | null;
  contact_name: string | null;
  phone: string | null;
  gstin: string | null;
  address: string | null;
  state: string | null;
  state_code: string | null;
  credit_allowed: boolean;
}

export const MESSAGES = {
  wrongCredentials: "That username or password is not right. Check both and try again.",
  notActive:
    "This account is not active yet. If you applied for an account, check your request status. Otherwise call the shop.",
  network: "Cannot reach the server. Check your internet connection and try again.",
  server: "Something went wrong on our side. Nothing was changed. Try again in a moment.",
  sessionEnded: "Your session ended. Please log in again.",
  deactivated: "This account has been deactivated. Please call the shop.",
  notMember: "This account cannot use this app. Please call the shop.",
} as const;

/** A failed password sign-in. The message is final wording for a Callout. */
export class SignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignInError";
  }
}

interface AuthState {
  status: AuthStatus;
  me: MeOut | null;
  notice: string | null;
}

export interface AuthContextValue extends AuthState {
  /** Rejects with a SignInError when the username or password is refused or the server is unreachable. */
  signIn: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  endSession: (notice?: string) => Promise<void>;
  /** Ask the server again who this is. Resolves true when the session is now a working member. */
  recheck: () => Promise<boolean>;
}

type SessionEndHook = () => void | Promise<void>;
const endHooks = new Set<SessionEndHook>();

/** Code that must run before the local sign-out (later plans: push token removal). Returns an unsubscribe. */
export function registerSessionEndHook(hook: SessionEndHook): () => void {
  endHooks.add(hook);
  return () => {
    endHooks.delete(hook);
  };
}

// Every session end removes this phone's push token before the local sign-out (D-12, T-03-87).
// Registered once at module setup; a failure is swallowed by endSession, so it never blocks logging out.
registerSessionEndHook(unregisterPush);

/** What the server said about the stored session. */
type Outcome =
  | { kind: "member"; me: MeOut }
  | { kind: "needs-password-change" }
  /** Refused for good: the session is ended and cleaned up. */
  | { kind: "refused"; notice: string }
  /** The server could not be asked (offline, 5xx): show Login with a notice, keep the stored session. */
  | { kind: "unreachable"; notice: string };

async function checkSession(): Promise<Outcome> {
  try {
    const me = await apiJson<MeOut>("/me");
    if (me.role !== "member") return { kind: "refused", notice: MESSAGES.notMember };
    return { kind: "member", me };
  } catch (error) {
    if (!(error instanceof ApiError)) return { kind: "unreachable", notice: MESSAGES.server };
    if (error.status === 403 && error.code === "password_change_required") {
      return { kind: "needs-password-change" };
    }
    if (error.status === 403 && error.code === "account_inactive") {
      return { kind: "refused", notice: MESSAGES.deactivated };
    }
    if (error.status === 403) return { kind: "refused", notice: MESSAGES.notMember };
    if (error.status === 401) return { kind: "refused", notice: MESSAGES.sessionEnded };
    if (error.code === "network_error") return { kind: "unreachable", notice: MESSAGES.network };
    return { kind: "unreachable", notice: MESSAGES.server };
  }
}

/** The wording for a refused Supabase password sign-in. */
function signInMessage(error: { status?: number; name?: string; code?: string }): string {
  if (error.code === "user_banned") return MESSAGES.notActive;
  const retryable = error.name === "AuthRetryableFetchError";
  if (retryable && (error.status === 0 || error.status === undefined)) return MESSAGES.network;
  if (retryable || (typeof error.status === "number" && error.status >= 500)) return MESSAGES.server;
  return MESSAGES.wrongCredentials;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const REASON_NOTICE: Record<Exclude<SessionEndReason, "password_change_required">, string> = {
  session_ended: MESSAGES.sessionEnded,
  account_inactive: MESSAGES.deactivated,
  member_required: MESSAGES.notMember,
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: "checking", me: null, notice: null });
  const statusRef = useRef<AuthStatus>("checking");
  const ending = useRef<Promise<void> | null>(null);

  const update = useCallback((next: AuthState) => {
    statusRef.current = next.status;
    setState(next);
  }, []);

  const endSession = useCallback(
    (notice?: string): Promise<void> => {
      // Idempotent: a second path (for example the SIGNED_OUT event fired by our own sign-out)
      // joins the run that is already in progress.
      if (ending.current) return ending.current;
      const run = (async () => {
        for (const hook of endHooks) {
          try {
            await hook();
          } catch {
            // A failing hook must never keep the member signed in.
          }
        }
        try {
          await supabase.auth.signOut({ scope: "local" });
        } catch {
          // Local sign-out only removes stored tokens; carry on with the cleanup.
        }
        queryClient.clear();
        try {
          await Image.clearMemoryCache();
        } catch {
          // Best effort: the photo cache is cleared again on the next session end.
        }
        try {
          await Image.clearDiskCache();
        } catch {
          // Best effort, as above.
        }
        update({ status: "signed-out", me: null, notice: notice ?? null });
      })().finally(() => {
        ending.current = null;
      });
      ending.current = run;
      return run;
    },
    [queryClient, update],
  );

  const applyOutcome = useCallback(
    async (outcome: Outcome) => {
      switch (outcome.kind) {
        case "member":
          update({ status: "member", me: outcome.me, notice: null });
          return;
        case "needs-password-change":
          update({ status: "needs-password-change", me: null, notice: null });
          return;
        case "unreachable":
          update({ status: "signed-out", me: null, notice: outcome.notice });
          return;
        case "refused":
          await endSession(outcome.notice);
          return;
      }
    },
    [endSession, update],
  );

  // Cold start: read the saved session, then ask the server who this is.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let hasSession = false;
      try {
        const { data } = await supabase.auth.getSession();
        hasSession = Boolean(data.session);
      } catch {
        hasSession = false;
      }
      if (cancelled) return;
      if (!hasSession) {
        update({ status: "signed-out", me: null, notice: null });
        return;
      }
      const outcome = await checkSession();
      if (!cancelled) await applyOutcome(outcome);
    })();
    return () => {
      cancelled = true;
    };
  }, [applyOutcome, update]);

  // Push registration (NTF-01): once each time the member is signed in. Fire and forget; it does
  // nothing in Expo Go and never throws.
  useEffect(() => {
    if (state.status === "member") void registerForPush();
  }, [state.status]);

  // Revocation or a failed token refresh inside supabase-js. Scheduled on the next tick because
  // supabase-js must not be called from inside its own event callback.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      setTimeout(() => {
        if (statusRef.current === "signed-out") return;
        void endSession(MESSAGES.sessionEnded);
      }, 0);
    });
    return () => data.subscription.unsubscribe();
  }, [endSession]);

  const passwordRecheck = useRef(false);
  // The API client saw a 401 that survived one refresh, or a 403 about the account.
  useEffect(
    () =>
      onSessionEnded((reason) => {
        if (statusRef.current === "signed-out") return; // already on Login; nothing to end
        if (reason === "password_change_required") {
          // An admin reset the password mid-session: ask the server again, which opens Change
          // password. Skipped when that screen is already the state (its own /me check says so).
          // Also skipped while a session check is running (start-up, sign-in or this one), so the
          // check's own 403 cannot start another.
          if (statusRef.current !== "member" || passwordRecheck.current) return;
          passwordRecheck.current = true;
          void checkSession()
            .then(applyOutcome)
            .finally(() => {
              passwordRecheck.current = false;
            });
          return;
        }
        void endSession(REASON_NOTICE[reason]);
      }),
    [endSession, applyOutcome],
  );

  const signIn = useCallback(
    async (username: string, password: string) => {
      setState((prev) => ({ ...prev, notice: null }));
      let signInError: { status?: number; name?: string; code?: string } | null;
      try {
        const { error } = await supabase.auth.signInWithPassword({
          email: toEmail(username),
          password,
        });
        signInError = error;
      } catch {
        throw new SignInError(MESSAGES.network);
      }
      if (signInError) throw new SignInError(signInMessage(signInError));
      await applyOutcome(await checkSession());
    },
    [applyOutcome],
  );

  const signOut = useCallback(() => endSession(), [endSession]);

  const recheck = useCallback(async () => {
    const outcome = await checkSession();
    await applyOutcome(outcome);
    return outcome.kind === "member";
  }, [applyOutcome]);

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, signIn, signOut, endSession, recheck }),
    [state, signIn, signOut, endSession, recheck],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}
