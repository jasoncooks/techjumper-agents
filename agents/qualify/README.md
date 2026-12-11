# Qualify agent

Extracts lead details and asks for one missing field at a time.

## Purpose
- Calls the inference router with task `extract` and a JSON schema for `name`, `need`, `address`, `urgency`, and `preferredTime`.
- Validates the response with zod and falls back to local heuristics if extraction fails.
- Asks the next missing required field using the niche template's qualifying questions and an `infer` task `reply`.
- Detects emergency and handoff keywords from tenant config and stops the bot.
- Gives only a configured price range and says the owner will confirm. Never quotes a firm price.
- Hands to booking when need, address, urgency, and name are present.
- Marks an owner lead alert once at least two key fields are captured.

## Settings
- `maxTurnsBeforeHandoff` optional positive integer: cap on inbound turns before a handoff.
- `alwaysAskPreferredTime` optional boolean reserved for future prompt tuning.

## Prompts
- `v1`: qualifying system prompt.
- `extractionPrompt`: JSON-only extraction prompt.

## Inputs and outputs
- Input: tenant config, conversation fields and messages, inbound body.
- Output: reply text, merged fields, next agent (`qualify` or `booking`), status, and optional owner alert.
