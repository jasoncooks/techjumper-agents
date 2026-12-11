import { sql } from "drizzle-orm";
import type { InstantReplyCounts } from "@tj/core";
import type { Database } from "@tj/db";

export async function countInstantReply(
  db: Database,
  tenantId: string,
  from: Date,
  to: Date,
): Promise<InstantReplyCounts> {
  const result = await db.execute<{
    form_leads: number;
    replied: number;
    booked: number;
    junk: number;
    hot: number;
    median_reply_seconds: number | null;
  }>(sql`
    with leads as (
      select * from inbound_emails
      where tenant_id = ${tenantId}
        and received_at >= ${from}
        and received_at < ${to}
        and status <> 'duplicate'
    ),
    replies as (
      select l.id,
        extract(epoch from (
          (
            select min(m.created_at)
            from messages m
            where m.tenant_id = l.tenant_id
              and m.conversation_id = l.conversation_id
              and m.direction = 'outbound'
              and m.created_at >= l.received_at
          ) - l.received_at
        ))::double precision as reply_seconds
      from leads l
      where l.conversation_id is not null
    )
    select
      (select count(*)::int from leads) as form_leads,
      (select count(*)::int from replies where reply_seconds is not null) as replied,
      (select count(distinct l.conversation_id)::int
        from leads l
        join bookings b on b.tenant_id = l.tenant_id and b.conversation_id = l.conversation_id
        where l.conversation_id is not null and b.status <> 'cancelled') as booked,
      (select count(*)::int from leads where bucket = 'junk') as junk,
      (select count(*)::int from leads where bucket = 'hot') as hot,
      (select percentile_cont(0.5) within group (order by reply_seconds)
        from replies where reply_seconds is not null) as median_reply_seconds
  `);
  const row = result.rows[0];
  return {
    formLeads: Number(row?.form_leads ?? 0),
    replied: Number(row?.replied ?? 0),
    booked: Number(row?.booked ?? 0),
    junk: Number(row?.junk ?? 0),
    hot: Number(row?.hot ?? 0),
    medianReplySeconds: row?.median_reply_seconds === null || row?.median_reply_seconds === undefined
      ? null
      : Number(row.median_reply_seconds),
  };
}
