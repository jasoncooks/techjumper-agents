import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { navigate } from "../router";
import type { TenantSummary } from "../types";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNotice,
  PageHeader,
  StatCard,
  TableSkeleton,
  formatDate,
  formatRelative,
  humanize,
} from "../ui";

function BuildingIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16" />
      <path d="M15 9h4a1 1 0 0 1 1 1v11M8 8h3M8 12h3M8 16h3M3 21h18" />
    </svg>
  );
}

function DotIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      className="h-4 w-4"
    >
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

function LeadsIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20a6 6 0 0 1 12 0M16 5.5a3 3 0 0 1 0 5.8M17.5 20a6 6 0 0 0-2-4.5" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M8 3v4M16 3v4M4 10h16" />
    </svg>
  );
}

export function TenantsPage() {
  const [tenants, setTenants] = useState<TenantSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setTenants(await api.listTenants());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load tenants.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const liveCount = tenants?.filter((tenant) => tenant.status === "live").length ?? 0;
  const leadCount = tenants?.reduce((total, tenant) => total + tenant.leadCount, 0) ?? 0;
  const bookingCount = tenants?.reduce((total, tenant) => total + tenant.bookingCount, 0) ?? 0;

  return (
    <>
      <PageHeader
        title="Tenants"
        subtitle="Every business running on the platform."
        actions={
          <Button variant="secondary" onClick={() => void load()}>
            Refresh
          </Button>
        }
      />

      {error ? <ErrorNotice message={error} /> : null}
      {!tenants && !error ? <TableSkeleton rows={4} /> : null}

      {tenants ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Total tenants" value={tenants.length} icon={<BuildingIcon />} />
            <StatCard
              label="Live tenants"
              value={liveCount}
              hint="Accepting new leads"
              icon={<DotIcon />}
            />
            <StatCard label="Leads" value={leadCount} hint="Across all tenants" icon={<LeadsIcon />} />
            <StatCard label="Bookings" value={bookingCount} hint="Across all tenants" icon={<CalendarIcon />} />
          </div>

          <Card className="overflow-hidden">
            {tenants.length === 0 ? (
              <EmptyState
                title="No tenants yet"
                hint="Run pnpm db:seed to add the demo tenants."
                icon={<BuildingIcon />}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-left text-sm">
                  <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3 font-medium">Business</th>
                      <th className="px-4 py-3 font-medium">Niche</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 text-right font-medium">Leads</th>
                      <th className="px-4 py-3 text-right font-medium">Bookings</th>
                      <th className="px-4 py-3 text-right font-medium">Opted out</th>
                      <th className="px-5 py-3 font-medium">Last activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tenants.map((tenant) => (
                      <tr
                        key={tenant.id}
                        tabIndex={0}
                        aria-label={`Open ${tenant.businessName}`}
                        onClick={() => navigate(`tenants/${tenant.id}`)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            navigate(`tenants/${tenant.id}`);
                          }
                        }}
                        className="cursor-pointer border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50 focus-visible:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-600"
                      >
                        <td className="px-5 py-4">
                          <div className="font-medium text-slate-900">{tenant.businessName}</div>
                          <div className="mt-0.5 font-mono text-xs text-slate-500">{tenant.slug}</div>
                        </td>
                        <td className="px-4 py-4 capitalize text-slate-600">{tenant.niche.replace(/_/g, " ")}</td>
                        <td className="px-4 py-4">
                          <Badge tone={tenant.status}>{humanize(tenant.status)}</Badge>
                        </td>
                        <td className="px-4 py-4 text-right tabular-nums text-slate-700">{tenant.leadCount}</td>
                        <td className="px-4 py-4 text-right tabular-nums text-slate-700">{tenant.bookingCount}</td>
                        <td className="px-4 py-4 text-right tabular-nums text-slate-700">{tenant.optedOutCount}</td>
                        <td className="whitespace-nowrap px-5 py-4 text-slate-600">
                          {tenant.lastActivity ? (
                            <span title={formatDate(tenant.lastActivity)}>{formatRelative(tenant.lastActivity)}</span>
                          ) : (
                            <span className="text-slate-400">No activity</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}
    </>
  );
}
