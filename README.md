# TechJumper Agents platform

TechJumper Agents is one shared, multi-tenant platform that runs AI agents for local service businesses such as electricians, dog groomers, auto shops, and contractors. The first agent flow is missed-call text-back: when a call is missed or a lead texts in, an agent replies within seconds, qualifies the lead, and books it.

Business owners do not use an app. They work entirely over SMS: they can take over a conversation, reply to a lead, pause the assistant, close a day, change hours, add a service, and undo the last change by texting the business number. The only UI is an internal admin dashboard for the platform operator.

## Architecture overview

This is a pnpm workspace with TypeScript strict mode and ESM everywhere.

| Package | Purpose |
| --- | --- |
| `packages/core` | Env schema, shared types, tenant config schema, niche templates, agent interfaces, quiet hours, opt-out parsing, owner command parsing, guardrails |
| `packages/db` | Drizzle schema, generated SQL migrations, Postgres client, migrate and seed scripts, tenant-scoped repository |
| `packages/inference` | Provider adapters, router with retries and circuit breakers, cost table, deterministic mock provider |
| `packages/messaging` | `SmsTransport` interface, Twilio REST transport, mock transport, Twilio signature verification |
| `packages/queue` | Postgres job queue with `FOR UPDATE SKIP LOCKED`, worker loop, `drain`, per-tenant rate limiter |
| `agents/*` | One self-contained folder per agent |
| `packages/registry` | Imports every agent package and exposes the catalog |
| `apps/server` | Express webhooks, conversation engine, worker handlers, admin API, simulator, static admin app hosting |
| `apps/admin` | Vite + React + Tailwind admin dashboard (phase 2, served from `/admin` when built) |

Request flow:

```
Twilio webhook
  -> verify signature
  -> resolve tenant by the To number
  -> store contact, conversation, and inbound message
  -> enqueue an inbound_sms or missed_call job (idempotent)
  -> return TwiML immediately

worker
  -> claim job with SELECT FOR UPDATE SKIP LOCKED
  -> conversation engine
       -> owner command handling, opt-out, HELP, takeover, or agent pipeline
       -> current agent from the registry
       -> inference router (mock, Subconscious, Anthropic, DeepSeek)
       -> guardrails on the reply
       -> persist fields, status, next agent, booking
       -> enqueue send_sms jobs and owner alerts
  -> send job
       -> opt-out and quiet hours checks
       -> per-tenant and per-recipient rate limit
       -> SMS transport (Twilio or mock)
       -> store the outbound message and status
```

Every tenant-owned table has a non-null `tenant_id` and an index on it. The engine only reads and writes tenant data through `tenantRepo(db, tenantId)` in `packages/db/src/tenant-repo.ts`, which always filters by tenant. Postgres row-level security policies are the planned next hardening step.

## Agent folder structure

Each agent is self-contained:

```
agents/<agent-id>/
  package.json
  README.md
  src/
    manifest.ts        AgentManifest, settings schema, default settings, tools, channels
    prompts/v1.ts      versioned prompt text and current version
    handler.ts         handle(ctx): AgentResult
    index.ts           exports the AgentDefinition
    *.test.ts          manifest, settings, and handler tests
```

An `AgentDefinition` has a manifest, versioned prompts, a current prompt version, and a `handle` function. The engine passes an `AgentContext` with the tenant config, merged agent settings, the conversation fields and recent messages, the inbound message, an `infer` function bound to the tenant and conversation ids, and logging helpers. The agent returns a reply, updated fields, a next agent id, a status change, an optional booking, and optional owner alerts.

## How to add a new agent

1. Copy an existing folder under `agents/` to `agents/<new-agent>/` and update `package.json` name and exports.
2. Edit `src/manifest.ts`: id, name, description, semver version, settings schema, default settings, required tools, channels, and `stub` if it is not ready.
3. Edit `src/prompts/v1.ts`: write the versioned prompt and export `currentPromptVersion`.
4. Implement `src/handler.ts` with a `handle(ctx)` that returns an `AgentResult`. Keep replies under 320 characters, never include links other than the tenant booking link, and never quote a firm price.
5. Add `src/*.test.ts` covering manifest validity, default settings, and the handler behavior.
6. Write `README.md` with purpose, settings, prompts, and inputs and outputs.
7. Register the agent in `packages/registry/src/index.ts` by adding one import and one array entry.
8. If the agent should be on by default for a niche, add it to the niche template's `defaultAgents` map in `packages/core/src/niches/index.ts`.
9. Run `pnpm typecheck` and `pnpm test`.

## Environment variables

Copy `.env.example` to `.env` and fill in values. No real secrets belong in the repository.

