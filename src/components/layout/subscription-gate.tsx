"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { PlanLimits } from "@/lib/billing/plans";

interface SubState {
  active: boolean;
  status: string;
  planCode: string;
  limits: PlanLimits;
  duitnowWhatsapp: string | null;
}

export function SubscriptionGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [sub, setSub] = useState<SubState | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/billing/subscription")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.subscription && data?.limits) {
          setSub({
            active: Boolean(data.active),
            status: data.subscription.status,
            planCode: data.subscription.plan_code,
            limits: data.limits,
            duitnowWhatsapp: data.duitnowWhatsapp ?? null,
          });
        }
      })
      .catch(() => {
        // Fail open on transient network error; server-side guards still enforce.
      });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  if (!sub) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  const isBillingPage = pathname?.startsWith("/settings/billing");

  // 1. Account suspended / expired -> lock all pages except /settings/billing
  if (!sub.active) {
    if (isBillingPage) {
      return (
        <>
          <div className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {sub.status === "suspended"
              ? "This account is currently suspended. Renew or contact support to reactivate."
              : "Your subscription or trial has expired. Please renew below to regain full access."}
          </div>
          {children}
        </>
      );
    }

    return (
      <div className="mx-auto flex max-w-md flex-col items-center justify-center py-20 text-center">
        <div className="rounded-xl border bg-card p-8 shadow-sm">
          <h2 className="text-xl font-semibold">
            {sub.status === "suspended"
              ? "Account Suspended"
              : "Subscription Expired"}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {sub.status === "suspended"
              ? "Your workspace has been suspended by the administrator. Please renew your plan or contact support to restore access."
              : "Your subscription period has ended. Renew your plan to continue using your WhatsApp CRM."}
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <Link
              href="/settings/billing"
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              Go to Billing &amp; Renew
            </Link>
            {sub.duitnowWhatsapp && (
              <a
                href={`https://wa.me/${sub.duitnowWhatsapp.replace(/\D/g, "")}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-md border px-4 py-2 text-sm font-medium hover:bg-accent"
              >
                Contact Support on WhatsApp
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 2. Plan feature gates (e.g., Starter plan trying to open Automations or AI)
  const blockedByAutomations =
    !sub.limits.automationsEnabled &&
    (pathname?.startsWith("/automations") || pathname?.startsWith("/flows"));
  const blockedByAi =
    !sub.limits.aiEnabled && pathname?.startsWith("/agents");

  if (blockedByAutomations || blockedByAi) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center justify-center py-20 text-center">
        <div className="rounded-xl border bg-card p-8 shadow-sm">
          <h2 className="text-xl font-semibold">Upgrade to Pro</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {blockedByAi
              ? "AI Assistant is not included in your current plan. Upgrade to Pro to unlock AI drafts and auto-replies."
              : "Automations & Flows are not included in your current plan. Upgrade to Pro to automate your WhatsApp workflows."}
          </p>
          <div className="mt-6">
            <Link
              href="/settings/billing"
              className="inline-block rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              View Plans &amp; Upgrade
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
