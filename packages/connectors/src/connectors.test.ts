import test from "node:test";
import assert from "node:assert/strict";
import {
  CalendlyCalendarSource,
  GmailEmailSource,
  MockCalendarSource,
  MockEmailSource,
  buildGmailListUrl,
  buildGmailRawMessage,
  buildGraphCalendarViewUrl,
  buildGraphMessagesUrl,
  buildZohoMessagesUrl,
  decodeBase64Url,
  decryptSecret,
  encryptSecret,
  fixtureForProvider,
  formatSlotLabel,
  generateOpenSlots,
  mapGmailMessage,
  mapGraphMessage,
  mapZohoMessage,
  parseCalendlyAvailableTimes,
  parseGenericInbound,
  parseGoogleFreeBusy,
  parseGraphCalendarView,
  parseMailgunInbound,
  parsePostmarkInbound,
  parseRawMime,
  signConnectToken,
  signOAuthState,
  verifyConnectToken,
  verifyOAuthState,
  type EmailProvider,
} from "./index.js";

test("token encryption round trips, detects tampering, and needs the right key", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  const other = Buffer.alloc(32, 9).toString("base64");
  const encrypted = encryptSecret("refresh-token-value", key);
  assert.match(encrypted, /^v1:/);
  assert.equal(decryptSecret(encrypted, key), "refresh-token-value");
  const different = encryptSecret("refresh-token-value", key);
  assert.notEqual(different, encrypted);

  const parts = encrypted.split(":");
  const tampered = [parts[0], parts[1], parts[2], Buffer.from("hacked").toString("base64")].join(":");
  assert.throws(() => decryptSecret(tampered, key));
  assert.throws(() => decryptSecret(encrypted, other));
});

test("production requires an encryption key", () => {
  const original = process.env.NODE_ENV;
  const originalKey = process.env.CREDENTIALS_ENCRYPTION_KEY;
  process.env.NODE_ENV = "production";
  delete process.env.CREDENTIALS_ENCRYPTION_KEY;
  try {
    assert.throws(() => encryptSecret("value"));
  } finally {
    process.env.NODE_ENV = original;
    if (originalKey === undefined) delete process.env.CREDENTIALS_ENCRYPTION_KEY;
    else process.env.CREDENTIALS_ENCRYPTION_KEY = originalKey;
  }
});

test("connect tokens verify, expire, reject tampering, wrong tenants, and version bumps", () => {
  const secret = "test-secret";
  const now = Date.UTC(2026, 0, 5);
  const signed = signConnectToken({ secret, tenantId: "tenant-a", version: 2, ttlHours: 1, now });
  const verified = verifyConnectToken(signed.token, { secret, now, expectedTenantId: "tenant-a", currentVersion: 2 });
  assert.equal(verified.ok, true);
  assert.equal(verifyConnectToken(signed.token, { secret, now: now + 2 * 60 * 60 * 1000 }).ok, false);
  assert.equal(verifyConnectToken(`${signed.token}x`, { secret, now }).ok, false);
  assert.equal(verifyConnectToken(signed.token, { secret, now, expectedTenantId: "tenant-b" }).ok, false);
  assert.equal(verifyConnectToken(signed.token, { secret, now, currentVersion: 3 }).ok, false);
});

test("OAuth state verifies and rejects tampering", () => {
  const secret = "state-secret";
  const { state } = signOAuthState({
    secret,
    tenantId: "tenant-a",
    provider: "google",
    purpose: "email",
    version: 0,
    codeVerifier: "verifier",
    returnToken: "connect-token",
  });
  const verified = verifyOAuthState(state, { secret });
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.payload.provider, "google");
    assert.equal(verified.payload.codeVerifier, "verifier");
  }
  assert.equal(verifyOAuthState(`${state}x`, { secret }).ok, false);
});

test("every email provider mock returns fixtures and records sends", async () => {
  const providers: EmailProvider[] = ["gmail", "outlook", "yahoo", "aol", "zoho", "icloud"];
  for (const provider of providers) {
    const source = new MockEmailSource({ provider, fixtures: [fixtureForProvider(provider)] });
    const result = await source.fetchNew({});
    assert.equal(result.emails.length, 1);
    assert.equal(result.emails[0]?.from.email, `lead0@example.test`);
    assert.equal(source.capabilities.send, true);
    const sent = await source.sendReply?.({ to: "lead@example.test", subject: "Re", text: "hello" });
    assert.ok(sent?.id);
    assert.equal(source.sent.length, 1);
  }
  const forwarding = new MockEmailSource({ provider: "forwarding", fixtures: [] });
  assert.equal(forwarding.capabilities.send, false);
});

