import type { SendSmsInput, SendSmsResult, SmsTransport } from "./types.js";

export interface TwilioTransportOptions {
  accountSid: string;
  authToken: string;
  baseUrl?: string;
}

export class TwilioTransport implements SmsTransport {
  private readonly accountSid: string;
  private readonly authToken: string;
  private readonly baseUrl: string;

  constructor(options: TwilioTransportOptions) {
    this.accountSid = options.accountSid;
    this.authToken = options.authToken;
    this.baseUrl = (options.baseUrl ?? "https://api.twilio.com").replace(/\/+$/, "");
  }

  async send(input: SendSmsInput): Promise<SendSmsResult> {
    const form = new URLSearchParams();
    form.set("To", input.to);
    form.set("From", input.from);
    form.set("Body", input.body);
    if (input.statusCallback) form.set("StatusCallback", input.statusCallback);

    const url = `${this.baseUrl}/2010-04-01/Accounts/${this.accountSid}/Messages.json`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${this.accountSid}:${this.authToken}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Twilio send failed with ${response.status}: ${text.slice(0, 200)}`);
    }

    const data = (await response.json()) as { sid?: string };
    if (!data.sid) throw new Error("Twilio send response did not include a sid");
    return { sid: data.sid };
  }
}
