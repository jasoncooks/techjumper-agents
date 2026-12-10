import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeTestDb } from "@tj/db/testing";
import { setupServerTest } from "./helpers.js";
import { ingestInboundSms } from "../engine/ingest.js";
import { ensureForwardingConnection, ingestInboundEmail } from "../instant-reply/email-ingest.js";
import { handleEmailPoll } from "../instant-reply/poll.js";
import type { InboundEmail } from "@tj/connectors";

after(async () => {
  await closeTestDb();
});

function fixtureEmail(overrides: Partial<InboundEmail> & { text: string; subject?: string }): InboundEmail {
  return {
    externalId: overrides.externalId ?? `email-${Math.random().toString(36).slice(2, 10)}`,
    threadId: overrides.threadId ?? `thread-${Math.random().toString(36).slice(2, 10)}`,
    from: overrides.from ?? { email: "dana@example.test", name: "Dana" },
    to: overrides.to ?? ["inbox@business.test"],
    subject: overrides.subject ?? "New form submission",
    text: overrides.text,
    receivedAt: overrides.receivedAt ?? new Date(),
    ...(overrides.messageIdHeader ? { messageIdHeader: overrides.messageIdHeader } : {}),
  };
}

async function enableInstantReply(repo: any) {
  await repo.setAgent("instant-reply", { enabled: true, settings: {} });
}

async function connectGmail(repo: any) {
  return repo.upsertEmailConnection({
    provider: "gmail",
    status: "connected",
    accountEmail: "owner@business.test",
    scopes: ["gmail.readonly", "gmail.send"],
    syncState: {},
    lastSyncAt: new Date(),
  });
}

async function connectCalendar(repo: any) {
  return repo.upsertCalendarConnection({
    provider: "google",
    status: "connected",
    accountEmail: "owner@business.test",
    scopes: [],
    settings: {},
    lastSyncAt: new Date(),
  });
}

async function pollGmail(
  deps: Awaited<ReturnType<typeof setupServerTest>>["deps"],
  tenantId: string,
  connectionId: string,
) {
  await handleEmailPoll(deps, { tenantId, connectionId });
}

test("hot form lead pages the owner and texts the lead real slots", async () => {
  const { deps, transport, drain, connectors, tenant } = await setupServerTest();
  const fixture = await tenant({ businessName: "South Boston Electric" });
  await enableInstantReply(fixture.repo);
  const gmail = await connectGmail(fixture.repo);
  await connectCalendar(fixture.repo);
  connectors.seedMockEmails(gmail.id, [
    fixtureEmail({
      from: { email: "wordpress@southbostonelectric.example" },
      subject: "New form submission",
      text: "Name: Dana Ruiz\nPhone: (617) 555-0131\nEmail: dana@example.test\nMessage: Half the house has no power and we need someone today",
    }),
  ]);
  await pollGmail(deps, fixture.tenant.id, gmail.id);
  await drain();

  const leadMessages = transport.sent.filter((message) => message.to === "+16175550131");
  assert.equal(leadMessages.length, 1);
  assert.match(leadMessages[0]?.body ?? "", /South Boston Electric/);
  assert.match(leadMessages[0]?.body ?? "", /1\)/);
  assert.match(leadMessages[0]?.body ?? "", /Reply STOP to opt out/);
  const ownerMessages = transport.sent.filter((message) => message.to === fixture.tenant.ownerMobiles[0]);
  assert.ok(ownerMessages.some((message) => message.body.includes("[Hot form lead]")));
  assert.ok(ownerMessages.some((message) => message.body.includes("take over +16175550131")));
});

