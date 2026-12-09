import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import { Button } from "../components/Button";
import { Callout } from "../components/Callout";
import { FormField } from "../components/FormField";
import { LogoTile } from "../components/LogoTile";
import { PasswordInput } from "../components/PasswordInput";
import { CheckingSignIn, MESSAGES, useAuth } from "./AuthProvider";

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
    <main className="login-page">
      <div className="card login-card">
        <LogoTile />
        <h1>Sign in</h1>
        <p>Admin panel for the shop owner and staff.</p>
        <form className="form-stack" onSubmit={onSubmit} noValidate>
          {notice === MESSAGES.sessionEnded ? (
            <Callout tone="info" role="status">
              {notice}
            </Callout>
          ) : notice ? (
            <Callout tone="danger" role="alert">
              {notice}
            </Callout>
          ) : null}
          <FormField label="Username">
            {(control) => (
              <input
                {...control}
                className="input"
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
            )}
          </FormField>
          <FormField label="Password">
            {(control) => (
              <PasswordInput
                {...control}
                name="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
          </FormField>
          <Button type="submit" fullWidth pending={pending} pendingLabel="Signing in…">
            Sign in to admin
          </Button>
        </form>
      </div>
    </main>
  );
}
