import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import { CheckingSignIn, useAuth } from "./AuthProvider";

/** Only same-site paths: starts with "/" but not "//" (or "/\", which browsers treat the same). */
function safeReturnPath(from: unknown): string {
  if (
    typeof from === "string" &&
    from.startsWith("/") &&
    !from.startsWith("//") &&
    !from.startsWith("/\\")
  ) {
    return from;
  }
  return "/products";
}

export function LoginPage() {
  const { status, notice, signIn } = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);

  if (status === "checking") return <CheckingSignIn />;
  if (status === "admin") {
    const from = (location.state as { from?: unknown } | null)?.from;
    return <Navigate to={safeReturnPath(from)} replace />;
  }
  if (status === "needs-password-change") return <Navigate to="/change-password" replace />;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      const result = await signIn(username, password);
      if (result === "failed") setPassword(""); // keep the username, clear the password
    } finally {
      setPending(false);
    }
  }

  return (
    <main style={{ maxWidth: 400, margin: "64px auto 0", padding: 16 }}>
      <h1>Sign in</h1>
      <p>Admin panel for the shop owner and staff.</p>
      <form onSubmit={onSubmit} noValidate>
        {notice ? <p role="alert">{notice}</p> : null}
        <p>
          <label htmlFor="login-username">Username</label>
          <br />
          <input
            id="login-username"
            name="username"
            type="text"
            autoComplete="username"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </p>
        <p>
          <label htmlFor="login-password">Password</label>
          <br />
          <input
            id="login-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />{" "}
          <button
            type="button"
            aria-pressed={showPassword}
            aria-label={showPassword ? "Hide password" : "Show password"}
            onClick={() => setShowPassword((v) => !v)}
          >
            {showPassword ? "Hide" : "Show"}
          </button>
        </p>
        <button type="submit" disabled={pending} aria-busy={pending}>
          {pending ? "Signing in…" : "Sign in to admin"}
        </button>
      </form>
    </main>
  );
}
