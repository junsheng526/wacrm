import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { createBillplzCheckout, isBillplzConfigured } from "@/lib/billing/gateway";
import { PLANS, type BillingCycle } from "@/lib/billing/plans";
import { supabaseAdmin } from "@/lib/ai/admin-client";

function getSiteOrigin(request: Request): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  return new URL(request.url).origin;
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");

    if (!isBillplzConfigured()) {
      return NextResponse.json(
        {
          error:
            "Online FPX/card checkout is not configured yet. Please pay via DuitNow QR or contact support.",
        },
        { status: 503 },
      );
    }

    const body = (await request.json().catch(() => null)) as {
      planCode?: unknown;
      billingCycle?: unknown;
    } | null;

    const planCode = body?.planCode;
    const billingCycle: BillingCycle =
      body?.billingCycle === "annual" ? "annual" : "monthly";

    if (
      planCode !== "starter" &&
      planCode !== "pro" &&
      planCode !== "business"
    ) {
      return NextResponse.json(
        { error: "Invalid planCode. Must be starter, pro, or business." },
        { status: 400 },
      );
    }

    const plan = PLANS[planCode];
    const amountMyrSen =
      billingCycle === "annual" ? plan.annualMyrSen : plan.monthlyMyrSen;

    const { data: userRes } = await ctx.supabase.auth.getUser();
    const email = userRes.user?.email ?? "billing@example.com";
    const name =
      (userRes.user?.user_metadata?.full_name as string | undefined) ??
      email.split("@")[0] ??
      "Customer";

    const origin = getSiteOrigin(request);
    const bill = await createBillplzCheckout({
      accountId: ctx.accountId,
      email,
      name,
      planCode,
      billingCycle,
      amountMyrSen,
      callbackUrl: `${origin}/api/billing/webhook`,
      redirectUrl: `${origin}/settings/billing?checkout=returned`,
    });

    await supabaseAdmin().from("billing_payments").insert({
      account_id: ctx.accountId,
      plan_code: planCode,
      billing_cycle: billingCycle,
      amount_myr_sen: amountMyrSen,
      currency: "MYR",
      status: "pending",
      provider: bill.provider,
      provider_ref: bill.billId,
    });

    return NextResponse.json({
      billId: bill.billId,
      checkoutUrl: bill.checkoutUrl,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
