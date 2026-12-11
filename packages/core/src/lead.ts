import { z } from "zod";
import type { LeadFields } from "./types.js";
import type { TenantConfig } from "./tenant-config.js";
import { getNicheTemplate, type QualifyingField, type QualifyingQuestion } from "./niches/index.js";

export const REQUIRED_LEAD_FIELDS: QualifyingField[] = ["need", "address", "urgency", "name"];

export const leadExtractionSchema = z.object({
  name: z.string().min(1).optional(),
  need: z.string().min(1).optional(),
  address: z.string().min(1).optional(),
  urgency: z.string().min(1).optional(),
  preferredTime: z.string().min(1).optional(),
});
export type LeadExtraction = z.infer<typeof leadExtractionSchema>;

export function mergeLeadFields(current: LeadFields, update: Partial<LeadFields>): LeadFields {
  const merged: LeadFields = { ...current };
  for (const [key, value] of Object.entries(update)) {
    if (value === undefined || value === null || value === "") continue;
    merged[key] = value;
  }
  return merged;
}

export function requiredLeadFields(config: TenantConfig): QualifyingField[] {
  return getNicheTemplate(config.niche).requiredFields;
}

export function missingRequiredFields(
  fields: LeadFields,
  required: QualifyingField[] = REQUIRED_LEAD_FIELDS,
): QualifyingField[] {
  return required.filter((field) => {
    const value = fields[field];
    return typeof value !== "string" || value.trim() === "";
  });
}

export function nextQualifyingQuestion(config: TenantConfig, fields: LeadFields): QualifyingQuestion | null {
  const missing = new Set(missingRequiredFields(fields, requiredLeadFields(config)));
  const questions = getNicheTemplate(config.niche).qualifyingQuestions;
  return questions.find((question) => missing.has(question.field)) ?? null;
}

export function detectKeywords(body: string, keywords: string[]): string | null {
  const lower = body.toLowerCase();
  for (const keyword of keywords) {
    if (keyword && lower.includes(keyword.toLowerCase())) return keyword;
  }
  return null;
}

export function emergencyKeywords(config: TenantConfig): string[] {
  const template = getNicheTemplate(config.niche);
  const keywords = [...template.emergencyKeywords, ...config.handoff.emergencyKeywords]
    .map((keyword) => keyword.trim())
    .filter(Boolean);
  return [...new Set(keywords)];
}

export function pickPriceRange(config: TenantConfig, body: string): string | null {
  const lower = body.toLowerCase();
  for (const [key, range] of Object.entries(config.prices.ranges)) {
    if (lower.includes(key.toLowerCase())) return range;
  }
  return null;
}

export function countCapturedLeadFields(
  fields: LeadFields,
  required: QualifyingField[] = REQUIRED_LEAD_FIELDS,
): number {
  return required.filter((field) => {
    const value = fields[field];
    return typeof value === "string" && value.trim() !== "";
  }).length;
}

export function fallbackExtractLeadFields(userTexts: string[]): LeadExtraction {
  const combined = userTexts.join("\n");
  const lower = combined.toLowerCase();
  const result: LeadExtraction = {};

  const name = combined.match(/(?:i'm|i am|this is|my name is)\s+([A-Z][A-Za-z'-]+)/i);
  if (name?.[1]) result.name = name[1];

  const address = combined.match(
    /\b(\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+)*?\s+(?:st|street|ave|avenue|rd|road|blvd|boulevard|ln|lane|dr|drive|way|court|ct|place|pl)\b\.?)/i,
  );
  if (address?.[1]) result.address = address[1].replace(/\.$/, "");

  if (/\b(emergency|gas leak|fire|smoke|shock|bleeding|collapse)\b/.test(lower)) result.urgency = "emergency";
  else if (/\b(urgent|asap|right away|as soon as possible)\b/.test(lower)) result.urgency = "urgent";
  else if (/\btoday\b/.test(lower)) result.urgency = "today";
  else if (/\bsoon\b/.test(lower)) result.urgency = "soon";

  const dayTime = combined.match(
    /\b(tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+(?:at|around|by)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?/i,
  );
  const bareTime = combined.match(/\b(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i);
  if (dayTime?.[0]) result.preferredTime = dayTime[0];
  else if (bareTime?.[0]) result.preferredTime = bareTime[0];

  const needSource = userTexts.find((text) => /\b(my|need|looking|want|problem|help|outlet|leak|groom|car|project|repair)\b/i.test(text));
  if (needSource) {
    const cleaned = needSource
      .replace(/^(hi|hello|hey)[,!\s]+/i, "")
      .replace(/^(i'm|i am|this is)\s+[A-Z][A-Za-z'-]+[,.\s]+/i, "")
      .replace(/[.!?]+$/, "")
      .trim();
    if (cleaned) result.need = cleaned.slice(0, 200);
  }

  return result;
}
