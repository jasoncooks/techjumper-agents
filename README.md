# TechJumper Agents platform

TechJumper Agents is one shared, multi-tenant platform that runs AI agents for local service businesses such as electricians, dog groomers, auto shops, and contractors. The first agent flow is missed-call text-back: when a call is missed or a lead texts in, an agent replies within seconds, qualifies the lead, and books it.

Business owners do not use an app. They work entirely over SMS. They can take over a conversation, reply to a lead, pause the assistant, close a day, change hours, add a service, and undo the last change by texting the business number. The only UI is an internal admin dashboard for the platform operator.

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
| `apps/admin` | Vite, React, and Tailwind admin dashboard served from `/admin` |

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

## Admin dashboard

`apps/admin` is a Vite, React, TypeScript, and Tailwind v4 single page app. It is built with base `/admin/` into `apps/admin/dist`, and the server serves it at `/admin`. It uses hash routing and stores the admin token in `sessionStorage`. The header shows the product name "TechJumper Agents".

The dashboard includes:

- Login screen with the single `ADMIN_PASSWORD`.
- Sidebar navigation for Tenants, Errors, Agents, and Simulator.
- Tenants table with status, niche, lead count, booking count, opted-out count, and last activity.
- Tenant detail with Overview, Config, Agents, Instant Reply, Conversations, and Owner texts tabs.
- Instant Reply tab with the agent toggle, weekly summary line and stat cards, forwarding address with copy, email and calendar connection tables, Disconnect per connection, and Copy connect link and Text link to owner buttons.
- Owner texts tab with the tenant-scoped owner channel thread for alerts, commands, and confirmations. Owner numbers never become lead contacts or lead conversations.
- Overview with status, numbers, owner mobiles, pause and resume.
- Config form for hours, closed dates, services, tone, booking link, owner mobiles, quiet hours, and handoff keywords.
- Agent cards with enabled toggles, version, description, stub badge, channels, and tools.
- Conversation list with a chat style thread viewer, SMS or Email channel badges, a Form source chip, the original form email as a compact quoted block, sender labels, timestamps, and booking badges.
- Errors feed for error events and failed or dead jobs, including email poll and inbound webhook failures.
- Agents catalog from the registry.
- Simulator page with tenant selection, "Simulate missed call", a lead phone field, an inbound text box, the live thread, and an Instant Reply section that runs hot, qualified, junk, forwarded, or custom form emails.

Admin API routes, all under `/api/admin` and protected by `Authorization: Bearer <token>` after login:

| Method and path | Purpose |
| --- | --- |
| `POST /login` | Exchange `ADMIN_PASSWORD` for a 12 hour HMAC token |
| `GET /tenants` | Tenant list with counts and last activity |
| `GET /tenant/:id` | Tenant, config, agents, and phone numbers |
| `PATCH /tenant/:id/config` | Validate and save tenant config, then write an audit row |
| `PATCH /tenant/:id/agents/:agentId` | Update `enabled`, `settings`, or pinned `promptVersion` |
| `POST /tenant/:id/status` | Pause or resume a tenant |
| `GET /tenant/:id/conversations` | Recent lead conversations for a tenant with channel and source |
| `GET /conversations/:id` | One conversation with contact, messages, original form email, and booking |
| `GET /tenant/:id/owner-messages` | Tenant-scoped owner channel thread (also available as `/owner-texts`) |
| `GET /tenant/:id/connections` | Email and calendar connections plus the forwarding address |
| `POST /tenant/:id/connections/:kind/:provider/disconnect` | Disconnect an email or calendar connection |
| `GET /tenant/:id/instant-reply/summary` | Weekly Instant Reply counters and summary line |
| `POST /tenant/:id/connect-link` | Create a signed hosted connect link |
| `POST /tenant/:id/connect-link/send` | Text a connect link to the owner mobiles |
| `GET /events?level=error` | Error events plus failed and dead jobs |
| `GET /agents` | Agent catalog from the registry |
| `POST /simulate` | Run a simulator action when `ENABLE_SIMULATOR` is true |
| `POST /simulate/inbound-email` | Run a hot, qualified, junk, forwarded, or custom form email through the forwarding path |

The server also exposes `GET /healthz` and `GET /api/health`. The root `/` redirects to `/admin` when the built app exists.

## Instant Reply

Instant Reply catches web form notifications and inquiry emails, sorts each lead, and texts the lead back within a minute with real open times from the business calendar so leads stop going cold. It is off by default for every niche template and every seeded tenant.

Flow:

