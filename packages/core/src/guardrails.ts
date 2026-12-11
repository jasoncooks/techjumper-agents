export interface GuardrailOptions {
  bookingUrl?: string;
  maxChars?: number;
}

export interface GuardrailResult {
  ok: boolean;
  reason?: string;
}

const FIRM_PRICE_PATTERNS = [
  /guarantee/i,
  /(?:it(?:'s| is)|that(?:'s| is)|total|price is|cost is|we charge)\s+\$\s?\d/i,
  /\$\s?\d[\d,]*(?:\.\d{2})?\s*(?:flat|firm|guaranteed|exactly|total)/i,
];

const ESCALATION_CLAIM_PATTERNS = [
  /\b(?:alert|notify|inform)(?:ed|ing)?\s+(?:the\s+)?owner\b/i,
  /\bowner\s+(?:has\s+been|is\s+being|will\s+be|was)\s+(?:alerted|notified|informed|contacted)\b/i,
  /\b(?:flag|mark)(?:ged|ging)?\s+(?:this|it)?\s*(?:as\s+)?(?:an\s+)?urgent\b/i,
  /\b(?:escalat)(?:e|ed|ing)\b/i,
  /\b(?:have|having)\s+(?:the\s+)?owner\s+(?:call|contact|reach out)\b/i,
  /\bowner\s+(?:will|is going to)\s+(?:call|contact|text)\s+you\b/i,
];

/**
 * Normalize outbound SMS copy so it stays in GSM-7 where possible. This replaces
 * typographic punctuation, collapses whitespace, and removes emoji, which keeps
 * messages to fewer segments and preserves the no em dash rule.
 */
export function normalizeSmsText(input: string): string {
  let text = input
    .replace(/[\u00a0\u2009\u202f]/g, " ")
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[\u2022\u00b7\u25cf]/g, "-")
    .replace(/(\d)\u2013(\d)/g, "$1-$2")
    .replace(/[\u2012\u2013\u2014\u2015]/g, ", ")
    .replace(/[\u{1f000}-\u{1faff}\u{1fc00}-\u{1fffd}\u{2600}-\u{27bf}\u{fe00}-\u{fe0f}\u{200d}\u{20e3}\u{e0020}-\u{e007f}]/gu, "")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([,;:])\s*\1+/g, "$1")
    .replace(/,\s*,/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim();

  text = text.replace(/^[,;:]\s*/, "").replace(/\s*[,;:]$/, "");
  return text;
}

export function claimsEscalation(text: string): boolean {
  return ESCALATION_CLAIM_PATTERNS.some((pattern) => pattern.test(text));
}

export function validateOutbound(text: string, options: GuardrailOptions = {}): GuardrailResult {
  const maxChars = options.maxChars ?? 320;
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, reason: "empty reply" };
  if (trimmed.length > maxChars) return { ok: false, reason: `reply exceeds ${maxChars} characters` };

  const links = trimmed.match(/https?:\/\/[^\s)]+/gi) ?? [];
  for (const link of links) {
    if (!options.bookingUrl || !link.startsWith(options.bookingUrl)) {
      return { ok: false, reason: `link not allowed: ${link}` };
    }
  }

  for (const pattern of FIRM_PRICE_PATTERNS) {
    if (pattern.test(trimmed)) return { ok: false, reason: "firm price claim" };
  }

  return { ok: true };
}
