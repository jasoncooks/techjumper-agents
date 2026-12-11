import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { EventsResponse } from "../types";
import { Badge, Button, Card, EmptyState, ErrorNotice, PageHeader, TableSkeleton, formatDate, humanize } from "../ui";

function CheckIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <path d="m5 12.5 4.5 4.5L19 7" />
    </svg>
  );
}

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

  const empty = data ? data.events.length === 0 && data.jobs.length === 0 : false;

  return (
    <>
      <PageHeader
        title="Errors"
        subtitle="Error events and failed or dead jobs, newest first."
        actions={
          <Button variant="secondary" onClick={() => void load()}>
            Refresh
          </Button>
        }
      />

      {error ? <ErrorNotice message={error} /> : null}

      {!data && !error ? (
        <div className="space-y-6">
          <TableSkeleton rows={3} />
          <TableSkeleton rows={2} />
        </div>
      ) : null}

      {data ? (
        empty ? (
          <Card>
            <EmptyState
              title="No errors"
              hint="Error events and failed jobs will appear here."
              icon={<CheckIcon />}
            />
          </Card>
        ) : (
          <div className="space-y-6">
            <section>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Error events</h2>
                <span className="text-xs text-slate-500">{data.events.length}</span>
              </div>
              <Card className="overflow-hidden">
                {data.events.length === 0 ? (
                  <EmptyState title="No error events" hint="Everything logged at error level will show here." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[820px] text-left text-sm">
                      <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-5 py-3 font-medium">When</th>
                          <th className="px-4 py-3 font-medium">Level</th>
                          <th className="px-4 py-3 font-medium">Type</th>
                          <th className="px-4 py-3 font-medium">Message</th>
                          <th className="px-5 py-3 font-medium">Tenant</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.events.map((event) => (
                          <tr
                            key={event.id}
                            className="border-b border-gray-100 align-top transition-colors last:border-0 hover:bg-gray-50"
                          >
                            <td className="whitespace-nowrap px-5 py-4 text-slate-600">
                              {formatDate(event.createdAt)}
                            </td>
                            <td className="px-4 py-4">
                              <Badge tone={event.level}>{humanize(event.level)}</Badge>
                            </td>
                            <td className="px-4 py-4 font-mono text-xs text-slate-700">{event.type}</td>
                            <td className="px-4 py-4 text-slate-700">{event.message}</td>
                            <td className="px-5 py-4 font-mono text-xs text-slate-500">
                              {event.tenantId ?? "platform"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </section>

            <section>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Failed and dead jobs</h2>
                <span className="text-xs text-slate-500">{data.jobs.length}</span>
              </div>
              <Card className="overflow-hidden">
                {data.jobs.length === 0 ? (
                  <EmptyState title="No failed jobs" hint="Jobs that exhaust their retries show here." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[820px] text-left text-sm">
                      <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-5 py-3 font-medium">Updated</th>
                          <th className="px-4 py-3 font-medium">Job</th>
                          <th className="px-4 py-3 font-medium">Status</th>
                          <th className="px-4 py-3 font-medium">Attempts</th>
                          <th className="px-4 py-3 font-medium">Last error</th>
                          <th className="px-5 py-3 font-medium">Tenant</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.jobs.map((job) => (
                          <tr
                            key={job.id}
                            className="border-b border-gray-100 align-top transition-colors last:border-0 hover:bg-gray-50"
                          >
                            <td className="whitespace-nowrap px-5 py-4 text-slate-600">{formatDate(job.updatedAt)}</td>
                            <td className="px-4 py-4 font-mono text-xs text-slate-700">{job.type}</td>
                            <td className="px-4 py-4">
                              <Badge tone={job.status}>{humanize(job.status)}</Badge>
                            </td>
                            <td className="px-4 py-4 tabular-nums text-slate-600">
                              {job.attempts} / {job.maxAttempts}
                            </td>
                            <td className="px-4 py-4 text-slate-700">{job.lastError ?? "none"}</td>
                            <td className="px-5 py-4 font-mono text-xs text-slate-500">
                              {job.tenantId ?? "platform"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </section>
          </div>
        )
      ) : null}
    </>
  );
}