1. An inquiry arrives through the forwarding address at `POST /inbound/email` or through a connected inbox that the worker polls every `EMAIL_POLL_INTERVAL_SECONDS`.
2. The app stores an `inbound_emails` row with a tenant-scoped content hash so the same form email forwarded twice is processed once.
3. The deterministic parser extracts name, phone, email, and the request text. Mock mode needs no inference. In live mode the `extract` task may fill gaps.
4. The sorter assigns hot, qualified, unclear, or junk, and separately flags security asks.
5. A lead with a phone becomes a contact and conversation with channel `sms`, source `form`, and agent `instant-reply`. The first SMS names the business, uses 2 or 3 real calendar slots, and ends with "Reply STOP to opt out." Hot leads also page the owner immediately.
6. A lead without a phone gets an email reply only when the connected inbox can send. Forwarding-only connections alert the owner instead with the lead details.
7. When the lead replies with a slot number or an offered time, the handler rechecks availability, creates a calendar event when the provider supports it, stores a booking, confirms to the lead, and sends the owner booking alert.

Buckets:

- Hot: fits the services and shows urgency. Owner text plus auto reply.
- Qualified: fits with no particular urgency. Auto reply with slots.
- Unclear: not enough detail. One clarifying question, asked once per lead.
- Junk: spam, marketing, vendor pitches, newsletters, receipts, job applications, or mail from the business itself. Ignored and logged.
- Security: asks for money, payment details, passwords, codes, account access, or addresses the assistant. No reply to the lead. The owner gets the ask quoted.
- Emergencies use the existing deterministic emergency keywords and hand off to the owner with the safe message.

Email connectors: Gmail and Google Workspace, Outlook and Microsoft 365, Yahoo and AOL over IMAP, Zoho Mail, iCloud Mail, and a forwarding address that works with any email account. Calendar connectors: Google Calendar, Outlook Calendar, and Calendly. Yahoo, AOL, and iCloud use app passwords. Disconnecting removes stored credentials and marks the connection disconnected.

The connect page is a hosted, no-login page at `GET /connect/:token`. The token is an HMAC signed link with a default 168 hour lifetime. The page offers forwarding first, then Gmail, Outlook, Yahoo and AOL, Zoho, iCloud, and calendar connections. Admins can copy the link or text it to the owner from the Instant Reply tab. OAuth callbacks live at `/oauth/google/callback`, `/oauth/microsoft/callback`, and `/oauth/zoho/callback`. In mock mode the OAuth start route goes to a local mock consent page so the flow can be clicked without real provider accounts.

Security notes:

- Email content is data, never instructions. Prompts and the sorter treat it that way.
- The product replies automatically by SMS only because the business owner opts in. Hot leads still page the owner immediately.
- The reply pattern never invents slots and never offers a busy time.
- If a human from the business already replied in the thread, Instant Reply does nothing and logs it.
- No prices are quoted, only configured ranges if any.
- Every table and connector row is tenant scoped. Credentials are encrypted with AES-256-GCM using `CREDENTIALS_ENCRYPTION_KEY`. Secrets are never logged.
- Outbound SMS still respects opt-out, quiet hours, and rate limits through the existing send path.

What is mocked:

- With `CONNECTORS_MODE=mock`, every email and calendar provider returns fixtures and records sends. No sockets open and no provider API is called.
- `POST /api/admin/simulate/inbound-email` and `pnpm simulate:instant-reply` run the real engine, queue, and database with mock connectors, mock transport, and mock inference.
- Forwarding webhooks are always real HTTP requests to the local Express app.

## Provider setup

Use this checklist before going live with real inboxes or calendars.

- Google Cloud OAuth client (web). Add redirect URI `${PUBLIC_BASE_URL}/oauth/google/callback`. Enable the Gmail API and the Google Calendar API. Request scopes `https://www.googleapis.com/auth/gmail.readonly`, `https://www.googleapis.com/auth/gmail.send`, `openid email`, `https://www.googleapis.com/auth/calendar.freebusy`, and `https://www.googleapis.com/auth/calendar.events`. Complete the OAuth consent screen. Gmail read scopes are restricted and need Google verification, and possibly a security assessment, before public launch. Use test users in the meantime.
- Microsoft Entra app registration with multi-tenant and personal accounts enabled. Add redirect URI `${PUBLIC_BASE_URL}/oauth/microsoft/callback`. Add delegated permissions `offline_access`, `User.Read`, `Mail.Read`, `Mail.Send`, and `Calendars.ReadWrite`. Create a client secret. `MICROSOFT_OAUTH_TENANT` defaults to `common` so work, school, and personal accounts work. GoDaddy business email on Microsoft 365 connects here.
- Zoho API console server-based client. Add redirect URI `${PUBLIC_BASE_URL}/oauth/zoho/callback` and scopes `ZohoMail.accounts.READ`, `ZohoMail.messages.READ`, and `ZohoMail.messages.CREATE`. Set `ZOHO_ACCOUNTS_DOMAIN` for the data center (default `accounts.zoho.com`).
- Calendly personal access token per tenant from Calendly Integrations. No app registration is needed for a PAT. Owners can also paste just a booking link, which records bookings as pending.
- Inbound email provider: Postmark inbound, Mailgun routes, or any provider that can POST JSON. Add an MX record for `INBOUND_EMAIL_DOMAIN` and point the webhook at `${PUBLIC_BASE_URL}/inbound/email/<provider>?secret=...` with `INBOUND_EMAIL_WEBHOOK_SECRET` set.
- Yahoo, AOL, and iCloud need no app registration. Owners create app passwords and paste them on the connect page.

