import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { ConversationDetail, ConversationSummary } from "../types";
import { Badge, Card, EmptyState, ErrorNotice, Loading, cn, formatDate } from "../ui";

export function ConversationsPanel({ tenantId }: { tenantId: string }) {
  const [items, setItems] = useState<ConversationSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const threadRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const rows = await api.listConversations(tenantId);
      setItems(rows);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load conversations.");
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let alive = true;
    setDetail(null);
    setDetailLoading(true);
    setDetailError(null);
    api
      .getConversation(selectedId)
      .then((row) => {
        if (alive) setDetail(row);
      })
      .catch((cause: unknown) => {
        if (alive) setDetailError(cause instanceof Error ? cause.message : "Could not load thread.");
      })
      .finally(() => {
        if (alive) setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedId]);

  useEffect(() => {
    if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
  }, [detail]);

  return (
    <div className="space-y-4">
      {error ? <ErrorNotice message={error} /> : null}
      {!items && !error ? <Loading label="Loading conversations" /> : null}
      {items ? (
        <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-gray-200 px-4 py-2.5">
              <h2 className="text-sm font-semibold text-slate-900">Conversations</h2>
              <span className="text-xs text-slate-500">{items.length}</span>
            </div>
            {items.length === 0 ? (
              <EmptyState title="No conversations" hint="Use the Simulator to create one." />
            ) : (
              <ul className="max-h-[65vh] divide-y divide-gray-100 overflow-y-auto">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        "w-full px-4 py-3 text-left transition-colors hover:bg-gray-50",
                        selectedId === item.id ? "bg-indigo-50" : "bg-white",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium text-slate-900">
                          {item.name ?? item.phone}
                        </span>
                        <Badge tone={item.status}>{item.status}</Badge>
                      </div>
                      <div className="mt-1 truncate text-xs text-slate-500">{item.phone}</div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                        <span>{item.messageCount} messages</span>
                        <span>{item.bookingStatus ? `booking ${item.bookingStatus}` : ""}</span>
                      </div>
                      <div className="mt-1 text-xs text-slate-400">
                        {formatDate(item.lastMessageAt ?? item.createdAt)}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="flex min-h-[420px] flex-col overflow-hidden">
            {!selectedId ? (
              <div className="flex flex-1 items-center justify-center p-6">
                <EmptyState title="Select a conversation" hint="Pick a lead on the left to read the thread." />
              </div>
            ) : detailLoading && !detail ? (
              <div className="p-4">
                <Loading label="Loading thread" />
              </div>
            ) : detailError ? (
              <div className="p-4">
                <ErrorNotice message={detailError} />
              </div>
            ) : detail ? (
              <>
                <div className="border-b border-gray-200 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {detail.contact?.name ?? detail.contact?.phone ?? "Lead"}
                    </span>
                    <Badge tone={detail.conversation.status}>{detail.conversation.status}</Badge>
                    {detail.conversation.ownerTakeover ? <Badge tone="handoff">owner takeover</Badge> : null}
                    {detail.booking ? <Badge tone={detail.booking.status}>booking {detail.booking.status}</Badge> : null}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {detail.contact?.phone ?? "unknown number"} · agent {detail.conversation.currentAgent ?? "none"} ·
                    started {formatDate(detail.conversation.createdAt)}
                  </div>
                  {detail.booking ? (
                    <div className="mt-1 text-xs text-slate-500">
                      Slot: {detail.booking.slotText}
                      {detail.booking.bookingLink ? " · link sent" : ""}
                    </div>
                  ) : null}
                </div>

                <div ref={threadRef} className="flex-1 space-y-3 overflow-y-auto bg-gray-50 p-4">
                  {detail.messages.length === 0 ? (
                    <EmptyState title="No messages yet" />
                  ) : (
                    detail.messages.map((message) => {
                      if (message.sender === "system") {
                        return (
                          <div key={message.id} className="flex justify-center">
                            <div className="max-w-[80%] rounded-md border border-gray-200 bg-white px-3 py-1.5 text-center text-xs text-slate-500">
                              {message.body}
                              <span className="ml-2 text-slate-400">{formatDate(message.createdAt)}</span>
                            </div>
                          </div>
                        );
                      }
                      const outbound = message.direction === "outbound";
                      return (
                        <div key={message.id} className={cn("flex", outbound ? "justify-end" : "justify-start")}>
                          <div className={cn("max-w-[80%] sm:max-w-[70%]", outbound ? "items-end" : "items-start")}>
                            <div
                              className={cn(
                                "mb-1 text-xs font-medium capitalize",
                                outbound ? "text-right text-slate-500" : "text-slate-500",
                              )}
                            >
                              {message.sender}
                              {message.agentId ? ` · ${message.agentId}` : ""}
                            </div>
                            <div
                              className={cn(
                                "whitespace-pre-wrap break-words rounded-md border px-3 py-2 text-sm",
                                message.sender === "agent"
                                  ? "border-indigo-600 bg-indigo-600 text-white"
                                  : outbound
                                    ? "border-indigo-200 bg-white text-slate-900"
                                    : "border-gray-200 bg-white text-slate-900",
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
              </>
            ) : null}
          </Card>
        </div>
      ) : null}
    </div>
  );
}
