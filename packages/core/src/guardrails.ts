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