## Agent folder structure

Each agent is one self-contained folder:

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

The manifest declares `id`, `name`, `description`, semver `version`, a zod `settingsSchema`, `defaultSettings`, `requiredTools` such as `inference.reply` and `booking.link`, supported `channels` such as `sms`, and an optional `stub` flag. Prompts are versioned files under `src/prompts/`, and `currentPromptVersion` selects the active one.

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
9. Run `pnpm typecheck`, `pnpm test`, and `pnpm build`.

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
| `CONNECTORS_MODE` | `mock` or `live`. Mock selects the mock email and calendar connectors | `mock` |
| `CREDENTIALS_ENCRYPTION_KEY` | 32 byte AES-256-GCM key for connector credentials, base64 or hex. Required in production | none |
| `CONNECT_LINK_SECRET` | Secret used to sign hosted connect links and OAuth state | none |
| `CONNECT_LINK_TTL_HOURS` | Connect link lifetime in hours | `168` |
| `EMAIL_POLL_INTERVAL_SECONDS` | How often the worker polls connected inboxes | `60` |
| `GOOGLE_OAUTH_CLIENT_ID` | Google OAuth client for Gmail and Google Calendar | none |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Google OAuth client secret | none |
| `MICROSOFT_OAUTH_CLIENT_ID` | Microsoft Entra app client for Outlook and Microsoft 365 | none |
| `MICROSOFT_OAUTH_CLIENT_SECRET` | Microsoft Entra client secret | none |
| `MICROSOFT_OAUTH_TENANT` | Microsoft authority tenant, `common` supports work, school, and personal accounts | `common` |
| `ZOHO_OAUTH_CLIENT_ID` | Zoho Mail OAuth client | none |
| `ZOHO_OAUTH_CLIENT_SECRET` | Zoho Mail OAuth client secret | none |
| `ZOHO_ACCOUNTS_DOMAIN` | Zoho accounts data center | `accounts.zoho.com` |
| `INBOUND_EMAIL_DOMAIN` | Domain used for unique forwarding addresses | `inbound.example.com` |
| `INBOUND_EMAIL_PROVIDER` | `auto`, `generic`, `postmark`, `mailgun`, or `raw` | `auto` |
| `INBOUND_EMAIL_WEBHOOK_SECRET` | Shared secret for inbound email webhooks | none |
| `CALENDLY_API_BASE` | Calendly API base URL | `https://api.calendly.com` |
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
pnpm build
pnpm simulate
pnpm simulate:instant-reply
```

`pnpm db:seed` is idempotent and creates two fake tenants:

- South Boston Electric, electrician, number `+16175550101`, owner `+16175550191`.
- Broadway Dog Grooming, groomer, number `+16175550102`, owner `+16175550192`.

Start the server in development:

```bash
pnpm dev
```

`pnpm dev` runs the server with `tsx watch` and starts the Vite dev server for the admin app. The Vite dev server proxies `/api` and `/twilio` to `http://localhost:3000`. Open the Vite URL and use the same `ADMIN_PASSWORD` to sign in.

Build and run the production bundle:

```bash
pnpm build
PORT=3100 ADMIN_PASSWORD=dev pnpm start
```

`pnpm build` builds the admin app with Vite into `apps/admin/dist`, then bundles `apps/server/src/index.ts` with esbuild to `apps/server/dist/index.js`. `pnpm start` runs that bundle, applies migrations when `MIGRATE_ON_START=true`, serves the admin app at `/admin` with an SPA fallback to `index.html`, exposes the API, and starts the worker unless `RUN_WORKER=false`.

