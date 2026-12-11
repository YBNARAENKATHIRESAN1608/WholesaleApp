import { useQueryClient } from "@tanstack/react-query";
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
import { Navigate, useLocation } from "react-router";
import { ApiError, apiJson, onAccessRefused, onSessionExpired } from "../lib/api";
import { supabase, toEmail } from "../lib/supabase";
import { SessionExpiredDialog } from "./SessionExpiredDialog";

export type AuthStatus = "checking" | "signed-out" | "needs-password-change" | "admin";
export type SignInResult = "admin" | "needs-password-change" | "failed";

export const MESSAGES = {
  refused: "This account cannot use the admin panel. Ask the owner for an admin account.",
  wrongCredentials: "That username or password is not right. Check both and try again.",
  network: "Cannot reach the server. Check your internet connection and try again.",
  server: "Something went wrong on our side. Nothing was changed. Try again in a moment.",
  sessionEnded: "Your session ended. Please sign in again.",
} as const;

interface AuthState {
  status: AuthStatus;
  username: string | null;
  notice: string | null;
}

interface AuthContextValue extends AuthState {
  signIn: (username: string, password: string) => Promise<SignInResult>;
  signOut: () => Promise<void>;
  /** Ask the server again who this session is. True only when the answer is "an admin"; otherwise the session has already moved (sign-in screen or Change password). */
  recheck: () => Promise<boolean>;
  /** A form with unsaved edits is open. Returns the function that says it is closed or saved. */
  registerDirty: () => () => void;
  /**
   * Ask the admin to sign in again without leaving the page. Resolves once they signed in and
   * `retry` ran; rejects with what `retry` threw, or when they chose to log out instead.
   */
  requestReauth: (retry: () => Promise<void>) => Promise<void>;
}

interface PendingReauth {
  retry: () => Promise<void>;
  resolve: () => void;
  reject: (reason: unknown) => void;
}

/** The message for a failed sign-in, by what Supabase answered. */
function signInNotice(error: { status?: number; name?: string }): string {
  const status = error.status;
  const retryable = error.name === "AuthRetryableFetchError";
  if (retryable && (status === 0 || status === undefined)) return MESSAGES.network;
  if (retryable || (typeof status === "number" && status >= 500)) return MESSAGES.server;
  return MESSAGES.wrongCredentials;
}

const AuthContext = createContext<AuthContextValue | null>(null);

type CheckOutcome = { state: AuthState; result: SignInResult };

function failure(notice: string | null): CheckOutcome {
  return { state: { status: "signed-out", username: null, notice }, result: "failed" };
}

