// ============================================================
// SaaS Plan Definitions (Malaysia — MYR)
//
// Single source of truth for subscription tiers, pricing (in MYR
// sen so gateway amounts are always exact integers), and quotas.
// ============================================================

export type PlanCode = "trial" | "starter" | "pro" | "business";
export type SubscriptionStatus =
  | "trialing"
  | "active"
  | "past_due"
  | "suspended"
  | "canceled";
export type BillingCycle = "monthly" | "annual";
export type BillingProvider = "billplz" | "toyyibpay" | "curlec" | "manual";

export interface PlanLimits {
  maxAgents: number;
  maxContacts: number;
  maxBroadcastsPerMonth: number;
  automationsEnabled: boolean;
  aiEnabled: boolean;
  publicApiEnabled: boolean;
}

export interface PlanDefinition {
  code: PlanCode;
  name: string;
  tagline: string;
  /** Monthly price in MYR sen (e.g. 9900 = RM99.00). */
  monthlyMyrSen: number;
  /** Annual price in MYR sen (2 months free). */
  annualMyrSen: number;
  limits: PlanLimits;
  highlighted?: boolean;
}

export const PLANS: Record<PlanCode, PlanDefinition> = {
  trial: {
    code: "trial",
    name: "Free Trial (14 Days)",
    tagline: "Try the shared inbox, contacts, and broadcasts risk-free.",
    monthlyMyrSen: 0,
    annualMyrSen: 0,
    limits: {
      maxAgents: 3,
      maxContacts: 500,
      maxBroadcastsPerMonth: 200,
      automationsEnabled: true,
      aiEnabled: true,
      publicApiEnabled: false,
    },
  },
  starter: {
    code: "starter",
    name: "Starter",
    tagline: "For small Malaysian teams managing one WhatsApp number.",
    monthlyMyrSen: 9900, // RM99/mo
    annualMyrSen: 99000, // RM990/yr (2 months free)
    limits: {
      maxAgents: 3,
      maxContacts: 2000,
      maxBroadcastsPerMonth: 1000,
      automationsEnabled: false,
      aiEnabled: false,
      publicApiEnabled: false,
    },
  },
  pro: {
    code: "pro",
    name: "Pro",
    tagline: "For growing SMEs with sales pipelines, automations, and AI.",
    monthlyMyrSen: 24900, // RM249/mo
    annualMyrSen: 249000, // RM2,490/yr (2 months free)
    limits: {
      maxAgents: 10,
      maxContacts: 15000,
      maxBroadcastsPerMonth: 10000,
      automationsEnabled: true,
      aiEnabled: true,
      publicApiEnabled: false,
    },
    highlighted: true,
  },
  business: {
    code: "business",
    name: "Business",
    tagline: "High-volume teams needing API access and priority support.",
    monthlyMyrSen: 49900, // RM499/mo
    annualMyrSen: 499000, // RM4,990/yr (2 months free)
    limits: {
      maxAgents: 25,
      maxContacts: 100000,
      maxBroadcastsPerMonth: 50000,
      automationsEnabled: true,
      aiEnabled: true,
      publicApiEnabled: true,
    },
  },
};

export const PAID_PLAN_CODES: readonly Exclude<PlanCode, "trial">[] = [
  "starter",
  "pro",
  "business",
] as const;

export function isPlanCode(value: unknown): value is PlanCode {
  return typeof value === "string" && value in PLANS;
}

export function isSubscriptionStatus(
  value: unknown,
): value is SubscriptionStatus {
  return (
    value === "trialing" ||
    value === "active" ||
    value === "past_due" ||
    value === "suspended" ||
    value === "canceled"
  );
}

/** Merge default plan limits with any per-account custom overrides. */
export function resolveEffectiveLimits(
  planCode: PlanCode,
  customLimits?: Partial<PlanLimits> | null,
): PlanLimits {
  const base = PLANS[planCode]?.limits ?? PLANS.trial.limits;
  if (!customLimits || typeof customLimits !== "object") return base;
  return {
    maxAgents:
      typeof customLimits.maxAgents === "number"
        ? customLimits.maxAgents
        : base.maxAgents,
    maxContacts:
      typeof customLimits.maxContacts === "number"
        ? customLimits.maxContacts
        : base.maxContacts,
    maxBroadcastsPerMonth:
      typeof customLimits.maxBroadcastsPerMonth === "number"
        ? customLimits.maxBroadcastsPerMonth
        : base.maxBroadcastsPerMonth,
    automationsEnabled:
      typeof customLimits.automationsEnabled === "boolean"
        ? customLimits.automationsEnabled
        : base.automationsEnabled,
    aiEnabled:
      typeof customLimits.aiEnabled === "boolean"
        ? customLimits.aiEnabled
        : base.aiEnabled,
    publicApiEnabled:
      typeof customLimits.publicApiEnabled === "boolean"
        ? customLimits.publicApiEnabled
        : base.publicApiEnabled,
  };
}

/** Format sen integer as RM string (e.g., 24900 -> "RM249"). */
export function formatMyrFromSen(sen: number): string {
  const rm = sen / 100;
  return Number.isInteger(rm) ? `RM${rm.toLocaleString("en-MY")}` : `RM${rm.toFixed(2)}`;
}
