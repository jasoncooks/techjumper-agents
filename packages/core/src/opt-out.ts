const OPT_OUT_KEYWORDS = new Set([
  "STOP",
  "STOPALL",
  "UNSUBSCRIBE",
  "CANCEL",
  "END",
  "QUIT",
  "REVOKE",
  "OPT OUT",
  "OPT-OUT",
]);

const OPT_IN_KEYWORDS = new Set(["START", "UNSTOP", "YES"]);

const HELP_KEYWORDS = new Set(["HELP", "INFO"]);

export function normalizeKeyword(body: string): string {
  return body
    .trim()
    .replace(/^[\s"'([{]+|[\s"')\]}.!?,]+$/g, "")
    .replace(/\s+/g, " ")
    .toUpperCase();
}

export function isOptOutKeyword(body: string): boolean {
  return OPT_OUT_KEYWORDS.has(normalizeKeyword(body));
}

export function isOptInKeyword(body: string): boolean {
  return OPT_IN_KEYWORDS.has(normalizeKeyword(body));
}

export function isHelpKeyword(body: string): boolean {
  return HELP_KEYWORDS.has(normalizeKeyword(body));
}
