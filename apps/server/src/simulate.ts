import { writeFileSync } from "node:fs";
import { createDb, runMigrations, tenantRepo } from "@tj/db";
import { MockTransport } from "@tj/messaging";
import { buildRouter } from "./providers.js";
import { loadEnv, requireDatabaseUrl } from "./env.js";
import { findTenantBySlug, modelCallSummary, runSimulation } from "./simulator.js";
import type { ServerDeps } from "./engine/types.js";

const LEAD_PHONE = "+16175550123";

function stamp(value: Date | string): string {
  return new Date(value).toISOString();
}

async function main(): Promise<void> {
  const env = loadEnv();
  const { db, pool } = createDb(requireDatabaseUrl(env));
  try {
    await runMigrations(db);
    const transport = new MockTransport();
    const deps: ServerDeps = {
      env,
      db,
      transport,
      router: buildRouter(env, db),
    };

    const slug = process.argv[2] ?? "south-boston-electric";
    const tenant = await findTenantBySlug(db, slug);
    if (!tenant) throw new Error(`tenant not found: ${slug}. Run pnpm db:seed first.`);

    const lines: string[] = [];
    const printed = new Set<string>();
    const printNew = (transcript: Array<{ id: string; at: Date | string; sender: string; body: string }>) => {
      for (const message of transcript) {
        if (printed.has(message.id)) continue;
        printed.add(message.id);
        const line = `[${stamp(message.at)}] ${message.sender}: ${message.body}`;
        lines.push(line);
        console.log(line);
      }
    };

    console.log(`Simulating ${tenant.businessName} (${tenant.slug})`);
    const steps = [
      { kind: "missed_call" as const, phone: LEAD_PHONE, body: undefined },
      { kind: "sms" as const, phone: LEAD_PHONE, body: "Hi, my outlet in the kitchen is sparking" },
      { kind: "sms" as const, phone: LEAD_PHONE, body: "I'm Dana, 123 Dorchester St, South Boston" },
      { kind: "sms" as const, phone: LEAD_PHONE, body: "it's pretty urgent, today if possible" },
      { kind: "sms" as const, phone: LEAD_PHONE, body: "tomorrow at 9am works" },
    ];

    let leadConversationId: string | null = null;
    for (const step of steps) {
      const result = await runSimulation(deps, { tenantSlug: slug, kind: step.kind, phone: step.phone, body: step.body });
      if (result.conversationId) leadConversationId = result.conversationId;
      printNew(result.transcript);
    }

    const ownerPhone = tenant.ownerMobiles[0] ?? "+16175550191";
    for (const ownerMessage of ["closed Friday", "YES"]) {
      const sentBefore = transport.sent.length;
      console.log(`[${stamp(new Date())}] owner -> business: ${ownerMessage}`);
      lines.push(`[${stamp(new Date())}] owner -> business: ${ownerMessage}`);
      await runSimulation(deps, { tenantSlug: slug, kind: "sms", phone: ownerPhone, body: ownerMessage, owner: true });
      const newSends = transport.sent.slice(sentBefore);
      for (const sent of newSends) {
        const line = `[${stamp(sent.sentAt)}] assistant -> owner: ${sent.body}`;
        lines.push(line);
        console.log(line);
      }
    }

    const repo = tenantRepo(db, tenant.id);
    let conversation = leadConversationId ? await repo.getConversation(leadConversationId) : null;
    if (!conversation) {
      const contact = await repo.findContactByPhone(LEAD_PHONE);
      if (contact) {
        const conversations = await repo.listConversations(20);
        conversation = conversations.find((row) => row.contactId === contact.id) ?? null;
      }
    }
    const bookingRows = conversation ? await repo.getBookingsByConversation(conversation.id) : [];
    const booking = bookingRows[0] ?? null;
    const summary = await modelCallSummary(db, tenant.id);

    console.log("");
    console.log(`Final conversation status: ${conversation?.status ?? "none"}`);
    console.log(`Booking: ${booking ? `${booking.status} ${booking.slotText} (${booking.bookingLink ?? "no link"})` : "none"}`);
    console.log("Model calls:");
    for (const row of summary) {
      console.log(
        `  ${row.provider}: ${row.calls} calls, ${row.inputTokens} in / ${row.outputTokens} out tokens, $${row.costUsd.toFixed(6)}`,
      );
    }

    lines.push("");
    lines.push(`Final conversation status: ${conversation?.status ?? "none"}`);
    lines.push(`Booking: ${booking ? `${booking.status} ${booking.slotText} (${booking.bookingLink ?? "no link"})` : "none"}`);
    lines.push("Model calls:");
    for (const row of summary) {
      lines.push(
        `  ${row.provider}: ${row.calls} calls, ${row.inputTokens} in / ${row.outputTokens} out tokens, $${row.costUsd.toFixed(6)}`,
      );
    }

    if (env.SIM_OUT) {
      writeFileSync(env.SIM_OUT, lines.join("\n"), "utf8");
      console.log(`Transcript written to ${env.SIM_OUT}`);
    }

    if (conversation?.status !== "booked" || !booking) {
      throw new Error("simulation did not end in a booked conversation with a booking row");
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
