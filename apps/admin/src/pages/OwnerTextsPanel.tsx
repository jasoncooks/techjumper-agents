import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { OwnerMessage } from "../types";
import { Badge, Card, CardSkeleton, EmptyState, ErrorNotice } from "../ui";
import { ChatThread, type ThreadMessage } from "../components/ChatThread";

function MessagesIcon() {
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
      <path d="M4 5h16v11H8l-4 3Z" />
      <path d="M8 9h8M8 12.5h5" />
    </svg>
  );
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

  if (!items && !error) return <CardSkeleton lines={8} />;

  const messages: ThreadMessage[] = (items ?? []).map((message) => ({
    id: message.id,
    sender: message.sender,
    direction: message.direction,
    body: message.body,
    at: message.createdAt,
  }));

  return (
    <div className="space-y-4">
      {error ? <ErrorNotice message={error} /> : null}
      {items ? (
        <Card className="flex h-[560px] flex-col overflow-hidden lg:h-[calc(100vh-17rem)] lg:min-h-[480px]">
          <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Owner texts</h2>
              <p className="mt-1 text-xs text-slate-500">
                Alerts, commands, and confirmations on the owner channel. Kept out of lead conversations and counts.
              </p>
            </div>
            <Badge tone={items.length > 0 ? "active" : "closed"}>{items.length} messages</Badge>
          </div>

          <ChatThread
            messages={messages}
            scrollRef={threadRef}
            empty={
              <EmptyState
                title="No owner texts yet"
                hint="Owner alerts, commands, and confirmations appear here."
                icon={<MessagesIcon />}
                className="h-full"
              />
            }
          />
        </Card>
      ) : null}
    </div>
  );
}
