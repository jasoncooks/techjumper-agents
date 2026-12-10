import { humanize } from "./ui";

export interface StatusChip {
  label: string;
  tone: string;
}

export function bookingStatusChip(status: string): StatusChip {
  const label =
    status === "pending"
      ? "Booking pending"
      : status === "confirmed" || status === "booked"
        ? "Booking confirmed"
        : status === "cancelled"
          ? "Booking cancelled"
          : `Booking ${humanize(status)}`;
  return { label, tone: status };
}

export function conversationChannelChip(channel: "sms" | "email" | null | undefined): StatusChip {
  return channel === "email" ? { label: "Email", tone: "info" } : { label: "SMS", tone: "stub" };
}

export function conversationSourceChip(source: string | null | undefined): StatusChip | null {
  if (!source) return null;
  if (source === "form") return { label: "Form", tone: "active" };
  return { label: humanize(source), tone: "stub" };
}

export function connectionStatusChip(status: string): StatusChip {
  const tone =
    status === "connected"
      ? "live"
      : status === "error"
        ? "error"
        : status === "pending"
          ? "pending"
          : "paused";
  return { label: humanize(status), tone };
}

/**
 * The conversation status is the primary chip. A booking chip is added only
 * when it tells the admin something the conversation status does not, such as
 * a cancellation. A pending or confirmed booking on a booked conversation is
 * already covered by "Booked".
 */
export function conversationStatusChips(
  conversationStatus: string,
  bookingStatus: string | null | undefined,
): StatusChip[] {
  const chips: StatusChip[] = [{ label: humanize(conversationStatus), tone: conversationStatus }];
  if (!bookingStatus) return chips;

  const bookingCoveredByConversation =
    conversationStatus === "booked" &&
    (bookingStatus === "pending" || bookingStatus === "confirmed" || bookingStatus === "booked");
  const sameStatus = bookingStatus === conversationStatus;

  if (!bookingCoveredByConversation && !sameStatus) {
    chips.push(bookingStatusChip(bookingStatus));
  }

  return chips;
}
