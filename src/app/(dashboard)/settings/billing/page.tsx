"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  PLANS,
  PAID_PLAN_CODES,
  formatMyrFromSen,
  type BillingCycle,
  type PlanCode,
  type PlanLimits,
} from "@/lib/billing/plans";

interface SubscriptionData {
  subscription: {
    account_id: string;
    plan_code: PlanCode;
    status: string;
    current_period_end: string;
    provider: string;
  };
  active: boolean;
  limits: PlanLimits;
  usage: {
    agents: number;
    contacts: number;
    broadcastsThisMonth: number;
  };
  payments: Array<{
    id: string;
    plan_code: PlanCode;
    billing_cycle: string;
    amount_myr_sen: number;
    status: string;
    provider: string;
    provider_ref: string | null;
    paid_at: string | null;
    created_at: string;
  }>;
  gatewayConfigured: boolean;
  duitnowWhatsapp: string | null;
}

function formatMalaysiaDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-MY", {
      dateStyle: "medium",
      timeZone: "Asia/Kuala_Lumpur",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function BillingSettingsPage() {
  const [data, setData] = useState<SubscriptionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [checkingOut, setCheckingOut] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/billing/subscription")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("Failed"))))
      .then((json: SubscriptionData) => setData(json))
      .catch(() => toast.error("Failed to load billing details"))
      .finally(() => setLoading(false));
  }, []);

  function openDuitNowWhatsApp(planCode?: Exclude<PlanCode, "trial">) {
    if (!data?.duitnowWhatsapp) {
      toast.error("Support WhatsApp number is not configured yet");
      return;
    }
    const plan = planCode ? PLANS[planCode] : null;
    const priceSen = plan
      ? cycle === "annual"
        ? plan.annualMyrSen
        : plan.monthlyMyrSen
      : null;
    const message = plan
      ? `Hi Codify Studio, I would like to pay via DuitNow/Bank Transfer for the ${plan.name} plan (${cycle}, ${formatMyrFromSen(priceSen ?? 0)}). Account ID: ${data.subscription.account_id}`
      : `Hi Codify Studio, I would like to pay via DuitNow/Bank Transfer for account ${data.subscription.account_id}`;
    window.open(
      `https://wa.me/${data.duitnowWhatsapp.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`,
      "_blank",
      "noopener,noreferrer",
    );
  }

  async function handleCheckout(planCode: Exclude<PlanCode, "trial">) {
    // Soft-launch path: no Billplz yet → open WhatsApp for DuitNow / bank transfer.
    if (!data?.gatewayConfigured) {
      openDuitNowWhatsApp(planCode);
      return;
    }

    setCheckingOut(planCode);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planCode, billingCycle: cycle }),
      });
      const json = (await res.json()) as {
        checkoutUrl?: string;
        error?: string;
      };
      if (!res.ok || !json.checkoutUrl) {
        toast.error(json.error ?? "Unable to start checkout");
        return;
      }
      window.location.href = json.checkoutUrl;
    } catch {
      toast.error("Network error starting checkout");
    } finally {
      setCheckingOut(null);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl p-6 text-sm text-muted-foreground">
        Loading subscription details...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-5xl p-6 text-sm text-destructive">
        Could not load billing information.
      </div>
    );
  }

  const { subscription, active, limits, usage, payments } = data;
  const currentPlan = PLANS[subscription.plan_code] ?? PLANS.trial;

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Billing &amp; Subscription
        </h1>
        <p className="text-sm text-muted-foreground">
          Manage your plan, usage quotas, FPX/card checkout, and DuitNow
          payments (MYR).
        </p>
      </div>

      {/* Current plan summary */}
      <div className="rounded-lg border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-medium">{currentPlan.name}</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  active
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                    : "bg-destructive/15 text-destructive"
                }`}
              >
                {subscription.status.toUpperCase()}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Valid until{" "}
              <span className="font-medium text-foreground">
                {formatMalaysiaDate(subscription.current_period_end)}
              </span>{" "}
              (MYT / UTC+8)
            </p>
          </div>
          {data.duitnowWhatsapp && (
            <button
              type="button"
              onClick={() => openDuitNowWhatsApp()}
              className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-accent"
            >
              Pay via DuitNow / Bank Transfer
            </button>
          )}
        </div>

        {/* Usage meters */}
        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          {[
            { label: "Team Agents", used: usage.agents, max: limits.maxAgents },
            {
              label: "Contacts",
              used: usage.contacts,
              max: limits.maxContacts,
            },
            {
              label: "Broadcasts (This Month)",
              used: usage.broadcastsThisMonth,
              max: limits.maxBroadcastsPerMonth,
            },
          ].map((item) => {
            const pct = Math.min(100, Math.round((item.used / item.max) * 100));
            return (
              <div key={item.label} className="rounded-md border p-3">
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">{item.label}</span>
                  <span className="font-medium">
                    {item.used.toLocaleString()} / {item.max.toLocaleString()}
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full ${
                      pct >= 90 ? "bg-destructive" : "bg-primary"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Plan selector */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-medium">Available Plans (MYR)</h2>
          <div className="inline-flex rounded-md border p-1 text-xs">
            <button
              type="button"
              onClick={() => setCycle("monthly")}
              className={`rounded px-3 py-1 font-medium ${
                cycle === "monthly"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground"
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setCycle("annual")}
              className={`rounded px-3 py-1 font-medium ${
                cycle === "annual"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground"
              }`}
            >
              Annual (2 months free)
            </button>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {PAID_PLAN_CODES.map((code) => {
            const plan = PLANS[code];
            const priceSen =
              cycle === "annual" ? plan.annualMyrSen : plan.monthlyMyrSen;
            const isCurrent = subscription.plan_code === code && active;

            return (
              <div
                key={code}
                className={`flex flex-col justify-between rounded-lg border bg-card p-5 ${
                  plan.highlighted ? "ring-2 ring-primary" : ""
                }`}
              >
                <div>
                  <h3 className="text-base font-semibold">{plan.name}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {plan.tagline}
                  </p>
                  <div className="mt-4 text-2xl font-bold">
                    {formatMyrFromSen(priceSen)}
                    <span className="text-xs font-normal text-muted-foreground">
                      /{cycle === "annual" ? "year" : "month"}
                    </span>
                  </div>
                  <ul className="mt-4 space-y-1.5 text-xs text-muted-foreground">
                    <li>Up to {plan.limits.maxAgents} agents</li>
                    <li>
                      Up to {plan.limits.maxContacts.toLocaleString()} contacts
                    </li>
                    <li>
                      {plan.limits.maxBroadcastsPerMonth.toLocaleString()}{" "}
                      broadcasts/month
                    </li>
                    <li>
                      Automations &amp; AI:{" "}
                      {plan.limits.automationsEnabled ? "Included" : "—"}
                    </li>
                    <li>
                      Public API:{" "}
                      {plan.limits.publicApiEnabled ? "Included" : "—"}
                    </li>
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={
                    checkingOut !== null ||
                    (!data.gatewayConfigured && !data.duitnowWhatsapp)
                  }
                  onClick={() => handleCheckout(code)}
                  className="mt-6 w-full rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {checkingOut === code
                    ? "Redirecting..."
                    : data.gatewayConfigured
                      ? isCurrent
                        ? "Renew / Extend"
                        : "Pay via FPX / Card"
                      : isCurrent
                        ? "Renew via DuitNow"
                        : "Contact Support (DuitNow)"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Payment history */}
      <div className="rounded-lg border bg-card p-5">
        <h2 className="text-base font-medium">Payment History</h2>
        {payments.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No payments recorded yet.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Plan</th>
                  <th className="py-2 pr-4">Amount</th>
                  <th className="py-2 pr-4">Provider</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-4">
                      {formatMalaysiaDate(p.paid_at ?? p.created_at)}
                    </td>
                    <td className="py-2 pr-4 capitalize">
                      {p.plan_code} ({p.billing_cycle})
                    </td>
                    <td className="py-2 pr-4 font-medium">
                      {formatMyrFromSen(p.amount_myr_sen)}
                    </td>
                    <td className="py-2 pr-4 capitalize">{p.provider}</td>
                    <td className="py-2 capitalize">{p.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