/** Ask the server whether the stored session belongs to an admin (the real gate is server side). */
async function checkAdminSession(): Promise<CheckOutcome> {
  try {
    const me = await apiJson<{ username: string }>("/admin/session");
    return {
      state: { status: "admin", username: me.username, notice: null },
      result: "admin",
    };
  } catch (error) {
    if (!(error instanceof ApiError)) return failure(MESSAGES.server);
    if (error.status === 403 && error.code === "password_change_required") {
      return {
        state: { status: "needs-password-change", username: null, notice: null },
        result: "needs-password-change",
      };
    }
    if (error.status === 403) {
      // admin_required, account_inactive or anything else the server refuses: not an admin.
      await supabase.auth.signOut({ scope: "local" });
      return failure(MESSAGES.refused);
    }
    if (error.status === 401) return failure(MESSAGES.sessionEnded);
    if (error.code === "network_error") return failure(MESSAGES.network);
    return failure(MESSAGES.server);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({
    status: "checking",
    username: null,
    notice: null,
  });

  /**
   * Every way a session ends goes through here: nothing the admin loaded may stay in memory for the
   * next person at this browser (AR-09 / IN-02). The cache is emptied before the state changes, so
   * the sign-in screen never shows next to old data.
   */
  const endSession = useCallback(
    (next: AuthState | ((prev: AuthState) => AuthState)) => {
      queryClient.clear();
      setState(next);
    },
    [queryClient],
  );

  // A request still loading when the session ended can be started again by a screen that has not
  // unmounted yet. Once the signed-out state is on screen nothing observes the cache, so empty it
  // once more (AR-09 / IN-02); without this a busy machine left empty entries of the old session.
  useEffect(() => {
    if (state.status === "signed-out") queryClient.clear();
  }, [state.status, queryClient]);

  /** Apply the answer of a session check: a signed-out answer ends the session, others just set state. */
  const applyOutcome = useCallback(
    (outcome: CheckOutcome) => {
      if (outcome.state.status === "signed-out") endSession(outcome.state);
      else setState(outcome.state);
    },
    [endSession],
  );

  // On start: with a stored session ask the server; without one go to the sign-in screen.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!data.session) {
        endSession({ status: "signed-out", username: null, notice: null });
        return;
      }
      const outcome = await checkAdminSession();
      if (!cancelled) applyOutcome(outcome);
    })();
    return () => {
      cancelled = true;
    };
  }, [endSession, applyOutcome]);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        // The notice already on screen (for example "session ended") stays.
        endSession((prev) => ({ status: "signed-out", username: null, notice: prev.notice }));
      }
    });
    return () => data.subscription.unsubscribe();
  }, [endSession]);

  // A request answered 403 about the account mid-session (password reset by another admin, account
  // deactivated, admin rights removed): ask the server again. checkAdminSession turns that into the
  // Change password screen or the sign-in screen with a notice, never a generic error on the page.
  const accessRecheck = useRef(false);
  const statusNow = useRef<AuthStatus>(state.status);
  useEffect(() => {
    statusNow.current = state.status;
  }, [state.status]);
  useEffect(
    () =>
      onAccessRefused(() => {
        // Only from a working session, and never while a check runs (its own 403 would loop).
        if (statusNow.current !== "admin" || accessRecheck.current) return;
        accessRecheck.current = true;
        void checkAdminSession()
          .then(applyOutcome)
          .finally(() => {
            accessRecheck.current = false;
          });
      }),
    [applyOutcome],
  );

  const dirtyCount = useRef(0);
  const pendingReauth = useRef<PendingReauth[]>([]);
  const [reauthOpen, setReauthOpen] = useState(false);

  const registerDirty = useCallback(() => {
    dirtyCount.current += 1;
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      dirtyCount.current -= 1;
    };
  }, []);

  const requestReauth = useCallback(
    (retry: () => Promise<void>) =>
      new Promise<void>((resolve, reject) => {
        pendingReauth.current.push({ retry, resolve, reject });
        setReauthOpen(true);
      }),
    [],
  );

  useEffect(
    () =>
      onSessionExpired(async (retry) => {
        if (dirtyCount.current > 0) {
          // Unsaved edits: keep the page, sign in again, repeat the save once.
          await requestReauth(retry);
          return true;
        }
        await supabase.auth.signOut({ scope: "local" });
        endSession({ status: "signed-out", username: null, notice: MESSAGES.sessionEnded });
        return false;
      }),
    [requestReauth, endSession],
  );

  const reauthSignIn = useCallback(
    async (password: string): Promise<string | null> => {
      if (!state.username) return MESSAGES.sessionEnded;
      let signInError: { status?: number; name?: string } | null;
      try {
        const { error } = await supabase.auth.signInWithPassword({
          email: toEmail(state.username),
          password,
        });
        signInError = error;
      } catch {
        return MESSAGES.network;
      }
      if (signInError) return signInNotice(signInError);
      const batch = pendingReauth.current;
      pendingReauth.current = [];
      setReauthOpen(false);
      // Signing in again proves the password, not the rights: ask the server whether this is still
      // an admin before repeating any save. If not, the saves are refused and the session moves on.
      const outcome = await checkAdminSession();
      if (outcome.result !== "admin") {
        for (const pending of batch) {
          pending.reject(new ApiError(403, "access_changed", outcome.state.notice ?? MESSAGES.refused));
        }
        applyOutcome(outcome);
        return null;
      }
      setState(outcome.state);
      await Promise.all(
        batch.map(async (pending) => {
          try {
            await pending.retry();
            pending.resolve();
          } catch (error) {
            pending.reject(error);
          }
        }),
      );
      return null;
    },
    [state.username, applyOutcome],
  );

  const reauthLogout = useCallback(async () => {
    const batch = pendingReauth.current;
    pendingReauth.current = [];
    setReauthOpen(false);
    for (const pending of batch) {
      pending.reject(new ApiError(401, "session_ended", MESSAGES.sessionEnded));
    }
    await supabase.auth.signOut({ scope: "local" });
    endSession({ status: "signed-out", username: null, notice: null });
  }, [endSession]);

  const signIn = useCallback(async (username: string, password: string): Promise<SignInResult> => {
    let signInError: { status?: number; name?: string } | null;
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: toEmail(username),
        password,
      });
      signInError = error;
    } catch {
      endSession({ status: "signed-out", username: null, notice: MESSAGES.network });
      return "failed";
    }
    if (signInError) {
      const notice = signInNotice(signInError);
      endSession({ status: "signed-out", username: null, notice });
      return "failed";
    }
    const outcome = await checkAdminSession();
    applyOutcome(outcome);
    return outcome.result;
  }, [endSession, applyOutcome]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut({ scope: "local" });
    endSession({ status: "signed-out", username: null, notice: null });
  }, [endSession]);

  const recheck = useCallback(async () => {
    const outcome = await checkAdminSession();
    applyOutcome(outcome);
    return outcome.result === "admin";
  }, [applyOutcome]);

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, signIn, signOut, recheck, registerDirty, requestReauth }),
    [state, signIn, signOut, recheck, registerDirty, requestReauth],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {reauthOpen ? (
        <SessionExpiredDialog
          username={state.username ?? ""}
          onSignIn={reauthSignIn}
          onLogout={() => void reauthLogout()}
        />
      ) : null}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}

export function CheckingSignIn() {
  return (
    <div role="status" style={{ display: "grid", placeItems: "center", minHeight: "100vh" }}>
      Checking your sign-in…
    </div>
  );
}

/** Wrap protected routes: admits an admin only; everyone else is sent where they belong. */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();

  if (status === "checking") return <CheckingSignIn />;
  if (status === "signed-out") {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (status === "needs-password-change") {
    return <Navigate to="/change-password" replace />;
  }
  return <>{children}</>;
}
