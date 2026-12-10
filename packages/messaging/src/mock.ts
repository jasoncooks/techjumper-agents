import { randomUUID } from "node:crypto";
import type { SendSmsInput, SendSmsResult, SentSms, SmsTransport } from "./types.js";

export interface MockTransportOptions {
  onSend?: (message: SentSms) => void | Promise<void>;
}

export class MockTransport implements SmsTransport {
  readonly sent: SentSms[] = [];
  private readonly onSend?: (message: SentSms) => void | Promise<void>;

  constructor(options: MockTransportOptions = {}) {
    this.onSend = options.onSend;
  }

  async send(input: SendSmsInput): Promise<SendSmsResult> {
    const message: SentSms = {
      from: input.from,
      to: input.to,
      body: input.body,
      sid: `SM_mock_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
      sentAt: new Date(),
    };
    this.sent.push(message);
    if (this.onSend) await this.onSend(message);
    return { sid: message.sid };
  }

  reset(): void {
    this.sent.length = 0;
  }
}
