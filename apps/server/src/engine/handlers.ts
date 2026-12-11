import { z } from "zod";
import type { JobHandler } from "@tj/queue";
import { processJob } from "./engine.js";
import { handleSendSms } from "./send.js";
import { handleEmailPoll } from "../instant-reply/poll.js";
import { processInboundEmail } from "../instant-reply/processing.js";
import type { ServerDeps } from "./types.js";

const emailPollPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  connectionId: z.string().uuid(),
});

const processInboundEmailPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  inboundEmailId: z.string().uuid(),
});

export function createJobHandlers(deps: ServerDeps): Record<string, JobHandler> {
  const leadHandler: JobHandler = (job) => processJob(deps, job);
  return {
    missed_call: leadHandler,
    inbound_sms: leadHandler,
    owner_sms: leadHandler,
    send_sms: (job) => handleSendSms(deps, job),
    email_poll: async (job) => {
      const payload = emailPollPayloadSchema.parse(job.payload);
      await handleEmailPoll(deps, payload);
    },
    process_inbound_email: async (job) => {
      const payload = processInboundEmailPayloadSchema.parse(job.payload);
      await processInboundEmail(deps, payload.inboundEmailId);
    },
  };
}
