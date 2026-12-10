import { Fragment, type ReactNode, type RefObject } from "react";
import { cn, formatDay, formatTime, humanize } from "../ui";

export interface ThreadMessage {
  id: string;
  sender: "lead" | "agent" | "owner" | "system";
  direction: "inbound" | "outbound";
  body: string;
  at: string;
  agentId?: string | null;
}

function senderLabel(message: ThreadMessage): string {
  if (message.sender === "owner") return "Owner";
  if (message.sender === "agent") {
    return message.agentId ? `Agent · ${humanize(message.agentId)}` : "Agent";
  }
  return "Lead";
}

function sameDay(a: string, b: string): boolean {
  const first = new Date(a);
  const second = new Date(b);
  if (Number.isNaN(first.getTime()) || Number.isNaN(second.getTime())) return false;
  return (
    first.getFullYear() === second.getFullYear() &&
    first.getMonth() === second.getMonth() &&
    first.getDate() === second.getDate()
  );
}

function bubbleClasses(message: ThreadMessage): string {
  if (message.sender === "agent") return "border-indigo-200 bg-indigo-50 text-slate-700";
  if (message.sender === "owner") return "border-slate-400 bg-white text-slate-900";
  return "border-gray-200 bg-white text-slate-900";
}

export function ChatThread({
  messages,
  empty,
  scrollRef,
  className,
  intro,
}: {
  messages: ThreadMessage[];
  empty?: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  intro?: ReactNode;
}) {
  if (messages.length === 0 && !intro) {
    return (
      <div ref={scrollRef} className={cn("flex-1 overflow-y-auto bg-gray-50", className)}>
        {empty}
      </div>
    );
  }

  return (
    <div ref={scrollRef} className={cn("flex-1 overflow-y-auto bg-gray-50 px-4 py-5 sm:px-5", className)}>
      {intro}
      {messages.map((message, index) => {
        const previous = messages[index - 1];
        const showDate = !previous || !sameDay(previous.at, message.at);
        const showLabel =
          !previous || previous.sender !== message.sender || (previous.agentId ?? "") !== (message.agentId ?? "");
        const spacing = showDate ? "" : showLabel ? "mt-4" : "mt-1";
        const outbound = message.direction === "outbound";

        return (
          <Fragment key={message.id}>
            {showDate ? (
              <div className="mb-4 mt-6 flex items-center gap-3 first:mt-0">
                <span aria-hidden className="h-px flex-1 bg-gray-200" />
                <span className="text-xs font-medium text-slate-400">{formatDay(message.at)}</span>
                <span aria-hidden className="h-px flex-1 bg-gray-200" />
              </div>
            ) : null}

            {message.sender === "system" ? (
              <div className={cn("flex justify-center", spacing)}>
                <p className="max-w-[85%] text-center text-xs text-slate-500">
                  {message.body}
                  <span className="ml-2 text-slate-400">{formatTime(message.at)}</span>
                </p>
              </div>
            ) : (
              <div className={cn("flex", outbound ? "justify-end" : "justify-start", spacing)}>
                <div
                  className={cn(
                    "flex min-w-0 max-w-[75%] flex-col",
                    outbound ? "items-end" : "items-start",
                  )}
                >
                  {showLabel ? (
                    <div className={cn("mb-1 text-xs font-medium text-slate-500", outbound && "text-right")}>
                      {senderLabel(message)}
                    </div>
                  ) : null}
                  <div
                    className={cn(
                      "whitespace-pre-wrap break-words rounded-lg border px-3 py-2 text-sm leading-relaxed",
                      bubbleClasses(message),
                    )}
                  >
                    {message.body}
                  </div>
                  <div className={cn("mt-1 text-[11px] text-slate-400", outbound ? "text-right" : "text-left")}>
                    {formatTime(message.at)}
                  </div>
                </div>
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