test("qualified lead replies by SMS with 2 and the calendar event is created", async () => {
  const { deps, transport, drain, connectors, tenant } = await setupServerTest();
  const fixture = await tenant();
  await enableInstantReply(fixture.repo);
  const gmail = await connectGmail(fixture.repo);
  await connectCalendar(fixture.repo);
  connectors.seedMockEmails(gmail.id, [
    fixtureEmail({
      text: "Name: Dana Ruiz\nPhone: (617) 555-0131\nEmail: dana@example.test\nMessage: I need a quote for an EV charger install next week",
    }),
  ]);
  await pollGmail(deps, fixture.tenant.id, gmail.id);
  await drain();

  const contact = await fixture.repo.findContactByPhone("+16175550131");
  assert.ok(contact);
  const conversation = await fixture.repo.getLatestConversationForContact(contact.id);
  assert.ok(conversation);
  const slots = conversation.fields.instantReplySlots as Array<{ start: string; label: string }>;
  assert.ok(slots.length >= 2);

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: "+16175550131", body: "2" });
  await drain();

  const bookings = await fixture.repo.getBookingsByConversation(conversation.id);
  assert.equal(bookings.length, 1);
  assert.equal(bookings[0]?.status, "confirmed");
  assert.ok(bookings[0]?.calendarEventId);
  assert.equal(bookings[0]?.slotText, slots[1]?.label);
  const confirmation = transport.sent.filter((message) => message.to === "+16175550131").at(-1);
  assert.match(confirmation?.body ?? "", /booked for/i);
  const ownerMessages = transport.sent.filter((message) => message.to === fixture.tenant.ownerMobiles[0]);
  assert.ok(ownerMessages.some((message) => message.body.includes("[Booking]")));
});

test("junk is ignored, logged, and never sends a message", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant();
  await enableInstantReply(fixture.repo);
  const forwarding = await ensureForwardingConnection(fixture.repo, fixture.tenant, "inbound.test");
  const stored = await ingestInboundEmail(deps, fixture.tenant, forwarding, fixtureEmail({
    from: { email: "seo@agency.example" },
    subject: "Rank higher on Google",
    text: "We offer SEO, backlinks, and guest posts for local businesses. Book a call today.",
  }));
  await drain();
  assert.equal(transport.sent.length, 0);
  const row = await fixture.repo.getInboundEmail(stored.row.id);
  assert.equal(row?.status, "ignored");
  assert.equal(row?.bucket, "junk");
});

test("unclear asks one question only and does not ask again", async () => {
  const { deps, drain, connectors, tenant } = await setupServerTest();
  const fixture = await tenant();
  await enableInstantReply(fixture.repo);
  const gmail = await connectGmail(fixture.repo);
  connectors.seedMockEmails(gmail.id, [
    fixtureEmail({ from: { email: "dana@example.test" }, subject: "Hello", text: "Hi there" }),
  ]);
  await pollGmail(deps, fixture.tenant.id, gmail.id);
  await drain();
  assert.equal(connectors.sentEmails(gmail.id).length, 1);
  assert.match(connectors.sentEmails(gmail.id)[0]?.text ?? "", /What service do you need/);

  connectors.seedMockEmails(gmail.id, [
    fixtureEmail({ from: { email: "dana@example.test" }, subject: "Re: Hello", text: "Hello again" }),
  ]);
  await pollGmail(deps, fixture.tenant.id, gmail.id);
  await drain();
  assert.equal(connectors.sentEmails(gmail.id).length, 1);
});

test("no phone with a send-capable connection answers by email", async () => {
  const { deps, drain, connectors, tenant } = await setupServerTest();
  const fixture = await tenant();
  await enableInstantReply(fixture.repo);
  const gmail = await connectGmail(fixture.repo);
  await connectCalendar(fixture.repo);
  connectors.seedMockEmails(gmail.id, [
    fixtureEmail({
      from: { email: "dana@example.test" },
      text: "Name: Dana\nEmail: dana@example.test\nMessage: I need a quote for an EV charger install next week",
    }),
  ]);
  await pollGmail(deps, fixture.tenant.id, gmail.id);
  await drain();
  const sent = connectors.sentEmails(gmail.id);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.to, "dana@example.test");
  assert.match(sent[0]?.text ?? "", /Test Electric/);
  assert.match(sent[0]?.text ?? "", /Open times/);
});

