import { writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import { renderInstantReplySummaryLine } from "@tj/core";
import { inboundEmails, tenantRepo } from "@tj/db";
import { createDb, runMigrations } from "@tj/db";
import { MockTransport } from "@tj/messaging";
import { drain } from "@tj/queue";
import { buildRouter } from "./providers.js";
import { loadEnv, requireDatabaseUrl } from "./env.js";
import { createApp } from "./app.js";
import { DefaultConnectorRuntime } from "./connectors/runtime.js";
import { findTenantBySlug } from "./simulator.js";
import { createJobHandlers } from "./engine/handlers.js";
import { ingestInboundSms } from "./engine/ingest.js";
import type { ServerDeps } from "./engine/types.js";
import { ensureForwardingConnection, ingestInboundEmail } from "./instant-reply/email-ingest.js";
import { handleEmailPoll } from "./instant-reply/poll.js";
import { countInstantReply } from "./instant-reply/summary.js";
import {
  inboundEmailSample,
  resetSimulatedInboundLeads,
  type SimulationSampleDefinition,
} from "./instant-reply/simulate.js";
import type { InboundEmail } from "@tj/connectors";

const DEFAULT_SLUG = "south-boston-electric";

const NO_PHONE_SAMPLE: SimulationSampleDefinition = {
  from: "contact@nophone.example",
  fromName: "Website Forms",
  subject: "EV charger quote",
  body: [
    "Name: Priya Shah",
    "Email: priya@example.test",
    "Message: I need a quote for an EV charger install next week.",
  ].join("\n"),
  phones: [],
  emails: ["priya@example.test"],
};

function stamp(value: Date | string): string {
  return new Date(value).toISOString();
}

function makeEmail(
  definition: SimulationSampleDefinition,
  to: string[],
  externalId: string,
): InboundEmail {
  return {
    externalId,
    threadId: `${externalId}-thread`,
    from: { email: definition.from, ...(definition.fromName ? { name: definition.fromName } : {}) },
    to,
    subject: definition.subject,
    text: definition.body,
    receivedAt: new Date(),
  };
}

async function main(): Promise<void> {
  const env = loadEnv({
    ...process.env,
    CONNECTORS_MODE: "mock",
    INFERENCE_MODE: "mock",
  });
  const { db, pool } = createDb(requireDatabaseUrl(env));
  try {
    await runMigrations(db);
    const transport = new MockTransport();
    const connectors = new DefaultConnectorRuntime(env);
    const deps: ServerDeps = {
      env,
      db,
      transport,
      router: buildRouter(env, db),
      connectors,
    };

    const slug = process.argv[2] ?? DEFAULT_SLUG;
    const tenant = await findTenantBySlug(db, slug);
    if (!tenant) throw new Error(`tenant not found: ${slug}. Run pnpm db:seed first.`);
    const repo = tenantRepo(db, tenant.id);
    const ownerMobiles = tenant.ownerMobiles ?? [];

    const lines: string[] = [];
    const record = (line: string) => {
      lines.push(line);
      console.log(line);
    };
    const printedMessages = new Set<string>();
    const printedSends = new Set<string>();

    const printMessages = (messages: Array<{ id: string; createdAt: Date; sender: string; body: string }>) => {
      for (const message of messages) {
        if (printedMessages.has(message.id)) continue;
        printedMessages.add(message.id);
        record(`[${stamp(message.createdAt)}] ${message.sender}: ${message.body}`);
      }
    };

    const printSends = (sent: Array<{ sid: string; to: string; body: string; sentAt: Date }>) => {
      for (const message of sent) {
        if (printedSends.has(message.sid)) continue;
        printedSends.add(message.sid);
        const target = ownerMobiles.includes(message.to) ? "owner" : message.to;
        record(`[${stamp(message.sentAt)}] assistant -> ${target}: ${message.body}`);
      }
    };

    const runQueue = () => drain(db, { handlers: createJobHandlers(deps), workerId: "instant-reply-simulator" });

    record(`Simulating Instant Reply for ${tenant.businessName} (${tenant.slug})`);
    record("Mode: mock connectors, mock transport, mock inference, real engine and queue.");

    const hot = inboundEmailSample("hot");
    const qualified = inboundEmailSample("qualified");
    const junk = inboundEmailSample("junk");
    const forwarded = inboundEmailSample("forwarded");

    record("Reset prior simulated form leads and inbound emails for this tenant.");
    for (const definition of [hot, qualified, junk, forwarded, NO_PHONE_SAMPLE]) {
      await resetSimulatedInboundLeads(deps, tenant.id, definition);
    }
    await repo.clearRateLimitBuckets();

    await repo.setAgent("instant-reply", { enabled: true });
    const gmail = await repo.upsertEmailConnection({
      provider: "gmail",
      status: "connected",
      accountEmail: "owner@southbostonelectric.example",
      scopes: ["gmail.readonly", "gmail.send"],
      syncState: {},
      lastSyncAt: new Date(),
    });
    const calendar = await repo.upsertCalendarConnection({
      provider: "google",
      status: "connected",
      accountEmail: "owner@southbostonelectric.example",
      scopes: [],
      settings: {},
      lastSyncAt: new Date(),
    });
    const forwarding = await ensureForwardingConnection(repo, tenant, env.INBOUND_EMAIL_DOMAIN);
    if (!connectors.seedMockEmails) throw new Error("mock connector runtime is not available");

    record(`Connected mock Gmail (${gmail.accountEmail}) and mock Google Calendar.`);
    record(`Forwarding address: ${forwarding.inboundAddress ?? "none"}`);

    const failures: string[] = [];

    // Scenario 1: hot form email
    record("");
    record("=== Scenario 1: hot form email via mock Gmail ===");
    const hotEmail = makeEmail(hot, [gmail.accountEmail ?? "owner@southbostonelectric.example"], "sim-hot-1");
    connectors.seedMockEmails(gmail.id, [hotEmail]);
    const hotSentBefore = transport.sent.length;
    await handleEmailPoll(deps, { tenantId: tenant.id, connectionId: gmail.id });
    await runQueue();
    const hotSent = transport.sent.slice(hotSentBefore);
    printSends(hotSent);
    const hotContact = await repo.findContactByPhone("+16175550131");
    const hotConversation = hotContact ? await repo.getLatestConversationForContact(hotContact.id) : null;
    if (hotConversation) printMessages(await repo.getMessages(hotConversation.id, 200));
    const hotOwnerAlert = hotSent.some(
      (message) => ownerMobiles.includes(message.to) && message.body.includes("[Hot form lead]") && message.body.includes("+16175550131"),
    );
    const hotLeadText = hotSent.some(
      (message) => message.to === "+16175550131" && /1\)/.test(message.body) && message.body.includes("Reply STOP to opt out"),
    );
    record(`Scenario 1 owner alerted: ${hotOwnerAlert ? "yes" : "no"}`);
    record(`Scenario 1 lead texted with slots: ${hotLeadText ? "yes" : "no"}`);
    if (!hotOwnerAlert || !hotLeadText) failures.push("scenario 1 did not alert the owner and text the lead");

    // Scenario 2: qualified form email, lead replies 2
    record("");
    record("=== Scenario 2: qualified form email and SMS booking ===");
    const qualifiedEmail = makeEmail(qualified, [gmail.accountEmail ?? "owner@southbostonelectric.example"], "sim-qualified-1");
    connectors.seedMockEmails(gmail.id, [qualifiedEmail]);
    const qualifiedSentBefore = transport.sent.length;
    await handleEmailPoll(deps, { tenantId: tenant.id, connectionId: gmail.id });
    await runQueue();
    const qualifiedSent = transport.sent.slice(qualifiedSentBefore);
    printSends(qualifiedSent);
    const qualifiedContact = await repo.findContactByPhone("+16175550132");
    const qualifiedConversation = qualifiedContact ? await repo.getLatestConversationForContact(qualifiedContact.id) : null;
    if (qualifiedConversation) {
      printMessages(await repo.getMessages(qualifiedConversation.id, 200));
      const slots = Array.isArray(qualifiedConversation.fields.instantReplySlots)
        ? (qualifiedConversation.fields.instantReplySlots as Array<{ label?: string }>)
        : [];
      record(`Scenario 2 offered slots: ${slots.map((slot) => slot.label ?? "slot").join(" | ") || "none"}`);
    }
    record(`[${stamp(new Date())}] lead -> business: 2`);
    const bookingSentBefore = transport.sent.length;
    await ingestInboundSms(deps, { tenant, from: "+16175550132", body: "2" });
    await runQueue();
    printSends(transport.sent.slice(bookingSentBefore));
    const qualifiedBookings = qualifiedConversation ? await repo.getBookingsByConversation(qualifiedConversation.id) : [];
    const qualifiedBooking = qualifiedBookings[0] ?? null;
    if (qualifiedConversation) printMessages(await repo.getMessages(qualifiedConversation.id, 200));
    record(
      `Scenario 2 booking: ${
        qualifiedBooking
          ? `${qualifiedBooking.status} ${qualifiedBooking.slotText} calendar_event_id=${qualifiedBooking.calendarEventId ?? "none"}`
          : "none"
      }`,
    );
    if (qualifiedBooking?.status !== "confirmed" || !qualifiedBooking.calendarEventId) {
      failures.push("scenario 2 did not end booked with a calendar_event_id");
    }

    // Scenario 3: junk
    record("");
    record("=== Scenario 3: SEO junk inquiry ===");
    const junkEmail = makeEmail(junk, [gmail.accountEmail ?? "owner@southbostonelectric.example"], "sim-junk-1");
    connectors.seedMockEmails(gmail.id, [junkEmail]);
    const junkSentBefore = transport.sent.length;
    await handleEmailPoll(deps, { tenantId: tenant.id, connectionId: gmail.id });
    await runQueue();
    const junkSent = transport.sent.slice(junkSentBefore);
    printSends(junkSent);
    const [junkRow] = await db
      .select()
      .from(inboundEmails)
      .where(and(eq(inboundEmails.tenantId, tenant.id), eq(inboundEmails.externalId, "sim-junk-1")))
      .limit(1);
    record(`Scenario 3 inbound status: ${junkRow?.status ?? "missing"}, bucket: ${junkRow?.bucket ?? "none"}, reason: ${junkRow?.reason ?? "none"}`);
    record(`Scenario 3 messages sent: ${junkSent.length}`);
    if (junkSent.length !== 0) failures.push("scenario 3 sent a message instead of ignoring the junk inquiry");

    // Scenario 4: forwarding webhook
    record("");
    record("=== Scenario 4: forwarded form email through the live inbound webhook ===");
    if (!forwarding.inboundAddress) throw new Error("forwarding address was not created");
    const server = createApp(deps).listen(0);
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const address = server.address() as AddressInfo;
    const secret = env.INBOUND_EMAIL_WEBHOOK_SECRET ? `?secret=${encodeURIComponent(env.INBOUND_EMAIL_WEBHOOK_SECRET)}` : "";
    const forwardedSentBefore = transport.sent.length;
    try {
      const response = await fetch(`http://127.0.0.1:${address.port}/inbound/email${secret}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          to: forwarding.inboundAddress,
          from: forwarded.from,
          fromName: forwarded.fromName,
          subject: forwarded.subject,
          text: forwarded.body,
          messageId: `sim-forwarded-${Date.now()}`,
        }),
      });
      record(`Scenario 4 webhook response: ${response.status}`);
      if (!response.ok) failures.push(`scenario 4 webhook returned ${response.status}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await runQueue();
    const forwardedSent = transport.sent.slice(forwardedSentBefore);
    printSends(forwardedSent);
    const forwardedContact = await repo.findContactByPhone("+16175550133");
    const forwardedConversation = forwardedContact ? await repo.getLatestConversationForContact(forwardedContact.id) : null;
    if (forwardedConversation) printMessages(await repo.getMessages(forwardedConversation.id, 200));
    const forwardedLeadText = forwardedSent.some((message) => message.to === "+16175550133");
    record(`Scenario 4 forwarded lead texted: ${forwardedLeadText ? "yes" : "no"}`);
    if (!forwardedLeadText) failures.push("scenario 4 did not text the forwarded lead");

    // Optional scenario 5: no phone, email reply
    record("");
    record("=== Scenario 5 (optional): no-phone lead replies by email ===");
    const noPhoneEmail = makeEmail(
      NO_PHONE_SAMPLE,
      [gmail.accountEmail ?? "owner@southbostonelectric.example"],
      "sim-no-phone-1",
    );
    connectors.seedMockEmails(gmail.id, [noPhoneEmail]);
    const emailSentBefore = connectors.sentEmails?.(gmail.id)?.length ?? 0;
    await handleEmailPoll(deps, { tenantId: tenant.id, connectionId: gmail.id });
    await runQueue();
    const emailReplies = (connectors.sentEmails?.(gmail.id) ?? []).slice(emailSentBefore);
    for (const reply of emailReplies) {
      record(`[${stamp(reply.sentAt)}] assistant -> ${reply.to} by email: ${reply.subject}`);
      record(reply.text);
    }
    record(`Scenario 5 email replies: ${emailReplies.length}`);

    const counts = await countInstantReply(
      db,
      tenant.id,
      new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      new Date(Date.now() + 24 * 60 * 60 * 1000),
    );
    const summaryLine = renderInstantReplySummaryLine(counts);
    record("");
    record(`Summary: ${summaryLine}`);

    if (env.SIM_OUT) {
      writeFileSync(env.SIM_OUT, lines.join("\n"), "utf8");
      console.log(`Transcript written to ${env.SIM_OUT}`);
    }

    if (failures.length > 0) throw new Error(failures.join("; "));
    void calendar;
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
