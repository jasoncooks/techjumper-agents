import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { EventsResponse } from "../types";
import { Badge, Button, Card, EmptyState, ErrorNotice, Loading, PageHeader, formatDate } from "../ui";

export function ErrorsPage() {
  const [data, setData] = useState<EventsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.listEvents("error"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load errors.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <PageHeader
        title="Errors"
        subtitle="Error events and failed or dead jobs, newest first."
        actions={<Button variant="secondary" onClick={() => void load()}>Refresh</Button>}
      />
      {error ? <ErrorNotice message={error} /> : null}
      {!data && !error ? <Loading label="Loading errors" /> : null}
      {data ? (
        <div className="space-y-6">
          <section>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Error events</h2>
              <span className="text-xs text-slate-500">{data.events.length}</span>
            </div>
            <Card className="overflow-hidden">
              {data.events.length === 0 ? (
                <EmptyState title="No error events" hint="Everything logged at error level will show here." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-4 py-3 font-medium">When</th>
                        <th className="px-4 py-3 font-medium">Level</th>
                        <th className="px-4 py-3 font-medium">Type</th>
                        <th className="px-4 py-3 font-medium">Message</th>
                        <th className="px-4 py-3 font-medium">Tenant</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.events.map((event) => (
                        <tr key={event.id} className="border-b border-gray-100 align-top last:border-0">
                          <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(event.createdAt)}</td>
                          <td className="px-4 py-3">
                            <Badge tone={event.level}>{event.level}</Badge>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-700">{event.type}</td>
                          <td className="px-4 py-3 text-slate-700">{event.message}</td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-500">{event.tenantId ?? "platform"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Failed and dead jobs</h2>
              <span className="text-xs text-slate-500">{data.jobs.length}</span>
            </div>
            <Card className="overflow-hidden">
              {data.jobs.length === 0 ? (
                <EmptyState title="No failed jobs" hint="Jobs that exhaust their retries show here." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-4 py-3 font-medium">Updated</th>
                        <th className="px-4 py-3 font-medium">Job</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                        <th className="px-4 py-3 font-medium">Attempts</th>
                        <th className="px-4 py-3 font-medium">Last error</th>
                        <th className="px-4 py-3 font-medium">Tenant</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.jobs.map((job) => (
                        <tr key={job.id} className="border-b border-gray-100 align-top last:border-0">
                          <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(job.updatedAt)}</td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-700">{job.type}</td>
                          <td className="px-4 py-3">
                            <Badge tone={job.status}>{job.status}</Badge>
                          </td>
                          <td className="px-4 py-3 tabular-nums text-slate-600">
                            {job.attempts} / {job.maxAttempts}
                          </td>
                          <td className="px-4 py-3 text-slate-700">{job.lastError ?? "none"}</td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-500">{job.tenantId ?? "platform"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </section>
        </div>
      ) : null}
    </>
  );
}
