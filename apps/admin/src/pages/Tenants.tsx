import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { navigate } from "../router";
import type { TenantSummary } from "../types";
import { Badge, Button, Card, EmptyState, ErrorNotice, Loading, PageHeader, formatDate } from "../ui";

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

  return (
    <>
      <PageHeader
        title="Tenants"
        subtitle="Every business running on the platform."
        actions={<Button variant="secondary" onClick={() => void load()}>Refresh</Button>}
      />
      {error ? <ErrorNotice message={error} /> : null}
      {!tenants && !error ? <Loading label="Loading tenants" /> : null}
      {tenants ? (
        <Card className="overflow-hidden">
          {tenants.length === 0 ? (
            <EmptyState title="No tenants yet" hint="Run pnpm db:seed to add the demo tenants." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Business</th>
                    <th className="px-4 py-3 font-medium">Niche</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Leads</th>
                    <th className="px-4 py-3 text-right font-medium">Bookings</th>
                    <th className="px-4 py-3 text-right font-medium">Opted out</th>
                    <th className="px-4 py-3 font-medium">Last activity</th>
                  </tr>
                </thead>
                <tbody>
                  {tenants.map((tenant) => (
                    <tr
                      key={tenant.id}
                      onClick={() => navigate(`tenants/${tenant.id}`)}
                      className="cursor-pointer border-b border-gray-100 last:border-0 hover:bg-gray-50"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{tenant.businessName}</div>
                        <div className="text-xs text-slate-500">{tenant.slug}</div>
                      </td>
                      <td className="px-4 py-3 capitalize text-slate-600">{tenant.niche.replace(/_/g, " ")}</td>
                      <td className="px-4 py-3">
                        <Badge tone={tenant.status}>{tenant.status}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">{tenant.leadCount}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">{tenant.bookingCount}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">{tenant.optedOutCount}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {tenant.lastActivity ? formatDate(tenant.lastActivity) : "none"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}
    </>
  );
}
