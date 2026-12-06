'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Link2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Unlink,
  XCircle,
} from 'lucide-react';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { SettingsPanelHead } from './settings-panel-head';
import type {
  GoogleCalendarConnectionSummary,
  GoogleCalendarListItem,
} from '@/types';

const MASKED_SECRET = '••••••••••••••••';

// Client-safe mirror of the validation rules in `src/lib/google-calendar/config.ts`
// (which cannot be imported here because it uses server-only modules).
const GOOGLE_CLIENT_ID_RE =
  /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,}\.apps\.googleusercontent\.com$/;

function isValidGoogleClientId(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 256 &&
    GOOGLE_CLIENT_ID_RE.test(trimmed)
  );
}

function isValidGoogleClientSecret(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length >= 12 &&
    trimmed.length <= 512 &&
    /^[\x21-\x7E]+$/.test(trimmed) &&
    !GOOGLE_CLIENT_ID_RE.test(trimmed)
  );
}

interface GoogleCalendarConfigState {
  configured: boolean;
  secret_corrupted: boolean;
  has_client_secret: boolean;
  client_id?: string | null;
  redirect_uri: string;
  connection: GoogleCalendarConnectionSummary | null;
  can_edit: boolean;
  updated_at: string | null;
}

const renderRichBold = (chunks: ReactNode) => (
  <strong className="text-foreground">{chunks}</strong>
);

