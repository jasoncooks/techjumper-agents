import { useState, type FormEvent } from "react";
import { api, setToken } from "../api";
import { Button, Input } from "../ui";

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
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-10 text-slate-900">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <p className="text-xs font-medium uppercase tracking-widest text-indigo-600">TechJumper</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Agents</h1>
          <p className="mt-2 text-sm text-slate-500">Internal operator dashboard</p>
        </div>
        <form onSubmit={submit} className="rounded-md border border-gray-200 bg-white p-6">
          <label className="block">
            <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">Password</span>
            <Input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoFocus
              autoComplete="current-password"
              placeholder="Admin password"
            />
          </label>
          {error ? <p className="mt-3 text-sm text-red-700">{error}</p> : null}
          <Button type="submit" className="mt-4 w-full" disabled={busy}>
            {busy ? "Signing in" : "Sign in"}
          </Button>
        </form>
      </div>
    </div>
  );
}
