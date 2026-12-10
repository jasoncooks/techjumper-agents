import type { JobHandler } from "@tj/queue";
import { processJob } from "./engine.js";
import { handleSendSms } from "./send.js";
import type { ServerDeps } from "./types.js";

export function createJobHandlers(deps: ServerDeps): Record<string, JobHandler> {
  const leadHandler: JobHandler = (job) => processJob(deps, job);
  return {
    missed_call: leadHandler,
    inbound_sms: leadHandler,
    owner_sms: leadHandler,
    send_sms: (job) => handleSendSms(deps, job),
  };
}