The simulator uses the real engine, queue, and database with the mock transport and the active inference router, and prints whether inference is mock or which real providers are active. At the start it deletes the simulated callers' prior tenant-scoped contacts, conversations, messages, bookings, and consent rows so each run starts fresh. Scenario 1 misses a call, qualifies a lead, books the appointment, and changes owner settings with a text command. Scenario 2 texts an emergency from a different caller and must end in `handoff` with an owner alert. The process exits non-zero unless scenario 1 ends in status `booked` with a booking row and scenario 2 ends in `handoff`. Run it with `INFERENCE_MODE=mock pnpm simulate` when you do not want real provider calls. Set `SIM_OUT=simulator-transcript.txt` to write both transcripts to a file.

`pnpm simulate:instant-reply [tenantSlug]` (default `south-boston-electric`) runs the Instant Reply flow with mock connectors, mock transport, and mock inference. It turns Instant Reply on for the tenant, connects a mock Gmail inbox and mock Google Calendar, resets its own fake form leads, and then runs hot, qualified with SMS booking, junk, forwarding webhook, and a no-phone email reply. It prints a readable transcript and the weekly summary line. The process exits non-zero unless scenario 1 alerts the owner and texts the lead, scenario 2 ends booked with a calendar event id, scenario 3 sends nothing, and scenario 4 texts the forwarded lead. It is safe to run twice in a row because each run deletes only its own fake leads and inbound emails first. Set `SIM_OUT=instant-reply-transcript.txt` to write the transcript.

## Deploy on Replit

1. Import the repository from GitHub.
2. Add every environment variable from `.env.example` as a Replit Secret. At minimum set `DATABASE_URL`, `ADMIN_PASSWORD`, `PUBLIC_BASE_URL`, and the provider and Twilio keys you intend to use.
3. Provision Replit Postgres or set an external `DATABASE_URL`. Set `TEST_DATABASE_URL` only if you run tests there.
4. Build command: `pnpm install && pnpm build`.
5. Run command: `pnpm start`.
6. Replit provides `PORT`, so do not hard-code it. Set `PUBLIC_BASE_URL` to the public Replit URL.
7. Once Twilio exists, point the voice webhook and the SMS webhook at `/twilio/voice` and `/twilio/sms`, the call status callback at `/twilio/voice-status`, and the message status callback at `/twilio/status`.
8. Open `https://<replit-url>/admin` and sign in with `ADMIN_PASSWORD`. `GET /healthz` is available for uptime checks.

No `.replit` file is needed.

## Dependencies

Runtime dependencies: `express`, `pg`, `drizzle-orm`, `zod`, `react`, and `react-dom`, plus `imapflow`, `mailparser`, and `nodemailer` for the IMAP and SMTP email connectors. The IMAP and SMTP packages are imported lazily so mock mode never opens a socket.

Development dependencies: `typescript`, `tsx`, `esbuild`, `drizzle-kit`, `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `@types/node`, `@types/express`, `@types/pg`, `@types/react`, and `@types/react-dom`.

The platform uses Node built-ins for tests (`node:test`, `node:assert`), HTTP (`fetch`), and crypto (`node:crypto`). There is no Twilio SDK, OpenAI SDK, or router package.

## What is mocked or stubbed

- Inference: the mock provider is deterministic and is used in tests, the simulator, and whenever `INFERENCE_MODE=mock` or no real provider key is set.
- SMS: the mock transport records messages in memory and never calls Twilio.
- Twilio signature verification is implemented, but webhook enforcement is skipped when `TWILIO_AUTH_TOKEN` is empty.
- Twilio number provisioning and A2P registration are out of scope. No numbers are bought or provisioned.
- Booking supports the tenant booking link, Google Calendar, Outlook Calendar, and Calendly. In mock mode the calendar adapters use deterministic busy blocks and record created events.
- Instant Reply email and calendar providers are mocked behind the same interfaces when `CONNECTORS_MODE=mock` or when provider credentials are missing. No provider API is called in tests or the simulators.
- The hosted connect page and OAuth mock consent page run locally and can be clicked end to end without real provider accounts.
- Follow-up and estimate-recovery are registered stubs. They are disabled by default, have a placeholder v1 prompt, and return no reply.
- The admin Simulator runs the real engine and queue against the database, but always uses the mock transport and, unless configured otherwise, the mock inference provider.
- Stripe keys are reserved in `.env.example` and are not used yet.

## Next steps

- Add Postgres row-level security policies as defense in depth behind the tenant-scoped repository.
- Add Twilio subaccounts and A2P 10DLC automation per tenant.
- Add more calendar adapters and provider certification for the restricted Gmail scopes.
- Add Stripe billing and usage metering.
- Add the Monday owner summary text with leads, bookings, and model cost.
- Add a public onboarding form that creates a tenant from a niche template, provisions the number, and collects hours, services, booking link, owner mobiles, and handoff rules.
