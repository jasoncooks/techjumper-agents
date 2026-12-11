import type { Niche } from "../types.js";
import {
  deepMerge,
  tenantConfigSchema,
  type Hours,
  type TenantConfig,
  type Weekday,
} from "../tenant-config.js";

export type QualifyingField = "need" | "address" | "urgency" | "name" | "preferredTime";

export interface QualifyingQuestion {
  field: QualifyingField;
  prompt: string;
}

export interface NicheTemplate {
  niche: Niche;
  label: string;
  defaultServices: string[];
  tone: string;
  hours: Hours;
  requiredFields: QualifyingField[];
  qualifyingQuestions: QualifyingQuestion[];
  urgencyRules: string[];
  emergencyKeywords: string[];
  emergencyMessage: string;
  handoffKeywords: string[];
  defaultAgents: Record<string, boolean>;
  priceRanges: Record<string, string>;
}

const weekdayHours = { open: "07:00", close: "17:00" };
const weekdayHours9to5 = { open: "09:00", close: "17:00" };

const sharedHandoff = ["human", "real person", "call me", "speak to someone", "manager"];

export const nicheTemplates: Record<Niche, NicheTemplate> = {
  electrician: {
    niche: "electrician",
    label: "Electrician",
    defaultServices: [
      "Electrical repairs",
      "Outlet and switch installation",
      "Panel upgrades",
      "Lighting installation",
      "EV charger installation",
    ],
    tone: "friendly, plain-spoken, no jargon",
    hours: {
      mon: weekdayHours,
      tue: weekdayHours,
      wed: weekdayHours,
      thu: weekdayHours,
      fri: weekdayHours,
      sat: { open: "08:00", close: "14:00" },
      sun: { closed: true },
    },
    requiredFields: ["need", "address", "urgency", "name"],
    qualifyingQuestions: [
      { field: "need", prompt: "What electrical problem can we help with?" },
      { field: "address", prompt: "What is the service address?" },
      { field: "urgency", prompt: "How soon do you need someone?" },
      { field: "name", prompt: "What is your name?" },
      { field: "preferredTime", prompt: "What day and time works best for a visit?" },
    ],
    urgencyRules: [
      "If there is smoke, fire, a gas leak, or a shock hazard, treat it as an emergency and hand off to the owner.",
      "If the lead says urgent, asap, or today, note urgency and prioritize the visit.",
    ],
    emergencyKeywords: [
      "sparking",
      "sparks",
      "smoke",
      "burning smell",
      "burning",
      "shock",
      "electrical shock",
      "gas leak",
      "fire",
      "downed power line",
      "exposed wire",
    ],
    emergencyMessage:
      "This sounds like an electrical emergency. Please stay clear of the area and call 911 if there is fire, smoke, or danger. The owner has been alerted and will call you shortly.",
    handoffKeywords: sharedHandoff,
    defaultAgents: { intake: true, qualify: true, booking: true, "follow-up": false, "estimate-recovery": false, "instant-reply": false },
    priceRanges: {
      outlet: "$150-$350",
      panel: "$1,200-$3,500",
      lighting: "$200-$600",
      "ev charger": "$800-$2,200",
    },
  },
  groomer: {
    niche: "groomer",
    label: "Dog Groomer",
    defaultServices: ["Full groom", "Bath and brush", "Nail trim", "Puppy groom", "De-shedding"],
    tone: "warm, upbeat, and clear",
    hours: {
      mon: { open: "08:00", close: "18:00" },
      tue: { open: "08:00", close: "18:00" },
      wed: { open: "08:00", close: "18:00" },
      thu: { open: "08:00", close: "18:00" },
      fri: { open: "08:00", close: "18:00" },
      sat: { open: "09:00", close: "15:00" },
      sun: { closed: true },
    },
    requiredFields: ["need", "name"],
    qualifyingQuestions: [
      { field: "need", prompt: "What grooming service does your dog need?" },
      { field: "name", prompt: "What is your name and your dog's name?" },
      { field: "preferredTime", prompt: "What day and time works best?" },
    ],
    urgencyRules: [
      "If the dog is injured, bleeding, or overheated, treat it as an emergency and hand off to the owner.",
      "For holiday grooming requests, note the date and prioritize early booking.",
    ],
    emergencyKeywords: [
      "injured",
      "bleeding",
      "heatstroke",
      "seizure",
      "not breathing",
      "difficulty breathing",
      "choking",
      "unconscious",
      "poisoned",
      "broken bone",
      "emergency vet",
    ],
    emergencyMessage:
      "This sounds urgent. Please contact your emergency vet now if your dog is in distress. The owner has been alerted and will call you shortly.",
    handoffKeywords: sharedHandoff,
    defaultAgents: { intake: true, qualify: true, booking: true, "follow-up": false, "estimate-recovery": false, "instant-reply": false },
    priceRanges: { "full groom": "$70-$130", bath: "$45-$75", "nail trim": "$15-$30", puppy: "$50-$90" },
  },
  auto_shop: {
    niche: "auto_shop",
    label: "Auto Shop",
    defaultServices: ["Oil change", "Brake service", "Diagnostics", "Tire rotation", "AC service"],
    tone: "direct, helpful, and reassuring",
    hours: {
      mon: { open: "07:30", close: "17:30" },
      tue: { open: "07:30", close: "17:30" },
      wed: { open: "07:30", close: "17:30" },
      thu: { open: "07:30", close: "17:30" },
      fri: { open: "07:30", close: "17:30" },
      sat: { open: "08:00", close: "13:00" },
      sun: { closed: true },
    },
    requiredFields: ["need", "address", "urgency", "name"],
    qualifyingQuestions: [
      { field: "need", prompt: "What is the vehicle doing, and what service do you need?" },
      { field: "address", prompt: "Where is the vehicle located?" },
      { field: "urgency", prompt: "How soon do you need the vehicle looked at?" },
      { field: "name", prompt: "What is your name?" },
      { field: "preferredTime", prompt: "What day and time works best to bring it in?" },
    ],
    urgencyRules: [
      "If brakes have failed, the vehicle is smoking, or it is unsafe to drive, hand off to the owner immediately.",
      "If the lead needs a tow or is stranded, mark it urgent and alert the owner.",
    ],
    emergencyKeywords: [
      "brakes failed",
      "no brakes",
      "smoke",
      "fire",
      "unsafe to drive",
      "stranded",
      "burning smell",
      "fuel leak",
      "gas smell",
      "sparking",
      "wheel fell off",
    ],
    emergencyMessage:
      "This sounds unsafe. Please move to a safe place and call 911 if there is fire or danger. The owner has been alerted and will call you shortly.",
    handoffKeywords: sharedHandoff,
    defaultAgents: { intake: true, qualify: true, booking: true, "follow-up": false, "estimate-recovery": false, "instant-reply": false },
    priceRanges: { "oil change": "$60-$120", brakes: "$250-$700", diagnostic: "$100-$180", tires: "$80-$200" },
  },
  contractor: {
    niche: "contractor",
    label: "Contractor",
    defaultServices: ["Kitchen remodel", "Bathroom remodel", "Deck build", "Roofing", "General repairs"],
    tone: "confident, practical, and friendly",
    hours: {
      mon: weekdayHours9to5,
      tue: weekdayHours9to5,
      wed: weekdayHours9to5,
      thu: weekdayHours9to5,
      fri: weekdayHours9to5,
      sat: { open: "09:00", close: "13:00" },
      sun: { closed: true },
    },
    requiredFields: ["need", "address", "urgency", "name"],
    qualifyingQuestions: [
      { field: "need", prompt: "What project or repair can we help with?" },
      { field: "address", prompt: "What is the project address?" },
      { field: "urgency", prompt: "What is your ideal timeline?" },
      { field: "name", prompt: "What is your name?" },
      { field: "preferredTime", prompt: "What day and time works for a walkthrough?" },
    ],
    urgencyRules: [
      "If there is flooding, structural damage, a gas leak, or fire damage, hand off to the owner immediately.",
      "For projects with a hard deadline, note the date and prioritize the estimate visit.",
    ],
    emergencyKeywords: [
      "gas leak",
      "flooding",
      "structural damage",
      "fire",
      "collapse",
      "roof collapse",
      "smoke",
      "burning smell",
      "sparking",
      "exposed wiring",
      "electrical hazard",
    ],
    emergencyMessage:
      "This sounds like an emergency. Please leave the area and call 911 if anyone is in danger. The owner has been alerted and will call you shortly.",
    handoffKeywords: sharedHandoff,
    defaultAgents: { intake: true, qualify: true, booking: true, "follow-up": false, "estimate-recovery": false, "instant-reply": false },
    priceRanges: { kitchen: "$15,000-$60,000", bathroom: "$8,000-$30,000", deck: "$6,000-$20,000" },
  },
};

