import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import {
  getAccountSubscription,
  getAccountUsage,
  getSeatOverageState,
  isSubscriptionActive,
} from "@/lib/billing/limits";
import { PLANS, resolveEffectiveLimits } from "@/lib/billing/plans";
import { isBillplzConfigured } from "@/lib/billing/gateway";
import { supabaseAdmin } from "@/lib/ai/admin-client";

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const [subscription, usage, seatOverage, paymentsRes] = await Promise.all([
      getAccountSubscription(ctx.accountId),
      getAccountUsage(ctx.accountId),
      getSeatOverageState(ctx.accountId),
      supabaseAdmin()
        .from("billing_payments")
        .select(
          "id, plan_code, billing_cycle, amount_myr_sen, currency, status, provider, provider_ref, paid_at, created_at",
        )
        .eq("account_id", ctx.accountId)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);

    const effectiveLimits = resolveEffectiveLimits(
      subscription.plan_code,
      subscription.custom_limits,
    );

    return NextResponse.json({
      subscription,
      active: isSubscriptionActive(subscription),
      plan: PLANS[subscription.plan_code],
      limits: effectiveLimits,
      usage,
      seatOverage,
      payments: paymentsRes.data ?? [],
      gatewayConfigured: isBillplzConfigured(),
      duitnowWhatsapp: process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP ?? null,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
