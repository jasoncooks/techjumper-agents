# Intake agent

The first touch in the missed-call text-back flow.

## Purpose
- After a missed call, sends the opening text: names the business, identifies itself as an automated assistant, asks how it can help, and ends with "Reply STOP to opt out."
- On a first inbound text with no missed call, acknowledges the lead and hands the conversation to qualify.

## Settings
- `openingText` optional string: overrides the missed-call opening.
- `acknowledgeText` optional string: overrides the first-text acknowledgement.

## Prompts
- `v1`: versioned intake prompt with the business name, tone, and disclosure language.

## Inputs and outputs
- Input: tenant config, conversation fields, inbound kind (`missed_call` or `sms`), and the inbound body.
- Output: a short reply, `nextAgent: "qualify"`, and `status: "active"`.
