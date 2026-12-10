import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { OwnerMessage } from "../types";
import { Badge, Card, EmptyState, ErrorNotice, Loading, cn, formatDate } from "../ui";

function senderLabel(message: OwnerMessage): string {
  if (message.sender === "owner") return "Owner";
  if (message.sender === "agent") return "Assistant";
  return "System";
}

export function OwnerTextsPanel({ tenantId }: { tenantId: string }) {
  const [items, setItems] = useState<OwnerMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setItems(await api.listOwnerMessages(tenantId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load owner texts.");
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
  }, [items]);

  return (
    <div className="space-y-4">
      {error ? <ErrorNotice message={error} /> : null}
      {!items && !error ? <Loading label="Loading owner texts" /> : null}
      {items ? (
        <Card className="flex min-h-[420px] flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Owner texts</h2>
              <p className="mt-1 text-xs text-slate-500">
                Alerts, commands, and confirmations on the owner channel. Kept out of lead conversations and counts.
              </p>
            </div>
            <Badge tone={items.length > 0 ? "live" : "closed"}>{items.length}</Badge>
          </div>

          <div ref={threadRef} className="flex-1 space-y-3 overflow-y-auto bg-gray-50 p-4">
            {items.length === 0 ? (
              <EmptyState title="No owner texts yet" hint="Owner alerts, commands, and confirmations appear here." />
            ) : (
              items.map((message) => {
                const outbound = message.direction === "outbound";
                return (
                  <div key={message.id} className={cn("flex", outbound ? "justify-end" : "justify-start")}>
                    <div className={cn("max-w-[80%] sm:max-w-[70%]", outbound ? "items-end" : "items-start")}>
                      <div
                        className={cn(
                          "mb-1 text-xs font-medium",
                          outbound ? "text-right text-slate-500" : "text-slate-500",
                        )}
                      >
                        {senderLabel(message)}
                      </div>
                      <div
                        className={cn(
                          "whitespace-pre-wrap break-words rounded-md border px-3 py-2 text-sm",
                          message.sender === "owner"
                            ? "border-slate-300 bg-white text-slate-900"
                            : "border-indigo-200 bg-white text-slate-900",
                        )}
                      >
                        {message.body}
                      </div>
                      <div
                        className={cn(
                          "mt-1 text-xs text-slate-400",
                          outbound ? "text-right" : "text-left",
                        )}
                      >
                        {formatDate(message.createdAt)}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
