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

/** Days an over-seat account can keep sending after a downgrade. */
export const SEAT_GRACE_DAYS = 7;

/** Extra keys stored inside `account_subscriptions.custom_limits` JSONB. */
export type CustomLimitsPayload = Partial<PlanLimits> & {
  seatGraceUntil?: string | null;
};

export interface SeatOverageState {
  overLimit: boolean;
  agents: number;
  maxAgents: number;
  excess: number;
  /** ISO timestamp when the grace window ends; null when not over limit. */
  graceUntil: string | null;
  /** True once grace has expired while still over the seat quota. */
  sendsLocked: boolean;
}

export class PlanLimitError extends Error {
  readonly status = 402;
  readonly code: string;

  constructor(message: string, code = "PLAN_LIMIT_EXCEEDED") {
    super(message);
    this.name = "PlanLimitError";
    this.code = code;
  }
}

function asCustomLimits(value: unknown): CustomLimitsPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as CustomLimitsPayload;
}

export function readSeatGraceUntil(customLimits: unknown): string | null {
  const raw = asCustomLimits(customLimits).seatGraceUntil;
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function withSeatGraceUntil(
  customLimits: unknown,
  seatGraceUntil: string | null,
): CustomLimitsPayload {
  const base = { ...asCustomLimits(customLimits) };
  if (seatGraceUntil) {
    base.seatGraceUntil = seatGraceUntil;
  } else {
    delete base.seatGraceUntil;
  }
  return base;
}

export function computeSeatGraceUntilIso(fromMs = Date.now()): string {
  return new Date(
    fromMs + SEAT_GRACE_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
}

/**
 * Seat overage after a plan downgrade: existing members stay, but
 * growth is blocked and outbound sends lock once the grace window ends.
 */
export async function getSeatOverageState(
  accountId: string,
): Promise<SeatOverageState> {
  const [sub, usage] = await Promise.all([
    getAccountSubscription(accountId),
    getAccountUsage(accountId),
  ]);
  const limits = resolveEffectiveLimits(sub.plan_code, sub.custom_limits);
  const excess = Math.max(0, usage.agents - limits.maxAgents);
  if (excess === 0) {
    return {
      overLimit: false,
      agents: usage.agents,
      maxAgents: limits.maxAgents,
      excess: 0,
      graceUntil: null,
      sendsLocked: false,
    };
  }

  let graceUntil = readSeatGraceUntil(sub.custom_limits);
  if (!graceUntil) {
    // First time we notice this overage (e.g. accounts already
    // over-seat before this feature shipped): start a fresh grace
    // window and persist it so the clock doesn't reset on every load.
    graceUntil = computeSeatGraceUntilIso();
    const admin = supabaseAdmin();
    void admin
      .from("account_subscriptions")
      .update({
        custom_limits: withSeatGraceUntil(sub.custom_limits, graceUntil),
        updated_at: new Date().toISOString(),
      })
      .eq("account_id", accountId)
      .then(({ error }) => {
        if (error) {
          console.error("[getSeatOverageState] persist grace failed:", error);
        }
      });
  }

  const graceEndMs = Date.parse(graceUntil);

  return {
    overLimit: true,
    agents: usage.agents,
    maxAgents: limits.maxAgents,
    excess,
    graceUntil,
    sendsLocked: Number.isFinite(graceEndMs) && graceEndMs <= Date.now(),
  };
}

/** Blocks outbound WhatsApp sends after seat-overage grace expires. */
export async function assertSeatOverageAllowsSends(
  accountId: string,
): Promise<void> {
  const state = await getSeatOverageState(accountId);
  if (!state.sendsLocked) return;
  throw new PlanLimitError(
    `Team seat limit exceeded (${state.agents}/${state.maxAgents}). Remove ${state.excess} teammate${state.excess === 1 ? "" : "s"} or upgrade your plan to resume sending.`,
    "SEAT_OVERAGE_LOCKED",
  );
}

/** Clears stored grace once the account is back under its seat quota. */
export async function clearSeatGraceIfUnderLimit(
  accountId: string,
): Promise<void> {
  const sub = await getAccountSubscription(accountId);
  if (!readSeatGraceUntil(sub.custom_limits)) return;

  const usage = await getAccountUsage(accountId);
  const limits = resolveEffectiveLimits(sub.plan_code, sub.custom_limits);
  if (usage.agents > limits.maxAgents) return;

  const admin = supabaseAdmin();
  await admin
    .from("account_subscriptions")
    .update({
      custom_limits: withSeatGraceUntil(sub.custom_limits, null),
      updated_at: new Date().toISOString(),
    })
    .eq("account_id", accountId);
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
      .from("profiles")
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
