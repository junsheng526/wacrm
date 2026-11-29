"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CodifyLogo } from "@/components/brand/codify-logo";
import type { PlanCode, SubscriptionStatus } from "@/lib/billing/plans";

interface TenantRow {
  id: string;
  name: string;
  default_currency: string;
  created_at: string;
  whatsapp_connected: boolean;
  agents: number;
  contacts: number;
  subscription: {
    plan_code: PlanCode;
    status: SubscriptionStatus;
    current_period_end: string | null;
    provider: string;
    notes: string | null;
  };
}

function formatMYDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-MY", {
      dateStyle: "medium",
      timeZone: "Asia/Kuala_Lumpur",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function SuperAdminPage() {
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function loadTenants() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/accounts");
      const json = (await res.json()) as {
        tenants?: TenantRow[];
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Access denied");
        return;
      }
      setTenants(json.tenants ?? []);
    } catch {
      setError("Failed to load tenants");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadTenants();
  }, []);

  async function updateTenant(
    accountId: string,
    payload: {
      planCode?: PlanCode;
      status?: SubscriptionStatus;
      extendDays?: number;
      manualAmountMyr?: number;
      manualRef?: string;
    },
  ) {
    setBusyId(accountId);
    try {
      const res = await fetch("/api/admin/accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId, ...payload }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Update failed");
        return;
      }
      toast.success("Tenant subscription updated");
      await loadTenants();
    } catch {
      toast.error("Network error");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-8 text-sm text-muted-foreground">
        Loading back-office portal...
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-6xl p-8">
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          {error}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">
        <div className="space-y-1">
          <CodifyLogo size="md" />
          <h1 className="pt-1 text-xl font-semibold tracking-tight">
            SaaS Back-Office Portal
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage subscribed companies, DuitNow/bank transfer activations, and
            account status.
          </p>
        </div>
        <button
          type="button"
          onClick={loadTenants}
          className="rounded-md border px-3 py-1.5 text-sm hover:bg-accent"
        >
          Refresh
        </button>
      </div>

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="p-3">Company</th>
              <th className="p-3">WhatsApp</th>
              <th className="p-3">Usage</th>
              <th className="p-3">Plan &amp; Status</th>
              <th className="p-3">Expiry (MYT)</th>
              <th className="p-3">Quick Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {tenants.map((t) => {
              const isBusy = busyId === t.id;
              return (
                <tr key={t.id}>
                  <td className="p-3">
                    <div className="font-medium">{t.name}</div>
                    <div className="text-xs text-muted-foreground">{t.id}</div>
                  </td>
                  <td className="p-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        t.whatsapp_connected
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {t.whatsapp_connected ? "Connected" : "Not linked"}
                    </span>
                  </td>
                  <td className="p-3 text-xs text-muted-foreground">
                    <div>{t.agents} agents</div>
                    <div>{t.contacts.toLocaleString()} contacts</div>
                  </td>
                  <td className="p-3">
                    <select
                      disabled={isBusy}
                      value={t.subscription.plan_code}
                      onChange={(e) =>
                        updateTenant(t.id, {
                          planCode: e.target.value as PlanCode,
                        })
                      }
                      className="rounded border bg-background px-2 py-1 text-xs"
                    >
                      <option value="trial">Trial</option>
                      <option value="starter">Starter (RM99)</option>
                      <option value="pro">Pro (RM249)</option>
                      <option value="business">Business (RM499)</option>
                    </select>
                    <div className="mt-1 text-xs uppercase text-muted-foreground">
                      {t.subscription.status}
                    </div>
                  </td>
                  <td className="p-3 text-xs">
                    {formatMYDate(t.subscription.current_period_end)}
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          updateTenant(t.id, {
                            status: "active",
                            extendDays: 30,
                          })
                        }
                        className="rounded border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50"
                      >
                        +30d Active
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          updateTenant(t.id, {
                            status: "active",
                            extendDays: 365,
                          })
                        }
                        className="rounded border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50"
                      >
                        +1yr Active
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          updateTenant(t.id, {
                            status:
                              t.subscription.status === "suspended"
                                ? "active"
                                : "suspended",
                          })
                        }
                        className="rounded border border-destructive/40 px-2 py-1 text-xs text-destructive hover:bg-destructive/10 disabled:opacity-50"
                      >
                        {t.subscription.status === "suspended"
                          ? "Reactivate"
                          : "Suspend"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
