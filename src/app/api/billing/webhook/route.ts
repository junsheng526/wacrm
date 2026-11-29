import { NextResponse } from "next/server";
import { verifyBillplzWebhook } from "@/lib/billing/gateway";
import { supabaseAdmin } from "@/lib/ai/admin-client";

/**
 * POST /api/billing/webhook
 *
 * Receives Billplz callback (application/x-www-form-urlencoded),
 * verifies HMAC-SHA256 X-Signature, records the payment, and
 * activates/extends `account_subscriptions`.
 */
export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  let params: Record<string, string> = {};

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const form = await request.formData();
    for (const [k, v] of form.entries()) {
      params[k] = typeof v === "string" ? v : "";
    }
  } else {
    const json = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    for (const [k, v] of Object.entries(json)) {
      params[k] = v == null ? "" : String(v);
    }
  }

  const verified = verifyBillplzWebhook(params);
  if (!verified) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const admin = supabaseAdmin();

  // Upsert payment audit record
  await admin.from("billing_payments").upsert(
    {
      account_id: verified.accountId,
      plan_code: verified.planCode,
      billing_cycle: verified.billingCycle,
      amount_myr_sen: verified.amountMyrSen,
      currency: "MYR",
      status: verified.paid ? "paid" : "failed",
      provider: verified.provider,
      provider_ref: verified.providerRef,
      paid_at: verified.paidAt,
    },
    { onConflict: "provider,provider_ref" },
  );

  if (verified.paid) {
    const daysToAdd = verified.billingCycle === "annual" ? 365 : 30;
    const { data: existing } = await admin
      .from("account_subscriptions")
      .select("current_period_end")
      .eq("account_id", verified.accountId)
      .maybeSingle();

    const baseTime =
      existing?.current_period_end &&
      Date.parse(existing.current_period_end) > Date.now()
        ? Date.parse(existing.current_period_end)
        : Date.now();

    const nextPeriodEnd = new Date(
      baseTime + daysToAdd * 24 * 60 * 60 * 1000,
    ).toISOString();

    await admin.from("account_subscriptions").upsert(
      {
        account_id: verified.accountId,
        plan_code: verified.planCode,
        status: "active",
        current_period_end: nextPeriodEnd,
        provider: verified.provider,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "account_id" },
    );
  }

  return NextResponse.json({ received: true });
}
