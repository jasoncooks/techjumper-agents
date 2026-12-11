# Booking agent

Turns a qualified lead into a pending booking.

## Purpose
- Offers the tenant booking link and asks for a preferred day and time when none is known.
- Detects a time phrase in the current message, or accepts a confirmation against a previously captured time.
- Returns a booking with `slotText`, the booking link, and status `booked`.
- Sends a confirmation and triggers an owner booking alert.

## Settings
- `confirmationText` optional string: overrides the confirmation message.
- `askForTimeWhenLinkProvided` optional boolean reserved for link flows.

## Prompts
- `v1`: booking system prompt with the business tone and booking URL.

## Inputs and outputs
- Input: tenant config, conversation fields, inbound body.
- Output: reply text, merged fields, `status: "booked"`, optional booking object, owner alert `booking`.
