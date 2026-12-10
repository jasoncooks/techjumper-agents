import type { ReactNode } from "react";
import { clearToken } from "../api";
import { navigate, type Route } from "../router";
import { cn } from "../ui";

type IconProps = { className?: string };

function TenantsIcon({ className }: IconProps) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16" />
      <path d="M15 9h4a1 1 0 0 1 1 1v11" />
      <path d="M8 8h3M8 12h3M8 16h3M3 21h18" />
    </svg>
  );
}

function ErrorsIcon({ className }: IconProps) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M10.3 4.2 2.5 18a1.6 1.6 0 0 0 1.4 2.4h16.2a1.6 1.6 0 0 0 1.4-2.4L13.7 4.2a1.6 1.6 0 0 0-2.8 0Z" />
      <path d="M12 9v4M12 16.5v.5" />
    </svg>
  );
}

function AgentsIcon({ className }: IconProps) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect x="4" y="7" width="16" height="12" rx="2" />
      <path d="M9 12h.5M14.5 12h.5M9 16h6M12 7V3M9 3h6" />
    </svg>
  );
}

function SimulatorIcon({ className }: IconProps) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.3A8 8 0 1 1 21 12Z" />
      <path d="m10 9 4 3-4 3Z" />
    </svg>
  );
}

const navItems = [
  { id: "tenants", label: "Tenants", icon: TenantsIcon },
  { id: "errors", label: "Errors", icon: ErrorsIcon },
  { id: "agents", label: "Agents", icon: AgentsIcon },
  { id: "simulator", label: "Simulator", icon: SimulatorIcon },
];

export function Layout({ route, onLogout, children }: { route: Route; onLogout: () => void; children: ReactNode }) {
  const active = route.segments[0] ?? "tenants";

  return (
    <div className="min-h-screen bg-gray-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-white">
        <div className="flex h-14 w-full items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-gray-200 bg-white text-[11px] font-semibold tracking-tight text-indigo-600">
              TJ
            </span>
            <span className="truncate text-sm font-semibold tracking-tight text-slate-900">TechJumper Agents</span>
            <span className="shrink-0 whitespace-nowrap rounded-md border border-gray-200 bg-gray-50 px-2 py-0.5 text-xs font-medium text-slate-500">
              Internal admin
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              clearToken();
              onLogout();
            }}
            className="rounded-md px-3 py-1.5 text-sm font-medium text-slate-600 transition-colors hover:bg-gray-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2"
          >
            Sign out
          </button>
        </div>
      </header>

      <div className="flex min-h-[calc(100vh-3.5rem)] flex-col md:flex-row">
        <nav
          aria-label="Admin sections"
          className="flex gap-1 overflow-x-auto border-b border-gray-200 bg-white px-3 py-2 md:sticky md:top-14 md:h-[calc(100vh-3.5rem)] md:w-56 md:shrink-0 md:flex-col md:self-start md:overflow-visible md:border-b-0 md:border-r md:px-3 md:py-5"
        >
          {navItems.map((item) => {
            const selected = active === item.id || (item.id === "tenants" && active === "tenant");
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={selected ? "page" : undefined}
                onClick={() => navigate(item.id)}
                className={cn(
                  "flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600",
                  selected
                    ? "bg-indigo-50 text-indigo-700"
                    : "text-slate-600 hover:bg-gray-50 hover:text-slate-900",
                )}
              >
                <Icon className={cn("h-4 w-4", selected ? "text-indigo-600" : "text-slate-400")} />
                {item.label}
              </button>
            );
          })}
        </nav>

        <main className="min-w-0 flex-1">
          <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">{children}</div>
        </main>
      </div>
    </div>
  );
}
