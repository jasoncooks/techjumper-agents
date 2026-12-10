import { writeFileSync } from "node:fs";
import { createDb, runMigrations, tenantRepo } from "@tj/db";
import { MockTransport } from "@tj/messaging";
import { buildRouter } from "./providers.js";
import { loadEnv, requireDatabaseUrl } from "./env.js";
import { findTenantBySlug, modelCallSummary, runSimulation } from "./simulator.js";
import type { ServerDeps } from "./engine/types.js";

const MAIN_PHONE = "+16175550123";
const EMERGENCY_PHONE = "+16175550124";

function stamp(value: Date | string): string {
  return new Date(value).toISOString();
}

async function loadConversationState(
  repo: ReturnType<typeof tenantRepo>,
  conversationId: string | null,
  phone: string,
) {
  let conversation = conversationId ? await repo.getConversation(conversationId) : null;
  if (!conversation) {
    const contact = await repo.findContactByPhone(phone);
    if (contact) {
      const conversations = await repo.listConversations(20);
      conversation = conversations.find((row) => row.contactId === contact.id) ?? null;
    }
  }
  const bookingRows = conversation ? await repo.getBookingsByConversation(conversation.id) : [];
  return { conversation, booking: bookingRows[0] ?? null };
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

    const repo = tenantRepo(db, tenant.id);
    for (const phone of [MAIN_PHONE, EMERGENCY_PHONE]) {
      await repo.deleteContactByPhone(phone);
    }
    await repo.clearRateLimitBuckets();
    await repo.clearModelCalls();

    const providers = deps.router.providerNames();
    const isMockOnly = providers.length === 1 && providers[0] === "mock";
    const inferenceMode = env.INFERENCE_MODE === "mock" || isMockOnly ? "mock" : `live (${providers.join(", ")})`;

    const lines: string[] = [];
    const printedMessages = new Set<string>();
    const printedSends = new Set<string>();
    const ownerMobiles = tenant.ownerMobiles;

    const record = (line: string) => {
      lines.push(line);
      console.log(line);
    };

    const printNew = (transcript: Array<{ id: string; at: Date | string; sender: string; body: string }>) => {
      for (const message of transcript) {
        if (printedMessages.has(message.id)) continue;
        printedMessages.add(message.id);
        record(`[${stamp(message.at)}] ${message.sender}: ${message.body}`);
      }
    };

    const printOwnerSends = (sentBefore: number) => {
      for (const sent of transport.sent.slice(sentBefore)) {
        if (!ownerMobiles.includes(sent.to)) continue;
        if (printedSends.has(sent.sid)) continue;
        printedSends.add(sent.sid);
        record(`[${stamp(sent.sentAt)}] assistant -> owner: ${sent.body}`);
      }
    };

    record(`Simulating ${tenant.businessName} (${tenant.slug})`);
    record(`Inference mode: ${inferenceMode}`);
    record("Reset prior simulated caller data for this tenant.");

    record("");
    record("=== Scenario 1: normal service request ===");
    const mainSteps = [
      { kind: "missed_call" as const, phone: MAIN_PHONE, body: undefined },
      { kind: "sms" as const, phone: MAIN_PHONE, body: "Hi, two outlets in my kitchen stopped working" },
      { kind: "sms" as const, phone: MAIN_PHONE, body: "I'm Dana, 123 Dorchester St, South Boston" },
      { kind: "sms" as const, phone: MAIN_PHONE, body: "it's pretty urgent, today if possible" },
      { kind: "sms" as const, phone: MAIN_PHONE, body: "tomorrow at 9am works" },
    ];

    let mainConversationId: string | null = null;
    for (const step of mainSteps) {
      const sentBefore = transport.sent.length;
      const result = await runSimulation(deps, { tenantSlug: slug, kind: step.kind, phone: step.phone, body: step.body });
      if (result.conversationId) mainConversationId = result.conversationId;
      printNew(result.transcript);
      printOwnerSends(sentBefore);
    }

    const ownerPhone = tenant.ownerMobiles[0] ?? "+16175550191";
    for (const ownerMessage of ["closed Friday", "YES"]) {
      const sentBefore = transport.sent.length;
      record(`[${stamp(new Date())}] owner -> business: ${ownerMessage}`);
      await runSimulation(deps, { tenantSlug: slug, kind: "sms", phone: ownerPhone, body: ownerMessage, owner: true });
      printOwnerSends(sentBefore);
    }

    const mainState = await loadConversationState(repo, mainConversationId, MAIN_PHONE);
    record("");
    record(`Scenario 1 final conversation status: ${mainState.conversation?.status ?? "none"}`);
    record(
      `Scenario 1 booking: ${
        mainState.booking
          ? `${mainState.booking.status} ${mainState.booking.slotText} (${mainState.booking.bookingLink ?? "no link"})`
          : "none"
      }`,
    );

    record("");
    record("=== Scenario 2: emergency ===");
    let emergencyConversationId: string | null = null;
    const emergencySentBefore = transport.sent.length;
    const emergency = await runSimulation(deps, {
      tenantSlug: slug,
      kind: "sms",
      phone: EMERGENCY_PHONE,
      body: "my panel is sparking and smells like burning",
    });
    emergencyConversationId = emergency.conversationId;
    printNew(emergency.transcript);
    printOwnerSends(emergencySentBefore);

    const emergencyState = await loadConversationState(repo, emergencyConversationId, EMERGENCY_PHONE);
    record("");
    record(`Scenario 2 final conversation status: ${emergencyState.conversation?.status ?? "none"}`);
    record(
      `Scenario 2 booking: ${
        emergencyState.booking
          ? `${emergencyState.booking.status} ${emergencyState.booking.slotText} (${emergencyState.booking.bookingLink ?? "no link"})`
          : "none"
      }`,
    );

    const summary = await modelCallSummary(db, tenant.id);
    record("");
    record("Model calls:");
    for (const row of summary) {
      record(
        `  ${row.provider}: ${row.calls} calls, ${row.inputTokens} in / ${row.outputTokens} out tokens, $${row.costUsd.toFixed(6)}`,
      );
    }

    if (env.SIM_OUT) {
      writeFileSync(env.SIM_OUT, lines.join("\n"), "utf8");
      console.log(`Transcript written to ${env.SIM_OUT}`);
    }

    const failures: string[] = [];
    if (mainState.conversation?.status !== "booked" || !mainState.booking) {
      failures.push("scenario 1 did not end in a booked conversation with a booking row");
    }
    if (emergencyState.conversation?.status !== "handoff") {
      failures.push("scenario 2 did not end in a handoff conversation");
    }
    if (failures.length > 0) throw new Error(failures.join("; "));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