test("forwarding adapters parse generic, Postmark, Mailgun, and raw MIME", async () => {
  const generic = parseGenericInbound({
    to: "leads-a@inbound.test",
    from: "noreply@wordpress.example",
    replyTo: "dana@example.test",
    subject: "New form",
    text: "Name: Dana\nPhone: (617) 555-0131\nMessage: No power today",
    messageId: "<generic-1@example.test>",
  });
  assert.equal(generic.to[0], "leads-a@inbound.test");
  assert.equal(generic.replyTo, "dana@example.test");

  const postmark = parsePostmarkInbound({
    To: "Leads <leads-b@inbound.test>",
    From: "dana@example.test",
    FromName: "Dana",
    Subject: "Question",
    TextBody: "My outlet is dead",
    MessageID: "postmark-1",
    Headers: [{ Name: "Reply-To", Value: "dana@example.test" }],
  });
  assert.equal(postmark.from.email, "dana@example.test");
  assert.equal(postmark.from.name, "Dana");
  assert.equal(postmark.to[0], "leads-b@inbound.test");

  const mailgun = parseMailgunInbound({
    recipient: "leads-c@inbound.test",
    sender: "dana@example.test",
    from: "Dana <dana@example.test>",
    subject: "Quote",
    "body-plain": "Please call me",
    "Message-Id": "<mailgun-1@example.test>",
  });
  assert.equal(mailgun.from.email, "dana@example.test");
  assert.equal(mailgun.text, "Please call me");

  const raw = [
    "From: Dana <dana@example.test>",
    "To: leads-d@inbound.test",
    "Subject: Raw inquiry",
    "Message-ID: <raw-1@example.test>",
    "Date: Mon, 05 Jan 2026 12:00:00 +0000",
    "",
    "My panel is making a noise.",
  ].join("\r\n");
  const parsed = await parseRawMime(raw);
  assert.equal(parsed.from.email, "dana@example.test");
  assert.equal(parsed.to[0], "leads-d@inbound.test");
  assert.match(parsed.text, /panel/);
});

test("live email adapters build requests and map recorded responses without network", () => {
  const listUrl = buildGmailListUrl({ query: "in:inbox newer_than:2d -from:me", maxResults: 10 });
  assert.match(listUrl, /users\/me\/messages/);
  assert.match(listUrl, /maxResults=10/);

  const body = Buffer.from("Hello from Gmail").toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
  const gmail = mapGmailMessage({
    id: "g1",
    threadId: "t1",
    internalDate: String(Date.UTC(2026, 0, 5, 12)),
    payload: {
      headers: [
        { name: "From", value: "Dana <dana@example.test>" },
        { name: "To", value: "owner@example.test" },
        { name: "Subject", value: "Help" },
      ],
      parts: [{ mimeType: "text/plain", body: { data: body } }],
    },
  });
  assert.equal(decodeBase64Url(body), "Hello from Gmail");
  assert.equal(gmail.from.email, "dana@example.test");
  assert.equal(gmail.text, "Hello from Gmail");
  assert.match(buildGmailRawMessage({ to: "a@b.test", subject: "Re", text: "hi" }), /^[A-Za-z0-9_-]+$/);

  const graphUrl = buildGraphMessagesUrl({ since: new Date("2026-01-05T12:00:00Z") });
  assert.match(graphUrl, /mailFolders\/inbox\/messages/);
  const graph = mapGraphMessage({
    id: "m1",
    conversationId: "c1",
    from: { emailAddress: { address: "dana@example.test", name: "Dana" } },
    toRecipients: [{ emailAddress: { address: "owner@example.test" } }],
    subject: "Graph",
    body: { content: "Line one", contentType: "text" },
    receivedDateTime: "2026-01-05T12:00:00Z",
  });
  assert.equal(graph.from.email, "dana@example.test");
  assert.equal(graph.text, "Line one");

  const zohoUrl = buildZohoMessagesUrl({ accountId: "acct" });
  assert.match(zohoUrl, /accounts\/acct\/messages\/view/);
  const zoho = mapZohoMessage(
    { messageId: "z1", fromAddress: "dana@example.test", toAddress: "owner@example.test", subject: "Zoho", receivedTime: "1767614400000" },
    "<p>Zoho body</p>",
  );
  assert.equal(zoho.text, "Zoho body");
});

test("calendar slots respect hours, closed dates, busy blocks, and lead time", () => {
  const hours = {
    mon: { open: "08:00", close: "17:00" },
    tue: { open: "08:00", close: "17:00" },
    wed: { open: "08:00", close: "17:00" },
    thu: { open: "08:00", close: "17:00" },
    fri: { open: "08:00", close: "17:00" },
    sat: { open: "08:00", close: "17:00" },
    sun: { open: "08:00", close: "17:00" },
  };
  const now = new Date("2026-01-05T12:00:00Z");
  const slots = generateOpenSlots({
    from: now,
    to: new Date("2026-01-08T00:00:00Z"),
    slotMinutes: 60,
    timezone: "UTC",
    hours: hours as never,
    closedDates: ["2026-01-06"],
    max: 5,
    now,
    minLeadMinutes: 120,
    busy: [{ start: new Date("2026-01-05T14:00:00Z"), end: new Date("2026-01-05T15:00:00Z") }],
  });
  assert.ok(slots.length > 0);
  assert.equal(slots[0]?.start.toISOString(), "2026-01-05T15:00:00.000Z");
  assert.equal(slots.some((slot) => slot.start.toISOString().startsWith("2026-01-06")), false);
  assert.equal(slots.some((slot) => slot.start.toISOString() === "2026-01-05T14:00:00.000Z"), false);
  assert.match(formatSlotLabel(new Date("2026-01-05T15:00:00Z"), "UTC"), /Mon Jan 5, 3:00 PM/);
});

