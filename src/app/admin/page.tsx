"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowLeft,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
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
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Kuala_Lumpur",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function daysRemaining(iso: string | null): number | null {
  if (!iso) return null;
  const diff = Date.parse(iso) - Date.now();
  return Math.ceil(diff / (24 * 60 * 60 * 1000));
}

export default function SuperAdminPage() {
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | SubscriptionStatus>(
    "all",
  );

  // Create tenant modal state
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newCompany, setNewCompany] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPlan, setNewPlan] = useState<PlanCode>("trial");
  const [newDays, setNewDays] = useState(14);

  async function loadTenants() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/accounts", { cache: "no-store" });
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
      toast.success("Tenant updated");
      await loadTenants();
    } catch {
      toast.error("Network error");
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateTenant(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await fetch("/api/admin/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: newCompany,
          email: newEmail,
          password: newPassword,
          planCode: newPlan,
          durationDays: newDays,
        }),
      });
      const json = (await res.json()) as { error?: string; email?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Failed to create company");
        return;
      }
      toast.success(`Created account for ${json.email}`);
      setShowCreate(false);
      setNewCompany("");
      setNewEmail("");
      setNewPassword("");
      setNewPlan("trial");
      setNewDays(14);
      await loadTenants();
    } catch {
      toast.error("Network error");
    } finally {
      setCreating(false);
    }
  }

  const stats = useMemo(() => {
    let activePaid = 0;
    let trialing = 0;
    let suspended = 0;
    for (const t of tenants) {
      if (t.subscription.status === "suspended") suspended++;
      else if (t.subscription.status === "trialing") trialing++;
      else if (t.subscription.status === "active") activePaid++;
    }
    return { total: tenants.length, activePaid, trialing, suspended };
  }, [tenants]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tenants.filter((t) => {
      if (statusFilter !== "all" && t.subscription.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.subscription.plan_code.toLowerCase().includes(q)
      );
    });
  }, [tenants, query, statusFilter]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-2xl p-10">
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">
          {error}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Top application bar */}
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-6">
          <div className="flex items-center gap-4">
            <CodifyLogo />
            <span className="hidden h-4 w-px bg-border sm:inline-block" />
            <span className="hidden text-sm font-medium text-muted-foreground sm:inline-block">
              Back-Office
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to CRM
            </Link>
            <button
              type="button"
              onClick={loadTenants}
              aria-label="Refresh tenants"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              New Company
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-8">
        {/* Heading + KPI strip */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              Subscribed Companies
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Provision new tenants, extend DuitNow/bank transfer renewals, and
              manage plan access.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: "Total companies", value: stats.total },
            { label: "Active paid", value: stats.activePaid },
            { label: "On free trial", value: stats.trialing },
            { label: "Suspended", value: stats.suspended },
          ].map((k) => (
            <div
              key={k.label}
              className="rounded-lg border border-border bg-card px-4 py-3.5"
            >
              <p className="text-xs text-muted-foreground">{k.label}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">
                {k.value}
              </p>
            </div>
          ))}
        </div>

        {/* Search & filter bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search company or ID..."
              className="h-9 w-full rounded-md border border-border bg-card pl-8 pr-3 text-sm outline-none focus:border-primary"
            />
          </div>
          <div className="flex items-center gap-1 rounded-md border border-border bg-card p-1 text-xs">
            {(["all", "active", "trialing", "suspended"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded px-2.5 py-1 capitalize transition-colors ${
                  statusFilter === st
                    ? "bg-primary font-medium text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {/* Tenant table */}
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Company</th>
                <th className="px-4 py-3 font-medium">WhatsApp</th>
                <th className="px-4 py-3 font-medium">Usage</th>
                <th className="px-4 py-3 font-medium">Plan</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Expiry (MYT)</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-sm text-muted-foreground"
                  >
                    No companies match your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => {
                  const isBusy = busyId === t.id;
                  const days = daysRemaining(t.subscription.current_period_end);
                  return (
                    <tr key={t.id} className="hover:bg-muted/20">
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-foreground">
                          {t.name}
                        </div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          Joined {formatMYDate(t.created_at)}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              t.whatsapp_connected
                                ? "bg-emerald-500"
                                : "bg-muted-foreground/40"
                            }`}
                          />
                          {t.whatsapp_connected ? "Connected" : "Not linked"}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs tabular-nums text-muted-foreground">
                        <div>{t.agents} agents</div>
                        <div>{t.contacts.toLocaleString()} contacts</div>
                      </td>
                      <td className="px-4 py-3.5">
                        <select
                          disabled={isBusy}
                          value={t.subscription.plan_code}
                          onChange={(e) =>
                            updateTenant(t.id, {
                              planCode: e.target.value as PlanCode,
                            })
                          }
                          className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium outline-none focus:border-primary"
                        >
                          <option value="trial">Trial (14d)</option>
                          <option value="starter">Starter · RM99</option>
                          <option value="pro">Pro · RM249</option>
                          <option value="business">Business · RM499</option>
                        </select>
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 font-medium capitalize ${
                            t.subscription.status === "active"
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                              : t.subscription.status === "trialing"
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                                : "bg-destructive/15 text-destructive"
                          }`}
                        >
                          {t.subscription.status}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs tabular-nums">
                        <div>{formatMYDate(t.subscription.current_period_end)}</div>
                        {days !== null && (
                          <div
                            className={`mt-0.5 ${
                              days <= 3
                                ? "text-destructive"
                                : "text-muted-foreground"
                            }`}
                          >
                            {days > 0 ? `${days}d left` : "Expired"}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              updateTenant(t.id, {
                                status: "active",
                                extendDays: 30,
                              })
                            }
                            className="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
                          >
                            +30d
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
                            className="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
                          >
                            +1yr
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
                            className={`rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
                              t.subscription.status === "suspended"
                                ? "border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400"
                                : "border-destructive/40 text-destructive hover:bg-destructive/10"
                            }`}
                          >
                            {t.subscription.status === "suspended"
                              ? "Reactivate"
                              : "Suspend"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </main>

      {/* Create Company / User Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-lg border border-border bg-card p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Create Company Account</h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                aria-label="Close modal"
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Creates a verified login and workspace immediately — no email
              confirmation step needed.
            </p>

            <form onSubmit={handleCreateTenant} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-muted-foreground">
                  Company Name
                </label>
                <input
                  type="text"
                  required
                  value={newCompany}
                  onChange={(e) => setNewCompany(e.target.value)}
                  placeholder="e.g. Kedai Kopi Sdn Bhd"
                  className="mt-1 h-9 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground">
                  Owner Email
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="owner@company.com.my"
                  className="mt-1 h-9 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground">
                  Initial Password (min 8 chars)
                </label>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Temporary password"
                  className="mt-1 h-9 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-muted-foreground">
                    Initial Plan
                  </label>
                  <select
                    value={newPlan}
                    onChange={(e) => {
                      const p = e.target.value as PlanCode;
                      setNewPlan(p);
                      setNewDays(p === "trial" ? 14 : 30);
                    }}
                    className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm outline-none focus:border-primary"
                  >
                    <option value="trial">Trial (14d)</option>
                    <option value="starter">Starter (RM99)</option>
                    <option value="pro">Pro (RM249)</option>
                    <option value="business">Business (RM499)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground">
                    Duration (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={newDays}
                    onChange={(e) =>
                      setNewDays(Number.parseInt(e.target.value, 10) || 14)
                    }
                    className="mt-1 h-9 w-full rounded-md border border-border bg-background px-3 text-sm tabular-nums outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-md border border-border px-3.5 py-2 text-xs font-medium hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {creating ? "Creating..." : "Create Account"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
