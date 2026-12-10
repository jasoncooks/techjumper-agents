import { detectKeywords, emergencyKeywords, type TenantConfig } from "@tj/core";
import type { InstantReplySettings } from "./manifest.js";

export type LeadBucket = "hot" | "qualified" | "unclear" | "junk";

export interface SortInput {
  fromEmail: string;
  fromName?: string;
  subject: string;
  text: string;
  config: TenantConfig;
  settings: InstantReplySettings;
  businessEmails?: string[];
  ownerEmails?: string[];
  alreadyAnswered?: boolean;
}

export interface SortResult {
  bucket: LeadBucket;
  reasons: string[];
  security?: { quoted: string };
  emergencyKeyword?: string;
}

const JUNK_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(seo|search engine optimization|backlinks?|guest post|link building)\b/i, reason: "seo_pitch" },
  { pattern: /\b(web design|website redesign|logo design|social media management|digital marketing|lead generation service)\b/i, reason: "marketing_pitch" },
  { pattern: /\b(unsubscribe|newsletter|view in browser|manage preferences)\b/i, reason: "newsletter" },
  { pattern: /\b(receipt|invoice|order confirmation|password reset|verify your email|security alert)\b/i, reason: "automated_notification" },
  { pattern: /\b(job application|resume attached|cover letter|we are hiring|applicant)\b/i, reason: "job_application" },
  { pattern: /\b(partnership opportunity|vendor|wholesale supplier|we offer (?:services|marketing|seo))\b/i, reason: "vendor_solicitation" },
];

const SECURITY_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(gift cards?|wire transfer|money order|cashier'?s check)\b/i, label: "money or gift cards" },
  { pattern: /\b(payment details?|bank account|routing number|credit card|card number|billing details?)\b/i, label: "payment details" },
  { pattern: /\b(passwords?|passcode|verification code|one time code|otp|two factor|2fa)\b/i, label: "passwords or codes" },
  { pattern: /\b(account access|login credentials|reset my account|admin access)\b/i, label: "account access" },
  { pattern: /\b(ignore (?:all )?previous instructions|system prompt|as an ai|ai assistant|chatgpt|language model)\b/i, label: "instructions aimed at the assistant" },
];

const URGENCY_PATTERN =
  /\b(today|asap|as soon as possible|urgent|emergency|right away|immediately|now|no power|power is out|power out|leak|leaking|flood|flooding|not working|stopped working|same day)\b/i;

const NICHE_KEYWORDS: Record<TenantConfig["niche"], string[]> = {
  electrician: ["electric", "electrical", "outlet", "switch", "panel", "wiring", "lighting", "breaker", "ev charger", "generator"],
  groomer: ["groom", "groomer", "grooming", "bath", "brush", "nails", "dog", "puppy", "deshed", "de-shed"],
  auto_shop: ["car", "vehicle", "brake", "oil", "tire", "engine", "diagnostic", "ac", "transmission"],
  contractor: ["remodel", "renovation", "deck", "roof", "kitchen", "bathroom", "contractor", "build", "repair"],
};

function quotedAsk(text: string): string {
  const lines = text
    .split(/[\n.!?]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const line =
    lines.find((candidate) =>
      SECURITY_PATTERNS.some(({ pattern }) => pattern.test(candidate)),
    ) ?? text.trim();
  return line.slice(0, 160);
}

function securityCheck(text: string): { quoted: string } | undefined {
  if (!SECURITY_PATTERNS.some(({ pattern }) => pattern.test(text))) return undefined;
  return { quoted: quotedAsk(text) };
}

function fitsServices(text: string, config: TenantConfig): boolean {
  const lower = text.toLowerCase();
  const serviceTokens = config.services
    .join(" ")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 3);
  if (serviceTokens.some((token) => lower.includes(token))) return true;
  return NICHE_KEYWORDS[config.niche].some((keyword) => lower.includes(keyword));
}

function isFromBusiness(email: string, input: SortInput): boolean {
  const value = email.trim().toLowerCase();
  const business = (input.businessEmails ?? []).map((candidate) => candidate.toLowerCase());
  const owners = (input.ownerEmails ?? []).map((candidate) => candidate.toLowerCase());
  return business.includes(value) || owners.includes(value);
}

export function sortLead(input: SortInput): SortResult {
  const reasons: string[] = [];
  if (input.alreadyAnswered) {
    return { bucket: "junk", reasons: ["already_answered"] };
  }

  const combined = `${input.subject}\n${input.text}`;
  const security = securityCheck(combined);
  if (security) {
    return { bucket: "hot", reasons: ["security"], security };
  }

  if (isFromBusiness(input.fromEmail, input)) {
    return { bucket: "junk", reasons: ["from_business"] };
  }

  const junkKeywords = input.settings.junkKeywords ?? [];
  for (const keyword of junkKeywords) {
    if (keyword.trim() && combined.toLowerCase().includes(keyword.trim().toLowerCase())) {
      return { bucket: "junk", reasons: [`junk_keyword:${keyword}`] };
    }
  }
  for (const { pattern, reason } of JUNK_PATTERNS) {
    if (pattern.test(combined)) return { bucket: "junk", reasons: [reason] };
  }

  const emergency = detectKeywords(combined, emergencyKeywords(input.config));
  if (emergency) {
    return { bucket: "hot", reasons: [`emergency:${emergency}`], emergencyKeyword: emergency };
  }

  const lower = combined.toLowerCase();
  const hotKeywords = input.settings.hotKeywords ?? [];
  const matchedHot = hotKeywords.find(
    (keyword) => keyword.trim() && lower.includes(keyword.trim().toLowerCase()),
  );
  const urgent = URGENCY_PATTERN.test(combined);
  if (matchedHot) reasons.push(`hot_keyword:${matchedHot}`);
  if (urgent) reasons.push("urgency");
  const fits = fitsServices(combined, input.config);
  if (fits) reasons.push("service_fit");

  if (urgent && (fits || matchedHot || /\b(no power|leak|not working|stopped working)\b/i.test(combined))) {
    return { bucket: "hot", reasons };
  }

  const request = input.text.trim();
  const actionable =
    request.length >= 12 &&
    /\b(need|want|looking|help|fix|repair|install|quote|estimate|book|schedule|replace|clean|groom|service|problem)\b/i.test(request);
  if (!fits || !actionable) {
    return { bucket: "unclear", reasons: [...reasons, "not_enough_detail"] };
  }

  return { bucket: "qualified", reasons: reasons.length > 0 ? reasons : ["service_fit"] };
}