| Variable | Purpose | Default |
| --- | --- | --- |
| `DATABASE_URL` | Postgres connection for the app, migrations, and seed | none |
| `TEST_DATABASE_URL` | Separate Postgres database for the test suite | none |
| `PORT` | HTTP port | `3000` |
| `NODE_ENV` | Environment name | `development` |
| `PUBLIC_BASE_URL` | Public origin used to rebuild Twilio webhook URLs | `http://localhost:3000` |
| `MIGRATE_ON_START` | Run migrations when the server boots | `true` |
| `RUN_WORKER` | Start the in-process queue worker | `true` |
| `ADMIN_PASSWORD` | Admin dashboard password. Empty disables the admin API with 503 | none |
| `ADMIN_SESSION_SECRET` | HMAC secret for admin tokens. Falls back to a hash of the password | none |
| `ENABLE_SIMULATOR` | Enable `POST /api/admin/simulate` | `true` outside production |
| `INFERENCE_MODE` | `mock` or `live` | `mock` |
| `INFERENCE_TIMEOUT_MS` | Per attempt inference timeout | `8000` |
| `SUBCONSCIOUS_API_KEY` | Subconscious API key | none |
| `SUBCONSCIOUS_BASE_URL` | Subconscious base URL | `https://api.subconscious.dev/v1` |
| `SUBCONSCIOUS_MODEL` | Subconscious model | `subconscious/deepseek-v4.1-flash-1017` |
| `ANTHROPIC_API_KEY` | Anthropic API key | none |
| `ANTHROPIC_REPLY_MODEL` | Anthropic reply model | `claude-3-5-haiku-latest` |
| `ANTHROPIC_SUMMARY_MODEL` | Anthropic summary model | `claude-3-5-haiku-latest` |
| `DEEPSEEK_API_KEY` | DeepSeek API key | none |
| `DEEPSEEK_MODEL` | DeepSeek model | `deepseek-chat` |
| `SMS_TRANSPORT` | `mock` or `twilio` | `mock` |
| `TWILIO_ACCOUNT_SID` | Twilio account SID | none |
| `TWILIO_AUTH_TOKEN` | Twilio auth token, also enables webhook signature checks | none |
| `SIM_OUT` | Optional path for `pnpm simulate` transcript output | none |
| `STRIPE_SECRET_KEY` | Not used yet | none |
| `STRIPE_WEBHOOK_SECRET` | Not used yet | none |

Providers are only registered when their key is set. If no real key is set, or `INFERENCE_MODE=mock`, the deterministic mock provider is used. `SMS_TRANSPORT=mock` or missing Twilio env also selects the mock transport, which never calls Twilio.

## Run locally

You need Node 24, pnpm, and Postgres.

```bash
pnpm install
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm typecheck
pnpm test
pnpm simulate
```

Start the server in development:

```bash
pnpm dev
```

`pnpm dev` runs the server with `tsx watch`. When the admin app exists, its Vite dev server proxies `/api` and `/twilio` to the server.

Build and run the production bundle:

```bash
pnpm build
pnpm start
```

`pnpm build` builds the admin app if `apps/admin` exists (phase 2), then bundles `apps/server/src/index.ts` with esbuild to `apps/server/dist/index.js`. `pnpm start` runs that bundle, applies migrations when `MIGRATE_ON_START=true`, serves the admin app at `/admin` if it was built, and starts the worker unless `RUN_WORKER=false`.

The simulator uses the real engine, queue, and database with the mock transport and the inference router (mock unless a real Subconscious key is configured). It runs a fake missed call, qualifies a lead, books the appointment, changes owner settings with a text command, and confirms it. It exits non-zero unless the conversation ends in status `booked` with a booking row. Set `SIM_OUT=simulator-transcript.txt` to also write the transcript to a file.

## Deploy on Replit

1. Import the repository from GitHub.
2. Add every environment variable from `.env.example` as a Replit Secret. At minimum set `DATABASE_URL`, `ADMIN_PASSWORD`, `PUBLIC_BASE_URL`, and the provider and Twilio keys you intend to use.
3. Provision Replit Postgres or set an external `DATABASE_URL`. Set `TEST_DATABASE_URL` only if you run tests there.
4. Build command: `pnpm install && pnpm build`.
5. Run command: `pnpm start`.
6. Replit provides `PORT`, so do not hard-code it. Set `PUBLIC_BASE_URL` to the public Replit URL.
7. Once Twilio exists, point the voice webhook and the SMS webhook at `/twilio/voice` and `/twilio/sms`, the call status callback at `/twilio/voice-status`, and the message status callback at `/twilio/status`.

No `.replit` file is needed.

## What is mocked or stubbed

- Inference: the mock provider is deterministic and is used in tests, the simulator, and whenever `INFERENCE_MODE=mock` or no real provider key is set.
- SMS: the mock transport records messages in memory and never calls Twilio.
- Twilio signature verification is implemented, but webhook enforcement is skipped when `TWILIO_AUTH_TOKEN` is empty.
- Twilio number provisioning and A2P registration are out of scope. No numbers are bought or provisioned.
- Booking uses a tenant booking link. There is no calendar adapter or real availability check yet.
- Follow-up and estimate-recovery are registered stubs. They are disabled by default, have a placeholder v1 prompt, and return no reply.
- The React admin dashboard is built in phase 2. The server already serves `apps/admin/dist` at `/admin` when it exists.

## Next steps

- Add Postgres row-level security policies as defense in depth behind the tenant-scoped repository.
- Add Twilio subaccounts and A2P 10DLC automation per tenant.
- Add calendar adapters for Google Calendar and Calendly so bookings can hold real slots.
- Add Stripe billing and usage metering.
- Add a Monday owner summary with leads, bookings, and model cost.
