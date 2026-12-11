import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { ConversationDetail, ConversationSummary } from "../types";
import {
  Badge,
  Card,
  CardSkeleton,
  EmptyState,
  ErrorNotice,
  Skeleton,
  cn,
  formatDate,
  formatRelative,
  humanize,
} from "../ui";
import { ChatThread, type ThreadMessage } from "../components/ChatThread";
import {
  conversationChannelChip,
  conversationSourceChip,
  conversationStatusChips,
} from "../statusChips";

function ChatIcon() {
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
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.3A8 8 0 1 1 21 12Z" />
      <path d="M8.5 10.5h7M8.5 14h4" />
    </svg>
  );
}

export function ConversationsPanel({ tenantId }: { tenantId: string }) {
  const [items, setItems] = useState<ConversationSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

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

  if (!items && !error) {
    return (
      <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)]">
        <CardSkeleton lines={7} />
        <CardSkeleton lines={9} />
      </div>
    );
  }

  const rawMessages = detail?.messages ?? [];
  // The original form email is shown as a quoted intro, so skip the stored lead copy of it.
  const formCopyId = detail?.formEmail
    ? rawMessages.find((message) => message.sender === "lead" && message.body.startsWith("[Form]"))?.id
    : undefined;
  const messages: ThreadMessage[] = rawMessages.filter((message) => message.id !== formCopyId).map((message) => ({
    id: message.id,
    sender: message.sender,
    direction: message.direction,
    body: message.body,
    at: message.createdAt,
    agentId: message.agentId,
  }));
  const detailChannelChip = detail ? conversationChannelChip(detail.conversation.channel) : null;
  const detailSourceChip = detail ? conversationSourceChip(detail.conversation.source) : null;

  return (
    <div className="space-y-4">
      {error ? <ErrorNotice message={error} /> : null}
      {items ? (
        <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)]">
          <Card className="flex h-[560px] min-w-0 flex-col overflow-hidden lg:h-[calc(100vh-17rem)] lg:min-h-[480px]">
            <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-900">Conversations</h2>
              <span className="text-xs text-slate-500">{items.length}</span>
            </div>
            {items.length === 0 ? (
              <EmptyState
                title="No conversations"
                hint="Use the Simulator to create one."
                icon={<ChatIcon />}
                className="flex-1"
              />
            ) : (
              <ul className="flex-1 divide-y divide-gray-100 overflow-y-auto">
                {items.map((item) => {
                  const selected = selectedId === item.id;
                  const showPhone = Boolean(item.name && item.phone !== item.name);
                  const sourceChip = conversationSourceChip(item.source);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-current={selected ? "true" : undefined}
                        onClick={() => setSelectedId(item.id)}
                        className={cn(
                          "w-full border-l-2 px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-600",
                          selected
                            ? "border-indigo-600 bg-indigo-50"
                            : "border-transparent bg-white hover:bg-gray-50",
                        )}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <span className="min-w-0 truncate text-sm font-medium text-slate-900">
                            {item.name ?? item.phone}
                          </span>
                          <span className="flex flex-wrap justify-end gap-1">
                            <Badge tone={conversationChannelChip(item.channel).tone}>
                              {conversationChannelChip(item.channel).label}
                            </Badge>
                            {sourceChip ? <Badge tone={sourceChip.tone}>{sourceChip.label}</Badge> : null}
                            {conversationStatusChips(item.status, item.bookingStatus).map((chip) => (
                              <Badge key={chip.label} tone={chip.tone}>
                                {chip.label}
                              </Badge>
                            ))}
                          </span>
                        </div>
                        {showPhone ? (
                          <div className="mt-1 truncate font-mono text-xs text-slate-500">{item.phone}</div>
                        ) : null}
                        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                          <span>{item.messageCount} messages</span>
                          <span title={formatDate(item.lastMessageAt ?? item.createdAt)}>
                            {formatRelative(item.lastMessageAt ?? item.createdAt)}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card className="flex h-[560px] min-w-0 flex-col overflow-hidden lg:h-[calc(100vh-17rem)] lg:min-h-[480px]">
            {!selectedId ? (
              <div className="flex flex-1 items-center justify-center p-6">
                <EmptyState
                  title="Select a conversation"
                  hint="Pick a lead on the left to read the thread."
                  icon={<ChatIcon />}
                />
              </div>
            ) : detailLoading && !detail ? (
              <div className="flex-1 space-y-4 p-5">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-64" />
                <div className="space-y-3 pt-6">
                  <Skeleton className="h-16 w-2/3" />
                  <Skeleton className="ml-auto h-12 w-1/2" />
                  <Skeleton className="h-16 w-3/5" />
                  <Skeleton className="ml-auto h-20 w-2/3" />
                </div>
              </div>
            ) : detailError ? (
              <div className="p-4">
                <ErrorNotice message={detailError} />
              </div>
            ) : detail ? (
              <>
                <div className="border-b border-gray-200 px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {detail.contact?.name ?? detail.contact?.phone ?? "Lead"}
                    </span>
                    <Badge tone={detailChannelChip?.tone ?? "stub"}>{detailChannelChip?.label ?? "SMS"}</Badge>
                    {detailSourceChip ? <Badge tone={detailSourceChip.tone}>{detailSourceChip.label}</Badge> : null}
                    {conversationStatusChips(detail.conversation.status, detail.booking?.status).map((chip) => (
                      <Badge key={chip.label} tone={chip.tone}>
                        {chip.label}
                      </Badge>
                    ))}
                    {detail.conversation.ownerTakeover ? <Badge tone="handoff">Owner takeover</Badge> : null}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {detail.contact?.phone ?? "Unknown number"}
                    {detail.conversation.currentAgent
                      ? ` · agent ${humanize(detail.conversation.currentAgent)}`
                      : ""}
                    {` · started ${formatDate(detail.conversation.createdAt)}`}
                  </div>
                  {detail.booking ? (
                    <div className="mt-2 text-xs text-slate-600">
                      <span className="font-medium text-slate-700">Booking slot:</span> {detail.booking.slotText}
                      {detail.booking.bookingLink ? (
                        <span className="ml-2 text-slate-500">Link sent</span>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <ChatThread
                  messages={messages}
                  intro={
                    detail.formEmail ? (
                      <div className="mb-5 rounded-md border border-gray-200 bg-white px-3 py-2">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                            Original form email
                          </span>
                          <span className="text-[11px] text-slate-400">{formatDate(detail.formEmail.receivedAt)}</span>
                        </div>
                        <p className="mt-1 truncate text-xs font-medium text-slate-700">{detail.formEmail.subject}</p>
                        <p className="text-[11px] text-slate-500">
                          {detail.formEmail.fromName ?? detail.formEmail.fromEmail}
                          {detail.formEmail.fromName ? ` <${detail.formEmail.fromEmail}>` : ""}
                        </p>
                        <pre className="mt-2 max-h-28 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-gray-200 pl-2 font-sans text-xs leading-relaxed text-slate-600">
                          {detail.formEmail.bodyText}
                        </pre>
                      </div>
                    ) : null
                  }
                  empty={<EmptyState title="No messages yet" icon={<ChatIcon />} className="h-full" />}
                />
              </>
            ) : null}
          </Card>
        </div>
      ) : null}
    </div>
  );
}
