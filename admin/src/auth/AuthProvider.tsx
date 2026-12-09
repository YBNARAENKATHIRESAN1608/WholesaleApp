import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Navigate, useLocation } from "react-router";
import { ApiError, apiJson, onSessionExpired } from "../lib/api";
import { supabase, toEmail } from "../lib/supabase";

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
  recheck: () => Promise<void>;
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

  // On start: with a stored session ask the server; without one go to the sign-in screen.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!data.session) {
        setState({ status: "signed-out", username: null, notice: null });
        return;
      }
      const outcome = await checkAdminSession();
      if (!cancelled) setState(outcome.state);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setState((prev) => ({ status: "signed-out", username: null, notice: prev.notice }));
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(
    () =>
      onSessionExpired(() => {
        setState({ status: "signed-out", username: null, notice: MESSAGES.sessionEnded });
      }),
    [],
  );

  const signIn = useCallback(async (username: string, password: string): Promise<SignInResult> => {
    let signInError: { status?: number; name?: string } | null;
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: toEmail(username),
        password,
      });
      signInError = error;
    } catch {
      setState({ status: "signed-out", username: null, notice: MESSAGES.network });
      return "failed";
    }
    if (signInError) {
      const status = signInError.status;
      const retryable = signInError.name === "AuthRetryableFetchError";
      const notice =
        retryable && (status === 0 || status === undefined)
          ? MESSAGES.network
          : retryable || (typeof status === "number" && status >= 500)
            ? MESSAGES.server
            : MESSAGES.wrongCredentials;
      setState({ status: "signed-out", username: null, notice });
      return "failed";
    }
    const outcome = await checkAdminSession();
    setState(outcome.state);
    return outcome.result;
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut({ scope: "local" });
    queryClient.clear();
    setState({ status: "signed-out", username: null, notice: null });
  }, [queryClient]);

  const recheck = useCallback(async () => {
    const outcome = await checkAdminSession();
    setState(outcome.state);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, signIn, signOut, recheck }),
    [state, signIn, signOut, recheck],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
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
