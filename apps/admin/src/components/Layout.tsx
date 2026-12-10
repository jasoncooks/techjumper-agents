import type { ReactNode } from "react";
import { clearToken } from "../api";
import { navigate, type Route } from "../router";
import { cn } from "../ui";

const navItems = [
  { id: "tenants", label: "Tenants" },
  { id: "errors", label: "Errors" },
  { id: "agents", label: "Agents" },
  { id: "simulator", label: "Simulator" },
];

export function Layout({ route, onLogout, children }: { route: Route; onLogout: () => void; children: ReactNode }) {
  const active = route.segments[0] ?? "tenants";

  return (
    <div className="flex min-h-screen flex-col bg-gray-50 text-slate-900">
      <header className="shrink-0 border-b border-gray-200 bg-white">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-baseline gap-3">
            <span className="text-base font-semibold tracking-tight">TechJumper Agents</span>
            <span className="hidden text-xs text-slate-500 sm:inline">Internal admin</span>
          </div>
          <button
            type="button"
            onClick={() => {
              clearToken();
              onLogout();
            }}
            className="rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-gray-50"
          >
            Sign out
          </button>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col md:flex-row">
        <nav className="flex gap-1 overflow-x-auto border-b border-gray-200 bg-white px-4 py-2 md:w-52 md:flex-col md:self-stretch md:overflow-visible md:border-b-0 md:border-r md:border-r-gray-200 md:px-3 md:py-6">
          {navItems.map((item) => {
            const selected = active === item.id || (item.id === "tenants" && active === "tenant");
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={cn(
                  "shrink-0 rounded-md px-3 py-1.5 text-left text-sm font-medium transition-colors",
                  selected ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-gray-100",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
