import { useState, type FormEvent } from "react";
import { api, setToken } from "../api";
import { Button, Card, Field, Input } from "../ui";

export function Login({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!password) {
      setError("Enter the admin password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.login(password);
      setToken(result.token);
      onLogin();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Login failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12 text-slate-900">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-md border border-gray-200 bg-white text-sm font-semibold tracking-tight text-indigo-600">
            TJ
          </span>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-slate-900">TechJumper Agents</h1>
          <p className="mt-1 text-sm text-slate-500">Internal admin</p>
        </div>

        <Card className="p-6">
          <form onSubmit={submit} className="space-y-4">
            <Field label="Password">
              <Input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoFocus
                autoComplete="current-password"
                placeholder="Admin password"
                aria-invalid={error ? true : undefined}
              />
            </Field>

            {error ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              >
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7.5v5M12 16v.5" />
                </svg>
                <span>{error}</span>
              </div>
            ) : null}

            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Signing in" : "Sign in"}
            </Button>
          </form>
        </Card>

        <p className="mt-4 text-center text-xs text-slate-500">Operator access only.</p>
      </div>
    </div>
  );
}