export function GoogleCalendarConfig() {
  const t = useTranslations('Settings.googleCalendar');
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    user,
    accountId,
    loading: authLoading,
    profileLoading,
    canEditSettings,
  } = useAuth();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [loadingCalendars, setLoadingCalendars] = useState(false);
  const [showSecret, setShowSecret] = useState(false);

  const [configState, setConfigState] =
    useState<GoogleCalendarConfigState | null>(null);
  const [calendars, setCalendars] = useState<GoogleCalendarListItem[]>([]);

  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [secretEdited, setSecretEdited] = useState(false);
  const [saveFailure, setSaveFailure] = useState<string | null>(null);

  const loadedAccountIdRef = useRef<string | null>(null);
  const handledQueryRef = useRef<string | null>(null);

  const loadCalendars = useCallback(
    async (
      canEdit: boolean,
      connection: GoogleCalendarConnectionSummary | null,
    ) => {
      if (!canEdit || !connection || connection.status !== 'active') {
        setCalendars([]);
        return;
      }
      setLoadingCalendars(true);
      try {
        const res = await fetch('/api/integrations/google-calendar/calendars', {
          cache: 'no-store',
        });
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as {
            calendars?: GoogleCalendarListItem[];
          } | null;
          setCalendars(data?.calendars ?? []);
        }
      } catch (err) {
        console.error('Failed to load Google calendars:', err);
      } finally {
        setLoadingCalendars(false);
      }
    },
    [],
  );

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/integrations/google-calendar/config', {
        method: 'GET',
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => null)) as
        | (GoogleCalendarConfigState & { error?: string })
        | null;

      if (!res.ok || !data) {
        const message = data?.error || t('loadFailed');
        setLoadError(message);
        toast.error(message);
        return;
      }

      setConfigState(data);
      setClientId(data.client_id ?? '');
      setClientSecret(data.has_client_secret ? MASKED_SECRET : '');
      setSecretEdited(false);
      setShowSecret(false);
      setSaveFailure(null);

      await loadCalendars(Boolean(data.can_edit), data.connection ?? null);
    } catch (err) {
      console.error('fetchGoogleCalendarConfig error:', err);
      setLoadError(t('loadFailed'));
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [loadCalendars, t]);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (authLoading || profileLoading) return;
    if (!userId || !accountId) {
      loadedAccountIdRef.current = null;
      setLoading(false);
      return;
    }
    if (loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void fetchConfig();
  }, [authLoading, profileLoading, userId, accountId, fetchConfig]);

  // Surface OAuth callback status toast once on redirect back from Google.
  useEffect(() => {
    const connected = searchParams.get('connected');
    const oauthError = searchParams.get('error');
    if (connected !== '1' && !oauthError) return;

    const queryKey = `${connected ?? ''}:${oauthError ?? ''}`;
    if (handledQueryRef.current === queryKey) return;
    handledQueryRef.current = queryKey;

    if (connected === '1') {
      toast.success(t('oauthConnected'));
    } else if (oauthError) {
      toast.error(t('oauthFailed', { error: oauthError }), { duration: 10000 });
    }
    router.replace('/settings?tab=google-calendar', { scroll: false });
  }, [searchParams, router, t]);

  const canEdit = configState ? configState.can_edit : canEditSettings;
  const connection = configState?.connection ?? null;
  const isConfigured = Boolean(configState?.configured);
  const isCorrupted = Boolean(configState?.secret_corrupted);
  const hasStoredConfig =
    Boolean(configState?.configured) ||
    Boolean(configState?.secret_corrupted) ||
    Boolean(configState?.client_id);

  const redirectUri =
    configState?.redirect_uri ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}/api/integrations/google-calendar/callback`
      : '');

  async function handleSave() {
    if (!canEdit) return;
    const trimmedClientId = clientId.trim();
    if (!trimmedClientId) {
      toast.error(t('clientIdRequired'));
      return;
    }
    if (!isValidGoogleClientId(trimmedClientId)) {
      toast.error(t('clientIdInvalid'));
      return;
    }

    const trimmedSecret = clientSecret.trim();
    const hasNewSecret =
      secretEdited &&
      clientSecret !== MASKED_SECRET &&
      trimmedSecret.length > 0;
    const savedClientId = (configState?.client_id ?? '').trim();
    const clientIdChanged =
      Boolean(configState?.has_client_secret) &&
      savedClientId.length > 0 &&
      trimmedClientId !== savedClientId;

    if (!configState?.has_client_secret && !hasNewSecret) {
      toast.error(t('clientSecretRequired'));
      return;
    }
    if (clientIdChanged && !hasNewSecret) {
      toast.error(t('reenterClientSecretOnChange'));
      return;
    }
    if (hasNewSecret && !isValidGoogleClientSecret(trimmedSecret)) {
      toast.error(t('clientSecretInvalid'));
      return;
    }

    setSaving(true);
    try {
      const payload: { client_id: string; client_secret?: string } = {
        client_id: trimmedClientId,
        ...(hasNewSecret ? { client_secret: trimmedSecret } : {}),
      };

      const res = await fetch('/api/integrations/google-calendar/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as
        | (GoogleCalendarConfigState & { error?: string })
        | null;

      if (!res.ok || !data) {
        const message = data?.error || t('saveFailed');
        setSaveFailure(message);
        toast.error(message, { duration: 10000 });
        return;
      }

      setSaveFailure(null);
      setConfigState(data);
      setClientId(data.client_id ?? trimmedClientId);
      setClientSecret(data.has_client_secret ? MASKED_SECRET : '');
      setSecretEdited(false);
      setShowSecret(false);
      toast.success(t('saveSuccess'));
      await loadCalendars(Boolean(data.can_edit), data.connection ?? null);
    } catch (err) {
      console.error('Save Google Calendar config error:', err);
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    if (!canEdit) return;
    if (!confirm(t('resetConfirm'))) {
      return;
    }

    setResetting(true);
    try {
      const res = await fetch('/api/integrations/google-calendar/config', {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!res.ok) {
        toast.error(data?.error || t('resetFailed'));
        return;
      }

      toast.success(t('resetSuccess'));
      setConfigState((prev) =>
        prev
          ? {
              ...prev,
              configured: false,
              secret_corrupted: false,
              has_client_secret: false,
              client_id: null,
              connection: null,
              updated_at: null,
            }
          : null,
      );
      setClientId('');
      setClientSecret('');
      setSecretEdited(false);
      setShowSecret(false);
      setSaveFailure(null);
      setCalendars([]);
    } catch (err) {
      console.error('Reset Google Calendar config error:', err);
      toast.error(t('resetFailed'));
    } finally {
      setResetting(false);
    }
  }

  async function handleCopyRedirectUri() {
    if (!redirectUri) return;
    try {
      await navigator.clipboard.writeText(redirectUri);
      toast.success(t('redirectUriCopied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  async function handleDisconnect() {
    if (!canEdit) return;
    setDisconnecting(true);
    try {
      const res = await fetch('/api/integrations/google-calendar/disconnect', {
        method: 'POST',
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        toast.error(data?.error || t('disconnectFailed'));
        return;
      }
      toast.success(t('disconnectSuccess'));
      setCalendars([]);
      await fetchConfig();
    } catch (err) {
      console.error('Disconnect Google Calendar error:', err);
      toast.error(t('disconnectFailed'));
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleUpdatePreferences(patch: {
    calendar_id?: string;
    auto_create_meet?: boolean;
    send_guest_invites?: boolean;
  }) {
    if (!canEdit) return;
    setSavingPrefs(true);
    try {
      const res = await fetch('/api/integrations/google-calendar/calendars', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => null)) as {
        connection?: GoogleCalendarConnectionSummary;
        error?: string;
      } | null;
      if (!res.ok) {
        toast.error(data?.error || t('prefFailed'));
        return;
      }
      if (data?.connection) {
        setConfigState((prev) =>
          prev ? { ...prev, connection: data.connection ?? null } : prev,
        );
      }
      toast.success(t('prefUpdated'));
    } catch (err) {
      console.error('Update Google Calendar preferences error:', err);
      toast.error(t('prefFailed'));
    } finally {
      setSavingPrefs(false);
    }
  }

  if (loading) {
    return (
      <section className="animate-in fade-in-50 duration-200">
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      </section>
    );
  }

  if (loadError && !configState) {
    return (
      <section className="animate-in fade-in-50 duration-200">
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <Alert className="border-red-500/40 bg-red-500/10">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <XCircle className="size-4 shrink-0 text-red-500" />
              <AlertDescription className="text-foreground text-sm">
                {loadError}
              </AlertDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void fetchConfig()}
            >
              <RefreshCw className="size-3.5" />
              {t('retryBtn')}
            </Button>
          </div>
        </Alert>
      </section>
    );
  }

  const connectionBanner = (() => {
    if (isConfigured && connection?.status === 'active') {
      return {
        icon: <CheckCircle2 className="size-4 text-primary" />,
        title: t('statusConnected'),
        description: t('connectedDesc', { email: connection.google_email }),
      };
    }
    if (isConfigured && connection?.status === 'error') {
      return {
        icon: <AlertTriangle className="size-4 text-amber-500" />,
        title: t('statusNeedsReconnect'),
        description: t('reconnectDesc', { email: connection.google_email }),
      };
    }
    if (isConfigured) {
      return {
        icon: <CheckCircle2 className="size-4 text-primary" />,
        title: t('statusReadyToConnect'),
        description: t('readyToConnectDesc'),
      };
    }
    return {
      icon: <XCircle className="size-4 text-red-500" />,
      title: t('statusNotConnected'),
      description: t('notConnectedDesc'),
    };
  })();

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        {/* Main configuration column */}
        <div className="space-y-6">
          {/* Read-only notice for non-admins */}
          {!canEdit && (
            <Alert className="border-amber-500/40 bg-amber-500/10">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
                <div>
                  <AlertTitle className="text-foreground mb-0.5">
                    {t('readOnlyTitle')}
                  </AlertTitle>
                  <AlertDescription className="text-muted-foreground text-xs">
                    {t('readOnlyNotice')}
                  </AlertDescription>
                </div>
              </div>
            </Alert>
          )}

          {/* Corrupted Client Secret reset banner */}
          {isCorrupted && (
            <Alert className="border-amber-600/40 bg-amber-950/40">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-400" />
                <div className="flex-1">
                  <AlertTitle className="mb-1 text-amber-200">
                    {t('secretCorruptedTitle')}
                  </AlertTitle>
                  <AlertDescription className="text-sm text-amber-100/80">
                    {t('secretCorruptedDesc')}
                  </AlertDescription>
                  {canEdit && (
                    <Button
                      type="button"
                      onClick={() => void handleReset()}
                      disabled={resetting}
                      size="sm"
                      className="mt-3 bg-amber-600 text-white hover:bg-amber-700"
                    >
                      {resetting ? (
                        <>
                          <Loader2 className="size-4 animate-spin" />
                          {t('resetting')}
                        </>
                      ) : (
                        <>
                          <RotateCcw className="size-4" />
                          {t('resetConfig')}
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </div>
            </Alert>
          )}

          {/* Last save failed banner */}
          {saveFailure && (
            <Alert className="border-red-700/50 bg-red-950/30">
              <div className="flex items-start gap-3">
                <XCircle className="mt-0.5 size-5 shrink-0 text-red-400" />
                <div className="min-w-0 flex-1">
                  <AlertTitle className="mb-1 text-red-200">
                    {t('lastSaveFailed')}
                  </AlertTitle>
                  <AlertDescription className="text-sm text-red-100/80">
                    {saveFailure}
                  </AlertDescription>
                </div>
              </div>
            </Alert>
          )}

          {/* Connection Status */}
          <Alert className="bg-card border-border">
            <div className="flex items-center gap-2">
              {connectionBanner.icon}
              <AlertTitle className="mb-0 text-foreground">
                {connectionBanner.title}
              </AlertTitle>
            </div>
            <AlertDescription className="text-muted-foreground">
              {connectionBanner.description}
            </AlertDescription>
          </Alert>

          {/* OAuth Credentials Card */}
          <Card>
            <CardHeader>
              <CardTitle className="text-foreground">
                {t('oauthCredentialsTitle')}
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                {t('oauthCredentialsDesc')}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label
                  htmlFor="gcal-client-id"
                  className="text-muted-foreground"
                >
                  {t('clientIdLabel')}
                </Label>
                <Input
                  id="gcal-client-id"
                  disabled={!canEdit || saving || resetting}
                  placeholder={t('clientIdPlaceholder')}
                  value={
                    canEdit
                      ? clientId
                      : isConfigured || isCorrupted
                        ? MASKED_SECRET
                        : ''
                  }
                  onChange={(e) => setClientId(e.target.value)}
                  className="bg-muted border-border text-foreground placeholder:text-muted-foreground font-mono text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  {canEdit
                    ? t('clientIdHint')
                    : t('credentialsHiddenForRole')}
                </p>
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="gcal-client-secret"
                  className="text-muted-foreground"
                >
                  {t('clientSecretLabel')}
                </Label>
                <div className="relative">
                  <Input
                    id="gcal-client-secret"
                    type={showSecret && canEdit ? 'text' : 'password'}
                    disabled={!canEdit || saving || resetting}
                    placeholder={t('clientSecretPlaceholder')}
                    value={
                      canEdit
                        ? clientSecret
                        : configState?.has_client_secret
                          ? MASKED_SECRET
                          : ''
                    }
                    onChange={(e) => {
                      setClientSecret(e.target.value);
                      setSecretEdited(true);
                    }}
                    onFocus={() => {
                      if (canEdit && clientSecret === MASKED_SECRET) {
                        setClientSecret('');
                        setSecretEdited(true);
                      }
                    }}
                    onBlur={() => {
                      if (
                        canEdit &&
                        !clientSecret.trim() &&
                        configState?.has_client_secret
                      ) {
                        setClientSecret(MASKED_SECRET);
                        setSecretEdited(false);
                      }
                    }}
                    className="bg-muted border-border text-foreground placeholder:text-muted-foreground pr-10 font-mono text-sm"
                  />
                  <button
                    type="button"
                    disabled={!canEdit}
                    aria-label={showSecret ? t('hideSecret') : t('showSecret')}
                    onClick={() => setShowSecret((prev) => !prev)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                  >
                    {showSecret ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {isCorrupted
                    ? t('secretCorruptedInputHint')
                    : configState?.has_client_secret && !secretEdited
                      ? t('secretHidden')
                      : t('clientSecretHint')}
                </p>
              </div>

              {canEdit && (
                <div className="flex flex-wrap gap-3 pt-2">
                  <Button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={saving || resetting}
                    className="bg-primary text-primary-foreground hover:bg-primary/90"
                  >
                    {saving ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        {t('saving')}
                      </>
                    ) : (
                      t('saveConfig')
                    )}
                  </Button>
                  {hasStoredConfig && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handleReset()}
                      disabled={saving || resetting}
                      className="border-red-900 text-red-400 hover:bg-red-950/40 hover:text-red-300"
                    >
                      {resetting ? (
                        <>
                          <Loader2 className="size-4 animate-spin" />
                          {t('resetting')}
                        </>
                      ) : (
                        <>
                          <RotateCcw className="size-4" />
                          {t('resetConfig')}
                        </>
                      )}
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Authorized Redirect URI Card */}
          <Card>
            <CardHeader>
              <CardTitle className="text-foreground">
                {t('redirectUriTitle')}
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                {t('redirectUriDesc')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                <Label
                  htmlFor="gcal-redirect-uri"
                  className="text-muted-foreground"
                >
                  {t('redirectUriLabel')}
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="gcal-redirect-uri"
                    readOnly
                    value={redirectUri}
                    className="bg-muted border-border text-muted-foreground font-mono text-sm"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={t('copyRedirectUri')}
                    onClick={() => void handleCopyRedirectUri()}
                    className="shrink-0 border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Copy className="size-4" />
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Google Account Connection & Sync Preferences Card */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base text-foreground">
                    <Calendar className="size-4 text-primary" />
                    {t('accountSyncTitle')}
                  </CardTitle>
                  <CardDescription className="mt-1 text-muted-foreground">
                    {t('accountSyncDesc')}
                  </CardDescription>
                </div>
                {connection?.status === 'active' ? (
                  <Badge
                    variant="outline"
                    className="border-emerald-500/40 bg-emerald-500/10 text-emerald-500 dark:text-emerald-400"
                  >
                    <CheckCircle2 className="mr-1 size-3" />
                    {t('badgeConnected')}
                  </Badge>
                ) : connection?.status === 'error' ? (
                  <Badge
                    variant="outline"
                    className="border-destructive/40 bg-destructive/10 text-destructive"
                  >
                    <AlertTriangle className="mr-1 size-3" />
                    {t('badgeReconnect')}
                  </Badge>
                ) : (
                  <Badge variant="secondary">{t('badgeNotConnected')}</Badge>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              {!isConfigured ? (
                <div className="rounded-lg border border-dashed border-border bg-muted/30 p-4 text-sm text-muted-foreground">
                  {isCorrupted ? t('corruptedFixFirst') : t('saveCredentialsFirst')}
                </div>
              ) : connection ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {connection.google_email}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {connection.status === 'error'
                          ? t('gcalErrorHint')
                          : t('gcalActiveHint')}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-2">
                        <a
                          href="/api/integrations/google-calendar/connect?returnTo=settings"
                          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs font-medium shadow-xs transition-colors hover:bg-accent hover:text-accent-foreground"
                        >
                          <RefreshCw className="size-3.5" />
                          {t('reconnectBtn')}
                        </a>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          onClick={() => void handleDisconnect()}
                          disabled={disconnecting}
                        >
                          {disconnecting ? (
                            <>
                              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                              {t('disconnecting')}
                            </>
                          ) : (
                            <>
                              <Unlink className="mr-1.5 size-3.5" />
                              {t('disconnectBtn')}
                            </>
                          )}
                        </Button>
                      </div>
                    )}
                  </div>

                  {connection.status === 'active' && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor="settings-gcal-calendar-id">
                          {t('targetCalendarLabel')}
                        </Label>
                        <select
                          id="settings-gcal-calendar-id"
                          disabled={!canEdit || savingPrefs || loadingCalendars}
                          value={connection.calendar_id}
                          onChange={(e) =>
                            void handleUpdatePreferences({
                              calendar_id: e.target.value,
                            })
                          }
                          className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                        >
                          {calendars.length === 0 ? (
                            <option value={connection.calendar_id}>
                              {connection.calendar_id === 'primary'
                                ? t('primaryCalendar', {
                                    email: connection.google_email,
                                  })
                                : connection.calendar_id}
                            </option>
                          ) : (
                            calendars.map((cal) => (
                              <option key={cal.id} value={cal.id}>
                                {cal.summary}
                                {cal.primary ? ` ${t('primaryTag')}` : ''}
                              </option>
                            ))
                          )}
                        </select>
                      </div>

                      <div className="flex items-center justify-between rounded-lg border border-border p-3">
                        <div className="space-y-0.5 pr-3">
                          <Label className="text-sm">{t('autoMeetLabel')}</Label>
                          <p className="text-xs text-muted-foreground">
                            {t('autoMeetDesc')}
                          </p>
                        </div>
                        <Switch
                          disabled={!canEdit || savingPrefs}
                          checked={connection.auto_create_meet}
                          aria-label={t('autoMeetLabel')}
                          onCheckedChange={(checked) =>
                            void handleUpdatePreferences({
                              auto_create_meet: Boolean(checked),
                            })
                          }
                        />
                      </div>

                      <div className="flex items-center justify-between rounded-lg border border-border p-3">
                        <div className="space-y-0.5 pr-3">
                          <Label className="text-sm">
                            {t('sendInvitesLabel')}
                          </Label>
                          <p className="text-xs text-muted-foreground">
                            {t('sendInvitesDesc')}
                          </p>
                        </div>
                        <Switch
                          disabled={!canEdit || savingPrefs}
                          checked={connection.send_guest_invites}
                          aria-label={t('sendInvitesLabel')}
                          onCheckedChange={(checked) =>
                            void handleUpdatePreferences({
                              send_guest_invites: Boolean(checked),
                            })
                          }
                        />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dashed border-border p-4">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-foreground">
                      {t('connectPromptTitle')}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t('connectPromptDesc')}
                    </p>
                  </div>
                  {canEdit && (
                    <a
                      href="/api/integrations/google-calendar/connect?returnTo=settings"
                      className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
                    >
                      <Link2 className="size-4" />
                      {t('connectBtn')}
                    </a>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Setup Instructions Sidebar */}
        <div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base text-foreground">
                {t('setupInstructions')}
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                {t('setupInstructionsDesc')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Accordion>
                <AccordionItem className="border-border">
                  <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                    <span className="flex items-center gap-2">
                      <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                        1
                      </span>
                      {t('step1')}
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="text-muted-foreground">
                    <ol className="list-inside list-decimal space-y-1 text-sm">
                      <li>{t('step1_1')}</li>
                      <li>{t('step1_2')}</li>
                      <li>{t.rich('step1_3', { bold: renderRichBold })}</li>
                      <li>{t.rich('step1_4', { bold: renderRichBold })}</li>
                    </ol>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem className="border-border">
                  <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                    <span className="flex items-center gap-2">
                      <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                        2
                      </span>
                      {t('step2')}
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="text-muted-foreground">
                    <ol className="list-inside list-decimal space-y-1 text-sm">
                      <li>{t.rich('step2_1', { bold: renderRichBold })}</li>
                      <li>{t.rich('step2_2', { bold: renderRichBold })}</li>
                      <li>{t.rich('step2_3', { bold: renderRichBold })}</li>
                      <li>{t.rich('step2_4', { bold: renderRichBold })}</li>
                    </ol>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem className="border-border">
                  <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                    <span className="flex items-center gap-2">
                      <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                        3
                      </span>
                      {t('step3')}
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="text-muted-foreground">
                    <ol className="list-inside list-decimal space-y-1 text-sm">
                      <li>{t.rich('step3_1', { bold: renderRichBold })}</li>
                      <li>{t.rich('step3_2', { bold: renderRichBold })}</li>
                      <li>{t.rich('step3_3', { bold: renderRichBold })}</li>
                      <li>{t.rich('step3_4', { bold: renderRichBold })}</li>
                    </ol>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem className="border-border">
                  <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                    <span className="flex items-center gap-2">
                      <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                        4
                      </span>
                      {t('step4')}
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="text-muted-foreground">
                    <ol className="list-inside list-decimal space-y-1 text-sm">
                      <li>{t.rich('step4_1', { bold: renderRichBold })}</li>
                      <li>{t.rich('step4_2', { bold: renderRichBold })}</li>
                      <li>{t.rich('step4_3', { bold: renderRichBold })}</li>
                    </ol>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>

              <div className="mt-4 border-t border-border pt-4">
                <a
                  href="https://developers.google.com/workspace/calendar/api/guides/overview"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm text-primary transition-colors hover:text-primary/80"
                >
                  <ExternalLink className="size-3.5" />
                  {t('googleDocs')}
                </a>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  );
}