test("no phone on a forwarding-only connection alerts the owner instead", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant();
  await enableInstantReply(fixture.repo);
  const forwarding = await ensureForwardingConnection(fixture.repo, fixture.tenant, "inbound.test");
  const stored = await ingestInboundEmail(deps, fixture.tenant, forwarding, fixtureEmail({
    from: { email: "dana@example.test" },
    text: "Name: Dana\nEmail: dana@example.test\nMessage: I need a quote for an EV charger install next week",
  }));
  await drain();
  const ownerMessages = transport.sent.filter((message) => message.to === fixture.tenant.ownerMobiles[0]);
  assert.ok(ownerMessages.some((message) => message.body.includes("[Form lead]")));
  const row = await fixture.repo.getInboundEmail(stored.row.id);
  assert.equal(row?.status, "processed");
  assert.equal(row?.reason, "forwarding_no_phone");
});

test("opted-out phones get nothing", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant();
  await enableInstantReply(fixture.repo);
  const contact = await fixture.repo.upsertContact({ phone: "+16175550131", email: "dana@example.test", source: "form" });
  await fixture.repo.updateContact(contact.id, { optedOut: true });
  const forwarding = await ensureForwardingConnection(fixture.repo, fixture.tenant, "inbound.test");
  await ingestInboundEmail(deps, fixture.tenant, forwarding, fixtureEmail({
    text: "Name: Dana\nPhone: (617) 555-0131\nEmail: dana@example.test\nMessage: I need an outlet fixed today",
  }));
  await drain();
  assert.equal(transport.sent.filter((message) => message.to === "+16175550131").length, 0);
});

test("quiet hours defer a non-lead-initiated instant reply", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant({ configOverrides: { quietHours: { start: "00:00", end: "23:59", allowLeadInitiated: false } } });
  await enableInstantReply(fixture.repo);
  const forwarding = await ensureForwardingConnection(fixture.repo, fixture.tenant, "inbound.test");
  await ingestInboundEmail(deps, fixture.tenant, forwarding, fixtureEmail({
    text: "Name: Dana\nPhone: (617) 555-0131\nMessage: I need a quote for an EV charger install next week",
  }));
  await drain();
  assert.equal(transport.sent.filter((message) => message.to === "+16175550131").length, 0);
});

test("disabled instant reply ignores the email", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant();
  const forwarding = await ensureForwardingConnection(fixture.repo, fixture.tenant, "inbound.test");
  const stored = await ingestInboundEmail(deps, fixture.tenant, forwarding, fixtureEmail({
    text: "Name: Dana\nPhone: (617) 555-0131\nMessage: I need an outlet fixed today",
  }));
  await drain();
  assert.equal(transport.sent.length, 0);
  const row = await fixture.repo.getInboundEmail(stored.row.id);
  assert.equal(row?.status, "ignored");
  assert.equal(row?.reason, "instant_reply_disabled");
});

test("a slot taken between the offer and the reply is re-offered", async () => {
  const { deps, transport, drain, connectors, tenant } = await setupServerTest();
  const fixture = await tenant();
  await enableInstantReply(fixture.repo);
  const gmail = await connectGmail(fixture.repo);
  const calendar = await connectCalendar(fixture.repo);
  connectors.seedMockEmails(gmail.id, [
    fixtureEmail({
      text: "Name: Dana\nPhone: (617) 555-0131\nMessage: I need a quote for an EV charger install next week",
    }),
  ]);
  await pollGmail(deps, fixture.tenant.id, gmail.id);
  await drain();
  const contact = await fixture.repo.findContactByPhone("+16175550131");
  const conversation = await fixture.repo.getLatestConversationForContact(contact!.id);
  const slots = conversation!.fields.instantReplySlots as Array<{ start: string; end: string; label: string }>;
  const chosen = slots[1]!;
  connectors.seedMockCalendarBusy(calendar.id, [{ start: new Date(chosen.start), end: new Date(chosen.end) }]);

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: "+16175550131", body: "2" });
  await drain();

  const bookings = await fixture.repo.getBookingsByConversation(conversation!.id);
  assert.equal(bookings.length, 0);
  const last = transport.sent.filter((message) => message.to === "+16175550131").at(-1);
  assert.match(last?.body ?? "", /just taken/i);
});
