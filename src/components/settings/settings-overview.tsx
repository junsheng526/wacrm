'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Check, ChevronRight, CreditCard, Loader2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { PlanLimits } from '@/lib/billing/plans';
import type { GoogleCalendarConnectionStatus } from '@/types';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useTheme } from '@/hooks/use-theme';
import { CURRENCIES } from '@/lib/currency';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

import { SECTION_META, type SettingsSection } from './settings-sections';
import { SettingsChip, StatusDot } from './settings-chip';
import { ROLE_META } from './role-meta';

interface OverviewCounts {
  members: number | null;
  pendingInvites: number | null;
  templates: number | null;
  templatesPending: number | null;
  tags: number | null;
  customFields: number | null;
}

interface WhatsAppStatus {
  configured: boolean;
  connected: boolean;
}

interface GoogleCalendarStatus {
  configured: boolean;
  secretCorrupted: boolean;
  connectionStatus: GoogleCalendarConnectionStatus | null;
}

interface PlanOverview {
  planName: string;
  planCode: string;
  status: string;
  active: boolean;
  periodEnd: string;
  limits: PlanLimits;
  usage: { agents: number; contacts: number; broadcastsThisMonth: number };
}

export function SettingsOverview({
  onSelect,
}: {
  onSelect: (section: SettingsSection) => void;
}) {
  const { user, profile, accountId, accountRole, defaultCurrency, canManageMembers } =
    useAuth();
  const { mode, theme } = useTheme();
  const t = useTranslations('Settings.overview');
  const tRoles = useTranslations('Settings.roles');
  const tSections = useTranslations('Settings.sections');
  const tAppearance = useTranslations('Settings.appearance');

  const [counts, setCounts] = useState<OverviewCounts | null>(null);
  const [countsLoading, setCountsLoading] = useState(true);
  // WhatsApp status is tracked separately: its health check decrypts the
  // token and pings Meta, which is far slower than the cheap count
  // queries. Gating it independently keeps a slow/flaky Meta round-trip
  // from blanking the rest of the landing.
  const [whatsapp, setWhatsapp] = useState<WhatsAppStatus | null>(null);
  const [whatsappLoading, setWhatsappLoading] = useState(true);
  const [googleCalendar, setGoogleCalendar] =
    useState<GoogleCalendarStatus | null>(null);
  const [googleCalendarLoading, setGoogleCalendarLoading] = useState(true);
  const [planInfo, setPlanInfo] = useState<PlanOverview | null>(null);
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId || !accountId) return;
    let cancelled = false;
    fetch('/api/billing/subscription', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.subscription && data?.plan && data?.limits) {
          setPlanInfo({
            planName: data.plan.name,
            planCode: data.subscription.plan_code,
            status: data.subscription.status,
            active: Boolean(data.active),
            periodEnd: data.subscription.current_period_end,
            limits: data.limits,
            usage: data.usage,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId, accountId]);

  useEffect(() => {
    if (!userId || !accountId) return;
    let cancelled = false;
    const supabase = createClient();
    const acctId = accountId;

    // Cheap counts — resolve fast, render immediately.
    (async () => {
      setCountsLoading(true);
      const [membersRes, invitesRes, templatesTotal, templatesPending, tagsRes, fieldsRes] =
        await Promise.allSettled([
          fetch('/api/account/members', { cache: 'no-store' }).then((r) => r.json()),
          canManageMembers
            ? fetch('/api/account/invitations', { cache: 'no-store' }).then((r) =>
                r.json(),
              )
            : Promise.resolve(null),
          supabase
            .from('message_templates')
            .select('id', { count: 'exact', head: true })
            .eq('account_id', acctId),
          supabase
            .from('message_templates')
            .select('id', { count: 'exact', head: true })
            .eq('account_id', acctId)
            .eq('status', 'PENDING'),
          supabase
            .from('tags')
            .select('id', { count: 'exact', head: true })
            .eq('account_id', acctId),
          supabase.from('custom_fields').select('id', { count: 'exact', head: true }),
        ]);

      if (cancelled) return;

      const members =
        membersRes.status === 'fulfilled' && Array.isArray(membersRes.value?.members)
          ? membersRes.value.members.length
          : null;
      const pendingInvites =
        invitesRes.status === 'fulfilled' &&
        invitesRes.value &&
        Array.isArray(invitesRes.value.invitations)
          ? invitesRes.value.invitations.length
          : null;

      setCounts({
        members,
        pendingInvites,
        templates:
          templatesTotal.status === 'fulfilled'
            ? templatesTotal.value.count ?? null
            : null,
        templatesPending:
          templatesPending.status === 'fulfilled'
            ? templatesPending.value.count ?? null
            : null,
        tags: tagsRes.status === 'fulfilled' ? tagsRes.value.count ?? null : null,
        customFields:
          fieldsRes.status === 'fulfilled' ? fieldsRes.value.count ?? null : null,
      });
      setCountsLoading(false);
    })();

    // WhatsApp connection status — slower, independent.
    (async () => {
      setWhatsappLoading(true);
      const [row, health] = await Promise.allSettled([
        supabase
          .from('whatsapp_config')
          .select('phone_number_id')
          .eq('account_id', acctId)
          .maybeSingle(),
        fetch('/api/whatsapp/config', { cache: 'no-store' }).then((r) => r.json()),
      ]);
      if (cancelled) return;
      setWhatsapp({
        configured: row.status === 'fulfilled' && !!row.value.data?.phone_number_id,
        connected: health.status === 'fulfilled' && !!health.value?.connected,
      });
      setWhatsappLoading(false);
    })();

    // Google Calendar connection status — independent fetch.
    (async () => {
      setGoogleCalendarLoading(true);
      try {
        const res = await fetch('/api/integrations/google-calendar/config', {
          cache: 'no-store',
        });
        if (!res.ok) {
          if (!cancelled) setGoogleCalendar(null);
          return;
        }
        const data = (await res.json().catch(() => null)) as {
          configured?: boolean;
          secret_corrupted?: boolean;
          connection?: { status?: GoogleCalendarConnectionStatus } | null;
        } | null;
        if (cancelled || !data) return;
        setGoogleCalendar({
          configured: Boolean(data.configured),
          secretCorrupted: Boolean(data.secret_corrupted),
          connectionStatus: data.connection?.status ?? null,
        });
      } catch {
        if (!cancelled) setGoogleCalendar(null);
      } finally {
        if (!cancelled) setGoogleCalendarLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId, accountId, canManageMembers]);

  const displayName = profile?.full_name || profile?.email || t('yourAccount');
  const initial = (profile?.full_name || profile?.email || 'U').charAt(0).toUpperCase();
  const roleMeta = accountRole ? ROLE_META[accountRole] : null;
  const RoleIcon = roleMeta?.icon;

  const currencyLabel =
    CURRENCIES.find((c) => c.code === defaultCurrency)?.label ?? defaultCurrency;
  const themeName = tAppearance(`themes.${theme}.name`);

  // Per-tile loading + subtitle. `null` counts render as a graceful
  // fallback so a single failed query never blanks a tile.
  const tiles: {
    section: SettingsSection;
    loading: boolean;
    subtitle: ReactNode;
  }[] = [
    {
      section: 'whatsapp',
      loading: whatsappLoading,
      subtitle: !whatsapp?.configured ? (
        t('notSetup')
      ) : whatsapp.connected ? (
        <>
          <StatusDot tone="ok" /> {t('connected')}
        </>
      ) : (
        <>
          <StatusDot tone="muted" /> {t('needsReconnecting')}
        </>
      ),
    },
    {
      section: 'google-calendar',
      loading: googleCalendarLoading,
      subtitle:
        googleCalendar?.secretCorrupted ||
        googleCalendar?.connectionStatus === 'error' ? (
          <>
            <StatusDot tone="muted" /> {t('needsReconnecting')}
          </>
        ) : !googleCalendar?.configured ? (
          t('notSetup')
        ) : googleCalendar.connectionStatus === 'active' ? (
          <>
            <StatusDot tone="ok" /> {t('connected')}
          </>
        ) : (
          <>
            <StatusDot tone="muted" /> {t('readyToConnect')}
          </>
        ),
    },
    {
      section: 'members',
      loading: countsLoading,
      subtitle:
        counts?.members == null
          ? t('viewTeamMembers')
          : `${t('membersCount', { count: counts.members })}${
              counts.pendingInvites
                ? ` · ${t('pendingInvites', { count: counts.pendingInvites })}`
                : ''
            }`,
    },
    {
      section: 'templates',
      loading: countsLoading,
      subtitle:
        counts?.templates == null
          ? t('manageTemplates')
          : `${t('templatesCount', { count: counts.templates })}${
              counts.templatesPending
                ? ` · ${t('pendingReview', { count: counts.templatesPending })}`
                : ''
            }`,
    },
    {
      section: 'deals',
      loading: false,
      subtitle: `${defaultCurrency} — ${currencyLabel}`,
    },
    {
      section: 'fields',
      loading: countsLoading,
      subtitle:
        counts?.tags == null && counts?.customFields == null
          ? t('tagsAndFields')
          : `${t('tagsCount', { count: counts?.tags ?? 0 })} · ${t('fieldsCount', {
              count: counts?.customFields ?? 0,
            })}`,
    },
    {
      section: 'appearance',
      loading: false,
      subtitle: t('appearance', { mode: tAppearance(`modes.${mode}`), theme: themeName }),
    },
  ];

  return (
    <section className="animate-in fade-in-50 duration-200">
      {/* Identity */}
      <Card className="flex-row items-center gap-4 px-5 py-5">
        <Avatar size="lg" className="size-14">
          {profile?.avatar_url ? (
            <AvatarImage src={profile.avatar_url} alt={displayName} />
          ) : null}
          <AvatarFallback className="bg-primary/10 text-xl text-primary">
            {initial}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-semibold text-foreground">
            {displayName}
          </div>
          {profile?.email ? (
            <div className="truncate text-sm text-muted-foreground">
              {profile.email}
            </div>
          ) : null}
        </div>
        {roleMeta && RoleIcon ? (
          <SettingsChip variant={roleMeta.variant}>
            <RoleIcon />
            {tRoles(accountRole!)}
          </SettingsChip>
        ) : null}
      </Card>

      {/* Current Plan & What's Included */}
      {planInfo ? (
        <Card className="mt-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <CreditCard className="size-4 text-muted-foreground" />
              <span className="text-sm font-semibold text-foreground">
                {t('currentPlan')}
              </span>
              <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-semibold uppercase text-primary">
                {planInfo.planName}
              </span>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-xs font-medium uppercase',
                  planInfo.active
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    : 'bg-destructive/15 text-destructive',
                )}
              >
                {planInfo.status}
              </span>
            </div>
            <Link
              href="/settings/billing"
              className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
            >
              {t('managePlanBilling')}
              <ChevronRight className="size-3.5" />
            </Link>
          </div>

          <div className="mt-4 grid gap-2 text-xs sm:grid-cols-3">
            <div className="rounded-md bg-muted/50 px-3 py-2">
              <span className="text-muted-foreground">{t('teamAgentsLabel')} </span>
              <span className="font-medium text-foreground">
                {planInfo.usage.agents} / {planInfo.limits.maxAgents}
              </span>
            </div>
            <div className="rounded-md bg-muted/50 px-3 py-2">
              <span className="text-muted-foreground">{t('contactsLabel')} </span>
              <span className="font-medium text-foreground">
                {planInfo.usage.contacts.toLocaleString()} /{' '}
                {planInfo.limits.maxContacts.toLocaleString()}
              </span>
            </div>
            <div className="rounded-md bg-muted/50 px-3 py-2">
              <span className="text-muted-foreground">{t('broadcastsPerMonthLabel')} </span>
              <span className="font-medium text-foreground">
                {planInfo.usage.broadcastsThisMonth.toLocaleString()} /{' '}
                {planInfo.limits.maxBroadcastsPerMonth.toLocaleString()}
              </span>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
            {[
              { label: t('featureAutomationsFlows'), on: planInfo.limits.automationsEnabled },
              { label: t('featureAiAssistant'), on: planInfo.limits.aiEnabled },
              { label: t('featurePublicApi'), on: planInfo.limits.publicApiEnabled },
            ].map((feat) => (
              <span
                key={feat.label}
                className={cn(
                  'inline-flex items-center gap-1',
                  feat.on ? 'text-foreground' : 'text-muted-foreground line-through',
                )}
              >
                {feat.on ? (
                  <Check className="size-3.5 text-emerald-600" />
                ) : (
                  <X className="size-3.5 text-muted-foreground" />
                )}
                {feat.label}
              </span>
            ))}
          </div>
        </Card>
      ) : null}

      {/* Status tiles */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tiles.map(({ section, loading, subtitle }) => {
          const meta = SECTION_META[section];
          const Icon = meta.icon;
          return (
            <button
              key={section}
              type="button"
              onClick={() => onSelect(section)}
              className={cn(
                'group flex items-start gap-3.5 rounded-xl border border-border bg-card p-4 text-left transition-colors',
                'hover:border-primary-soft-2 hover:bg-card-2',
              )}
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-foreground">
                  {tSections(section)}
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                  {loading ? (
                    <>
                      <Loader2 className="size-3 animate-spin" /> {t('loading')}
                    </>
                  ) : (
                    subtitle
                  )}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </button>
          );
        })}
      </div>
    </section>
  );
}