export function getNicheTemplate(niche: Niche): NicheTemplate {
  return nicheTemplates[niche];
}

export interface TenantTemplateResult {
  config: TenantConfig;
  agents: Array<{ agentId: string; enabled: boolean }>;
}

const baseConfig: TenantConfig = {
  businessName: "Your Business",
  niche: "electrician",
  timezone: "America/New_York",
  hours: nicheTemplates.electrician.hours,
  closedDates: [],
  services: [],
  tone: "friendly and plain-spoken",
  booking: { type: "link", url: "https://calendly.com/example" },
  ownerMobiles: [],
  quietHours: { start: "21:00", end: "08:00", allowLeadInitiated: true },
  handoff: { keywords: [], emergencyKeywords: [], notifyOwner: true },
  prices: { quoteFirmPrices: false, ranges: {} },
};

export function createTenantFromTemplate(
  niche: Niche,
  overrides: Partial<TenantConfig> = {},
): TenantTemplateResult {
  const template = getNicheTemplate(niche);
  const templateConfig: TenantConfig = {
    ...baseConfig,
    niche,
    businessName: overrides.businessName ?? baseConfig.businessName,
    hours: template.hours,
    services: template.defaultServices,
    tone: template.tone,
    prices: { quoteFirmPrices: false, ranges: template.priceRanges },
    handoff: {
      keywords: template.handoffKeywords,
      emergencyKeywords: template.emergencyKeywords,
      notifyOwner: true,
    },
  };
  const merged = deepMerge(templateConfig, overrides);
  const config = tenantConfigSchema.parse({ ...merged, niche });
  const agents = Object.entries(template.defaultAgents).map(([agentId, enabled]) => ({ agentId, enabled }));
  return { config, agents };
}

export function weekdayOrder(): Weekday[] {
  return ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
}