test("calendar provider mocks, Calendly, Google freeBusy, and Graph view parse", async () => {
  const mock = new MockCalendarSource({ provider: "google" });
  const slots = await mock.getOpenSlots({
    from: new Date("2026-01-05T12:00:00Z"),
    to: new Date("2026-01-06T00:00:00Z"),
    slotMinutes: 60,
    timezone: "UTC",
    hours: {
      mon: { open: "08:00", close: "17:00" },
      tue: { open: "08:00", close: "17:00" },
      wed: { open: "08:00", close: "17:00" },
      thu: { open: "08:00", close: "17:00" },
      fri: { open: "08:00", close: "17:00" },
      sat: { open: "08:00", close: "17:00" },
      sun: { open: "08:00", close: "17:00" },
    },
    closedDates: [],
    max: 3,
    now: new Date("2026-01-05T12:00:00Z"),
  });
  assert.ok(slots.length > 0);
  const event = await mock.createEvent({
    start: slots[0]!.start,
    end: slots[0]!.end,
    summary: "Visit",
    description: "Test",
    timezone: "UTC",
  });
  assert.match(event.eventId, /mock-event/);
  assert.equal(mock.events.length, 1);

  const noToken = new CalendlyCalendarSource({ bookingLink: "https://calendly.com/example" });
  assert.equal(noToken.capabilities.availability, false);
  assert.deepEqual(await noToken.getOpenSlots({
    from: new Date("2026-01-05T12:00:00Z"),
    to: new Date("2026-01-06T00:00:00Z"),
    slotMinutes: 60,
    timezone: "UTC",
    hours: {} as never,
    closedDates: [],
    max: 3,
  }), []);

  const calendly = new CalendlyCalendarSource({
    token: "token",
    eventTypeUri: "https://api.calendly.com/event_types/1",
    fetchImpl: (async () => new Response(JSON.stringify({ collection: [{ start_time: "2026-01-05T15:00:00Z", status: "available" }] }), { status: 200 })) as typeof fetch,
  });
  const available = await calendly.getOpenSlots({
    from: new Date("2026-01-05T12:00:00Z"),
    to: new Date("2026-01-06T00:00:00Z"),
    slotMinutes: 30,
    timezone: "UTC",
    hours: {} as never,
    closedDates: [],
    max: 3,
  });
  assert.equal(available[0]?.start.toISOString(), "2026-01-05T15:00:00.000Z");

  const freeBusy = parseGoogleFreeBusy({
    calendars: { primary: { busy: [{ start: "2026-01-05T15:00:00Z", end: "2026-01-05T16:00:00Z" }] } },
  });
  assert.equal(freeBusy.length, 1);
  const graphView = parseGraphCalendarView({
    value: [
      { start: { dateTime: "2026-01-05T15:00:00Z" }, end: { dateTime: "2026-01-05T16:00:00Z" }, showAs: "busy" },
      { start: { dateTime: "2026-01-05T17:00:00Z" }, end: { dateTime: "2026-01-05T18:00:00Z" }, showAs: "free" },
    ],
  });
  assert.equal(graphView.length, 1);
  assert.match(buildGraphCalendarViewUrl({ from: new Date("2026-01-05T12:00:00Z"), to: new Date("2026-01-06T00:00:00Z") }), /calendarView/);
});

test("Gmail live source uses the injected fetch and never opens a socket", async () => {
  const fetchImpl = (async (url: string | URL) => {
    if (String(url).includes("/messages/")) {
      return new Response(JSON.stringify({
        id: "g1",
        threadId: "t1",
        internalDate: String(Date.UTC(2026, 0, 5, 12)),
        payload: {
          headers: [{ name: "From", value: "dana@example.test" }, { name: "Subject", value: "Hi" }],
          body: { data: Buffer.from("Hello").toString("base64").replace(/\+/g, "-").replace(/\//g, "_") },
        },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ messages: [{ id: "g1" }] }), { status: 200 });
  }) as typeof fetch;
  const source = new GmailEmailSource({ accessToken: "token", fetchImpl });
  const result = await source.fetchNew({});
  assert.equal(result.emails.length, 1);
  assert.equal(result.emails[0]?.text, "Hello");
});
