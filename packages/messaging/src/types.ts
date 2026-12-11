export interface SendSmsInput {
  from: string;
  to: string;
  body: string;
  statusCallback?: string;
}

export interface SendSmsResult {
  sid: string;
}

export interface SmsTransport {
  send(input: SendSmsInput): Promise<SendSmsResult>;
}

export interface SentSms {
  from: string;
  to: string;
  body: string;
  sid: string;
  sentAt: Date;
}
