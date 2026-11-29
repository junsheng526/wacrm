import { NextResponse } from "next/server";
import {
  requireSuperAdmin,
  SuperAdminAuthError,
} from "@/lib/auth/super-admin";
import { supabaseAdmin } from "@/lib/ai/admin-client";
import {
  computeSeatGraceUntilIso,
  getAccountUsage,
  withSeatGraceUntil,
} from "@/lib/billing/limits";
import {
  isPlanCode,
  isSubscriptionStatus,
  resolveEffectiveLimits,
  type PlanLimits,
} from "@/lib/billing/plans";

export async function GET() {
  try {
    await requireSuperAdmin();
    const admin = supabaseAdmin();

    const [accountsRes, subsRes, waRes, membersRes, contactsRes] =
      await Promise.all([
        admin
          .from("accounts")
          .select("id, name, default_currency, created_at")
          .order("created_at", { ascending: false }),
        admin.from("account_subscriptions").select("*"),
        admin
          .from("whatsapp_config")
          .select("account_id, phone_number_id, is_registered"),
        admin.from("profiles").select("account_id, account_role"),
        admin.from("contacts").select("account_id"),
      ]);

    const subsByAccount = new Map(
      (subsRes.data ?? []).map((s) => [s.account_id as string, s]),
    );
    const waByAccount = new Map(
      (waRes.data ?? []).map((w) => [w.account_id as string, w]),
    );

    const agentCounts = new Map<string, number>();
    for (const m of membersRes.data ?? []) {
      const id = m.account_id as string;
      agentCounts.set(id, (agentCounts.get(id) ?? 0) + 1);
    }

    const contactCounts = new Map<string, number>();
    for (const c of contactsRes.data ?? []) {
      const id = c.account_id as string;
      contactCounts.set(id, (contactCounts.get(id) ?? 0) + 1);
    }

    const tenants = (accountsRes.data ?? []).map((acc) => {
      const sub = subsByAccount.get(acc.id);
      const wa = waByAccount.get(acc.id);
      return {
        id: acc.id,
        name: acc.name,
        default_currency: acc.default_currency,
        created_at: acc.created_at,
        whatsapp_connected: Boolean(wa?.phone_number_id),
        agents: agentCounts.get(acc.id) ?? 0,
        contacts: contactCounts.get(acc.id) ?? 0,
        subscription: sub ?? {
          account_id: acc.id,
          plan_code: "trial",
          status: "trialing",
          current_period_end: null,
          provider: "manual",
          custom_limits: {},
          notes: null,
        },
      };
    });

    return NextResponse.json({ tenants });
  } catch (err) {
    if (err instanceof SuperAdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[GET /api/admin/accounts]", err);
    return NextResponse.json(
      { error: "Failed to load tenant accounts" },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const operator = await requireSuperAdmin();
    const body = (await request.json().catch(() => null)) as {
      accountId?: string;
      planCode?: string;
      status?: string;
      extendDays?: number;
      manualAmountMyr?: number;
      manualRef?: string;
      notes?: string;
      customLimits?: Partial<PlanLimits>;
    } | null;

    if (!body?.accountId) {
      return NextResponse.json(
        { error: "accountId is required" },
        { status: 400 },
      );
    }

    const admin = supabaseAdmin();
    const { data: existing } = await admin
      .from("account_subscriptions")
      .select("*")
      .eq("account_id", body.accountId)
      .maybeSingle();

    const planCode = isPlanCode(body.planCode)
      ? body.planCode
      : (existing?.plan_code ?? "trial");

    const status = isSubscriptionStatus(body.status)
      ? body.status
      : (existing?.status ?? "active");

    let currentPeriodEnd =
      existing?.current_period_end ??
      new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

    if (typeof body.extendDays === "number" && body.extendDays > 0) {
      const base =
        Date.parse(currentPeriodEnd) > Date.now()
          ? Date.parse(currentPeriodEnd)
          : Date.now();
      currentPeriodEnd = new Date(
        base + body.extendDays * 24 * 60 * 60 * 1000,
      ).toISOString();
    }

    let customLimits = body.customLimits ?? existing?.custom_limits ?? {};
    const nextLimits = resolveEffectiveLimits(planCode, customLimits);
    const usage = await getAccountUsage(body.accountId);
    const planChanged =
      Boolean(body.planCode) && body.planCode !== existing?.plan_code;

    if (usage.agents > nextLimits.maxAgents) {
      // Downgrade (or any plan change) that leaves the account over
      // seats: start / refresh the 7-day send grace window.
      if (planChanged || !existing) {
        customLimits = withSeatGraceUntil(
          customLimits,
          computeSeatGraceUntilIso(),
        );
      }
    } else {
      customLimits = withSeatGraceUntil(customLimits, null);
    }

    const { data: updated, error } = await admin
      .from("account_subscriptions")
      .upsert(
        {
          account_id: body.accountId,
          plan_code: planCode,
          status,
          current_period_end: currentPeriodEnd,
          provider: existing?.provider ?? "manual",
          custom_limits: customLimits,
          notes: body.notes ?? existing?.notes ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "account_id" },
      )
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Optionally log a manual DuitNow / bank transfer receipt
    if (
      typeof body.manualAmountMyr === "number" &&
      body.manualAmountMyr > 0
    ) {
      await admin.from("billing_payments").insert({
        account_id: body.accountId,
        plan_code: planCode,
        billing_cycle:
          body.extendDays && body.extendDays >= 300 ? "annual" : "monthly",
        amount_myr_sen: Math.round(body.manualAmountMyr * 100),
        currency: "MYR",
        status: "paid",
        provider: "manual",
        provider_ref: body.manualRef?.trim() || `manual-${Date.now()}`,
        metadata: { recorded_by: operator.email },
        paid_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({ subscription: updated });
  } catch (err) {
    if (err instanceof SuperAdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[PATCH /api/admin/accounts]", err);
    return NextResponse.json(
      { error: "Failed to update tenant subscription" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    await requireSuperAdmin();
    const body = (await request.json().catch(() => null)) as {
      email?: string;
      password?: string;
      companyName?: string;
      planCode?: string;
      durationDays?: number;
    } | null;

    const email = body?.email?.trim().toLowerCase() ?? "";
    const password = body?.password ?? "";
    const companyName = body?.companyName?.trim() ?? "";

    if (!email || !email.includes("@")) {
      return NextResponse.json(
        { error: "A valid owner email is required" },
        { status: 400 },
      );
    }
    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters" },
        { status: 400 },
      );
    }

    const planCode = isPlanCode(body?.planCode) ? body.planCode : "trial";
    const durationDays =
      typeof body?.durationDays === "number" && body.durationDays > 0
        ? body.durationDays
        : planCode === "trial"
          ? 14
          : 30;

    const admin = supabaseAdmin();
    const { data: createdUser, error: userErr } =
      await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: companyName || email.split("@")[0],
        },
      });

    if (userErr || !createdUser.user) {
      return NextResponse.json(
        { error: userErr?.message ?? "Failed to create user" },
        { status: 400 },
      );
    }

    // Look up the auto-provisioned account for this new user
    const { data: member } = await admin
      .from("account_members")
      .select("account_id")
      .eq("user_id", createdUser.user.id)
      .limit(1)
      .maybeSingle();

    if (member?.account_id) {
      if (companyName) {
        await admin
          .from("accounts")
          .update({ name: companyName })
          .eq("id", member.account_id);
      }

      const periodEnd = new Date(
        Date.now() + durationDays * 24 * 60 * 60 * 1000,
      ).toISOString();

      await admin.from("account_subscriptions").upsert(
        {
          account_id: member.account_id,
          plan_code: planCode,
          status: planCode === "trial" ? "trialing" : "active",
          current_period_end: periodEnd,
          provider: "manual",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "account_id" },
      );
    }

    return NextResponse.json(
      {
        userId: createdUser.user.id,
        email: createdUser.user.email,
        accountId: member?.account_id ?? null,
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof SuperAdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[POST /api/admin/accounts]", err);
    return NextResponse.json(
      { error: "Failed to create tenant account" },
      { status: 500 },
    );
  }
}
