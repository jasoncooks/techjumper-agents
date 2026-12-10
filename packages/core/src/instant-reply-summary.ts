export interface InstantReplyCounts {
  formLeads: number;
  replied: number;
  booked: number;
  junk: number;
  hot: number;
  medianReplySeconds: number | null;
}

export function renderInstantReplySummaryLine(counts: InstantReplyCounts): string {
  const formLeads = Math.max(0, Math.round(counts.formLeads));
  const replied = Math.max(0, Math.round(counts.replied));
  const booked = Math.max(0, Math.round(counts.booked));
  const median =
    counts.medianReplySeconds === null || !Number.isFinite(counts.medianReplySeconds)
      ? null
      : Math.max(0, Math.round(counts.medianReplySeconds));
  return `${formLeads} form leads, ${replied} replied, ${booked} booked${median === null ? "" : ` (median reply ${median}s)`}`;
}
