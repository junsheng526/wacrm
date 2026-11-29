// ============================================================
// Server-side Subscription & Plan Limit Enforcement
//
// Reads `account_subscriptions` via the service-role client so
// enforcement works uniformly in dashboard API routes, public API
// routes (/api/v1), and background jobs.
// ============================================================

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/ai/admin-client";
import {
  PLANS,
  resolveEffectiveLimits,
  type BillingProvider,
  type PlanCode,
  type PlanLimits,
  type SubscriptionStatus,
} from "./plans";

export interface AccountSubscriptionRecord {
  account_id: string;
  plan_code: PlanCode;
  status: SubscriptionStatus;
  current_period_end: string;
  provider: BillingProvider;
  provider_customer_id: string | null;
  provider_subscription_id: string | null;
  custom_limits: Partial<PlanLimits>;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccountUsageSnapshot {
  agents: number;
  contacts: number;
  broadcastsThisMonth: number;
}

export type LimitedResource =
  | "agents"
  | "contacts"
  | "broadcasts"
  | "automations"
  | "ai"
  | "public_api";

export class PlanLimitError extends Error {
  readonly status = 402;
  readonly code: string;

  constructor(message: string, code = "PLAN_LIMIT_EXCEEDED") {
    super(message);
    this.name = "PlanLimitError";
    this.code = code;
  }
}

export function planLimitErrorResponse(err: PlanLimitError): NextResponse {
  return NextResponse.json(
    { error: err.message, code: err.code },
    { status: err.status },
  );
}

/**
 * Fetch an account's subscription row. If missing (e.g. legacy DB
 * before migration 060), falls back to a synthetic active trial so
 * existing self-hosted deployments don't break.
 */
export async function getAccountSubscription(
  accountId: string,
): Promise<AccountSubscriptionRecord> {
  const admin = supabaseAdmin();
  const { data } = await admin
    .from("account_subscriptions")
    .select("*")
    .eq("account_id", accountId)
    .maybeSingle();

  if (data) {
    return data as AccountSubscriptionRecord;
  }

  const fallbackEnd = new Date(
    Date.now() + 14 * 24 * 60 * 60 * 1000,
  ).toISOString();

  return {
    account_id: accountId,
    plan_code: "trial",
    status: "trialing",
    current_period_end: fallbackEnd,
    provider: "manual",
    provider_customer_id: null,
    provider_subscription_id: null,
    custom_limits: {},
    notes: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export function isSubscriptionActive(sub: AccountSubscriptionRecord): boolean {
  if (sub.status === "suspended" || sub.status === "canceled") return false;
  const periodEnd = Date.parse(sub.current_period_end);
  if (Number.isFinite(periodEnd) && periodEnd < Date.now()) {
    return false;
  }
  return sub.status === "active" || sub.status === "trialing";
}

export async function getAccountUsage(
  accountId: string,
): Promise<AccountUsageSnapshot> {
  const admin = supabaseAdmin();
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);

  const [membersRes, contactsRes, broadcastsRes] = await Promise.all([
    admin
      .from("account_members")
      .select("user_id", { count: "exact", head: true })
      .eq("account_id", accountId),
    admin
      .from("contacts")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId),
    admin
      .from("broadcasts")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId)
      .gte("created_at", monthStart.toISOString()),
  ]);

  return {
    agents: membersRes.count ?? 0,
    contacts: contactsRes.count ?? 0,
    broadcastsThisMonth: broadcastsRes.count ?? 0,
  };
}

/**
 * Lightweight guard that only verifies the subscription is active
 * (not suspended, canceled, or expired). Use on core write routes
 * like sending WhatsApp messages.
 */
export async function assertSubscriptionActive(
  accountId: string,
): Promise<void> {
  const sub = await getAccountSubscription(accountId);
  if (!isSubscriptionActive(sub)) {
    throw new PlanLimitError(
      sub.status === "suspended"
        ? "This account is suspended. Contact support or renew in Settings -> Billing."
        : "Your subscription has expired. Please renew in Settings -> Billing.",
      "SUBSCRIPTION_INACTIVE",
    );
  }
}

/**
 * Throws `PlanLimitError` (HTTP 402) if the account's subscription is
 * inactive/expired or if adding `increment` units of `resource` would
 * exceed the effective plan quota.
 */
export async function assertWithinPlanLimit(
  accountId: string,
  resource: LimitedResource,
  increment = 1,
): Promise<void> {
  const sub = await getAccountSubscription(accountId);

  if (!isSubscriptionActive(sub)) {
    throw new PlanLimitError(
      "Your subscription is inactive or expired. Please renew in Settings -> Billing.",
      "SUBSCRIPTION_INACTIVE",
    );
  }

  const limits = resolveEffectiveLimits(sub.plan_code, sub.custom_limits);
  const planName = PLANS[sub.plan_code]?.name ?? sub.plan_code;

  if (resource === "automations" && !limits.automationsEnabled) {
    throw new PlanLimitError(
      `Automations are not included in the ${planName} plan. Upgrade to Pro to unlock automations.`,
      "FEATURE_NOT_IN_PLAN",
    );
  }
  if (resource === "ai" && !limits.aiEnabled) {
    throw new PlanLimitError(
      `AI Assistant is not included in the ${planName} plan. Upgrade to Pro to unlock AI.`,
      "FEATURE_NOT_IN_PLAN",
    );
  }
  if (resource === "public_api" && !limits.publicApiEnabled) {
    throw new PlanLimitError(
      `Public API access is not included in the ${planName} plan. Upgrade to Business to unlock API keys.`,
      "FEATURE_NOT_IN_PLAN",
    );
  }

  if (
    resource === "agents" ||
    resource === "contacts" ||
    resource === "broadcasts"
  ) {
    const usage = await getAccountUsage(accountId);
    if (resource === "agents" && usage.agents + increment > limits.maxAgents) {
      throw new PlanLimitError(
        `Agent limit reached (${usage.agents}/${limits.maxAgents} on ${planName}). Upgrade your plan to invite more teammates.`,
        "AGENT_LIMIT_REACHED",
      );
    }
    if (
      resource === "contacts" &&
      usage.contacts + increment > limits.maxContacts
    ) {
      throw new PlanLimitError(
        `Contact limit reached (${usage.contacts}/${limits.maxContacts} on ${planName}). Upgrade your plan to add more contacts.`,
        "CONTACT_LIMIT_REACHED",
      );
    }
    if (
      resource === "broadcasts" &&
      usage.broadcastsThisMonth + increment > limits.maxBroadcastsPerMonth
    ) {
      throw new PlanLimitError(
        `Monthly broadcast limit reached (${usage.broadcastsThisMonth}/${limits.maxBroadcastsPerMonth} on ${planName}). Upgrade your plan to send more broadcasts.`,
        "BROADCAST_LIMIT_REACHED",
      );
    }
  }
}
