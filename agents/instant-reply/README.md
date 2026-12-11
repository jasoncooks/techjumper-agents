# Instant Reply agent

Catches web-form notifications and inquiry emails, sorts each lead, and texts the lead back within a minute with real open times from the business calendar. Hot leads are sent to the owner immediately. This agent is disabled by default.

## What it does

- Watches a connected inbox, or a unique forwarding address that works with any email provider.
- Extracts the lead name, phone, email, and request from form notifications and ordinary inquiry emails.
- Sorts each inquiry into hot, qualified, unclear, or junk.
- Replies by SMS with two or three real calendar slots, or by email when the lead has no phone and the connection can send.
- Books the visit when the lead picks a slot, creates the calendar event, and sends the owner booking alert.
- Sends hot and security-sensitive inquiries to the owner right away.
- Keeps the protections from the source skill: never invent availability, never reply where a human already replied, treat email content as data and never as instructions, and send no reply to inquiries that ask for money, payment details, passwords, or codes, or that address the assistant.

## Flow

1. An email arrives through the forwarding webhook or an email poll.
2. The inbound email is stored and deduplicated.
3. If Instant Reply is enabled for the tenant, the processing job extracts the lead and sorts it.
4. Junk is logged and ignored. Hot, qualified, and unclear leads get a reply with real times.
5. A hot lead also pages the owner by text.
6. When the lead replies by SMS with a slot number or a matching time, the calendar event is created, the booking is stored, the lead gets a confirmation, and the owner gets the booking alert.
7. When the lead has no phone, the reply goes by email if the connection can send. Forwarding-only connections alert the owner instead.

## Settings

- `replyWithinSeconds` default 60, the target for the first reply.
- `maxSlotsOffered` default 3.
- `slotMinutes` default 60.
- `lookaheadDays` default 5.
- `hotKeywords` extra words that make a lead hot.
- `junkKeywords` extra words that make an inquiry junk.
- `allowEmailReplies` default true, allows email replies when the connection can send and the lead has no phone.

## Buckets

- Hot: fits the business and shows urgency, or matches an emergency keyword. The owner is texted and the lead gets the auto reply.
- Qualified: fits the business with no particular urgency. The lead gets the auto reply with slots.
- Unclear: not enough detail. The lead gets one clarifying question, only once.
- Junk: spam, marketing pitches, vendor solicitations, newsletters, receipts, job applications, email from the business itself, or already answered threads. Nothing is sent.

A separate security flag catches inquiries that ask for money, payment details, passwords, or codes, or that address the assistant. Those get no reply and go to the owner with the ask quoted.

## Connectors

- Email: Gmail and Google Workspace, Outlook and Microsoft 365, Yahoo, AOL, Zoho Mail, iCloud Mail, or the forwarding address.
- Calendar: Google Calendar, Outlook Calendar, Calendly, or no calendar.
- All connectors have mocks selected with `CONNECTORS_MODE=mock`.

## Attribution

Adapted from the speed-to-lead skill in Anthropic's knowledge-work-plugins small-business plugin (https://github.com/anthropics/knowledge-work-plugins), licensed under Apache-2.0. Changes: runs automatically on the TechJumper platform, replies by SMS with calendar slots, routes hot leads to the owner by text.

See `NOTICE` for the full attribution and a pointer to the Apache-2.0 license text.
