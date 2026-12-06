"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useAuth } from "@/hooks/use-auth";
import { canEditSettings } from "@/lib/auth/roles";
import type {
  BookingSettings,
  GoogleCalendarConnectionSummary,
  GoogleCalendarListItem,
} from "@/types";
import { DAY_OF_WEEK_KEYS } from "@/lib/bookings/defaults";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Link2,
  Loader2,
  RefreshCw,
  Save,
  Settings2,
  Unlink,
} from "lucide-react";
import { toast } from "sonner";

const COMMON_TIMEZONES = [
  "Asia/Kuala_Lumpur",
  "Asia/Singapore",
  "Asia/Jakarta",
  "Asia/Bangkok",
  "Asia/Manila",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Dubai",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Australia/Sydney",
  "UTC",
];

interface BookingSettingsPanelProps {
  settings: BookingSettings | null;
  googleConfigured: boolean;
  googleSecretCorrupted: boolean;
  connection: GoogleCalendarConnectionSummary | null;
  onRefresh: () => Promise<void>;
}

export function BookingSettingsPanel({
  settings,
  googleConfigured,
  googleSecretCorrupted,
  connection,
  onRefresh,
}: BookingSettingsPanelProps) {
  const t = useTranslations("Bookings.settings");
  const { accountRole } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;

  const [draft, setDraft] = useState<BookingSettings | null>(settings);
  const [savingSettings, setSavingSettings] = useState(false);

  const [calendars, setCalendars] = useState<GoogleCalendarListItem[]>([]);
  const [loadingCalendars, setLoadingCalendars] = useState(false);
  const [savingGcal, setSavingGcal] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const loadCalendars = useCallback(async () => {
    if (!canEdit || !connection || connection.status !== "active") {
      setCalendars([]);
      return;
    }
    setLoadingCalendars(true);
    try {
      const res = await fetch("/api/integrations/google-calendar/calendars");
      if (res.ok) {
        const data = (await res.json()) as {
          calendars?: GoogleCalendarListItem[];
        };
        setCalendars(data.calendars ?? []);
      }
    } finally {
      setLoadingCalendars(false);
    }
  }, [canEdit, connection]);

  useEffect(() => {
    void loadCalendars();
  }, [loadCalendars]);

  const handleUpdateGooglePref = async (patch: {
    calendar_id?: string;
    auto_create_meet?: boolean;
    send_guest_invites?: boolean;
  }) => {
    if (!canEdit) return;
    setSavingGcal(true);
    try {
      const res = await fetch("/api/integrations/google-calendar/calendars", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        toast.error(data?.error ?? t("toasts.gcalPrefFailed"));
        return;
      }
      toast.success(t("toasts.gcalPrefUpdated"));
      await onRefresh();
    } finally {
      setSavingGcal(false);
    }
  };

  const handleDisconnect = async () => {
    if (!canEdit) return;
    setDisconnecting(true);
    try {
      const res = await fetch("/api/integrations/google-calendar/disconnect", {
        method: "POST",
      });
      if (!res.ok) {
        toast.error(t("toasts.disconnectFailed"));
        return;
      }
      toast.success(t("toasts.disconnected"));
      await onRefresh();
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !draft) return;
    setSavingSettings(true);
    try {
      const res = await fetch("/api/bookings/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        toast.error(data?.error ?? t("toasts.saveFailed"));
        return;
      }
      toast.success(t("toasts.saved"));
      await onRefresh();
    } finally {
      setSavingSettings(false);
    }
  };

  if (!draft) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        {t("loading")}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!canEdit && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
          <AlertCircle className="size-4 shrink-0" />
          {t("readOnlyNotice")}
        </div>
      )}

      {/* Google Calendar Two-Way Sync Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Calendar className="size-4 text-primary" />
                {t("gcalTitle")}
              </CardTitle>
              <CardDescription className="mt-1">
                {t("gcalDesc")}
              </CardDescription>
            </div>
            {connection?.status === "active" ? (
              <Badge
                variant="outline"
                className="border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
              >
                <CheckCircle2 className="mr-1 size-3" />
                {t("statusConnected")}
              </Badge>
            ) : connection?.status === "error" ? (
              <Badge
                variant="outline"
                className="border-destructive/40 bg-destructive/10 text-destructive"
              >
                <AlertCircle className="mr-1 size-3" />
                {t("statusReconnect")}
              </Badge>
            ) : (
              <Badge variant="secondary">{t("statusNotConnected")}</Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {!googleConfigured ? (
            googleSecretCorrupted ? (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
                  <p className="text-sm text-amber-800 dark:text-amber-200">
                    {t("oauthCorrupted")}
                  </p>
                </div>
                {canEdit ? (
                  <Link
                    href="/settings?tab=google-calendar"
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-md bg-amber-600 px-4 text-sm font-medium text-white shadow-xs transition-colors hover:bg-amber-700"
                  >
                    <Settings2 className="size-4" />
                    {t("fixCredentialsBtn")}
                  </Link>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {t("askAdminSetupOauth")}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dashed border-border bg-muted/30 p-4">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    {t("oauthNotConfiguredTitle")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {canEdit
                      ? t("oauthNotConfiguredDesc")
                      : t("askAdminSetupOauth")}
                  </p>
                </div>
                {canEdit && (
                  <Link
                    href="/settings?tab=google-calendar"
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
                  >
                    <Settings2 className="size-4" />
                    {t("configureInSettingsBtn")}
                  </Link>
                )}
              </div>
            )
          ) : connection ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-foreground">
                    {connection.google_email}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {connection.status === "error"
                      ? t("gcalErrorHint")
                      : t("gcalActiveHint")}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-2">
                    <a
                      href="/api/integrations/google-calendar/connect?returnTo=bookings"
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs font-medium shadow-xs transition-colors hover:bg-accent hover:text-accent-foreground"
                    >
                      <RefreshCw className="size-3.5" />
                      {t("reconnectBtn")}
                    </a>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={handleDisconnect}
                      disabled={disconnecting}
                    >
                      {disconnecting ? (
                        <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                      ) : (
                        <Unlink className="mr-1.5 size-3.5" />
                      )}
                      {t("disconnectBtn")}
                    </Button>
                  </div>
                )}
              </div>

              {connection.status === "active" && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="gcal-calendar-id">
                      {t("targetCalendarLabel")}
                    </Label>
                    <select
                      id="gcal-calendar-id"
                      disabled={!canEdit || savingGcal || loadingCalendars}
                      value={connection.calendar_id}
                      onChange={(e) =>
                        void handleUpdateGooglePref({
                          calendar_id: e.target.value,
                        })
                      }
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                    >
                      {calendars.length === 0 ? (
                        <option value={connection.calendar_id}>
                          {connection.calendar_id === "primary"
                            ? t("primaryCalendar", {
                                email: connection.google_email,
                              })
                            : connection.calendar_id}
                        </option>
                      ) : (
                        calendars.map((cal) => (
                          <option key={cal.id} value={cal.id}>
                            {cal.summary}
                            {cal.primary ? ` ${t("primaryTag")}` : ""}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="flex items-center justify-between rounded-lg border border-border p-3">
                    <div className="space-y-0.5 pr-3">
                      <Label className="text-sm">{t("autoMeetLabel")}</Label>
                      <p className="text-xs text-muted-foreground">
                        {t("autoMeetDesc")}
                      </p>
                    </div>
                    <Switch
                      disabled={!canEdit || savingGcal}
                      checked={connection.auto_create_meet}
                      onCheckedChange={(checked) =>
                        void handleUpdateGooglePref({
                          auto_create_meet: Boolean(checked),
                        })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between rounded-lg border border-border p-3">
                    <div className="space-y-0.5 pr-3">
                      <Label className="text-sm">{t("sendInvitesLabel")}</Label>
                      <p className="text-xs text-muted-foreground">
                        {t("sendInvitesDesc")}
                      </p>
                    </div>
                    <Switch
                      disabled={!canEdit || savingGcal}
                      checked={connection.send_guest_invites}
                      onCheckedChange={(checked) =>
                        void handleUpdateGooglePref({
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
                  {t("connectPromptTitle")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("connectPromptDesc")}
                </p>
              </div>
              {canEdit && (
                <a
                  href="/api/integrations/google-calendar/connect?returnTo=bookings"
                  className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
                >
                  <Link2 className="size-4" />
                  {t("connectBtn")}
                </a>
              )}
            </div>
          )}
          {googleConfigured && canEdit && (
            <div className="flex justify-end border-t border-border/60 pt-3">
              <Link
                href="/settings?tab=google-calendar"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <Settings2 className="size-3.5" />
                {t("manageCredentialsLink")}
              </Link>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Booking Rules & Working Hours */}
      <form onSubmit={handleSaveSettings}>
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-4">
              <div>
                <CardTitle className="text-base">{t("scheduleTitle")}</CardTitle>
                <CardDescription className="mt-1">
                  {t("scheduleDesc")}
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="bookings-enabled" className="text-xs">
                  {t("enableBookingLabel")}
                </Label>
                <Switch
                  id="bookings-enabled"
                  disabled={!canEdit}
                  checked={draft.enabled}
                  onCheckedChange={(checked) =>
                    setDraft({ ...draft, enabled: Boolean(checked) })
                  }
                />
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="booking-tz">{t("timezoneLabel")}</Label>
                <select
                  id="booking-tz"
                  disabled={!canEdit}
                  value={draft.timezone}
                  onChange={(e) =>
                    setDraft({ ...draft, timezone: e.target.value })
                  }
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                >
                  {!COMMON_TIMEZONES.includes(draft.timezone) && (
                    <option value={draft.timezone}>{draft.timezone}</option>
                  )}
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="slot-duration">{t("slotDurationLabel")}</Label>
                <Input
                  id="slot-duration"
                  type="number"
                  min={5}
                  max={480}
                  disabled={!canEdit}
                  value={draft.slot_duration_minutes}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      slot_duration_minutes: Number(e.target.value) || 30,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="buffer-minutes">{t("bufferLabel")}</Label>
                <Input
                  id="buffer-minutes"
                  type="number"
                  min={0}
                  max={240}
                  disabled={!canEdit}
                  value={draft.buffer_minutes}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      buffer_minutes: Number(e.target.value) || 0,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="advance-notice">
                  {t("advanceNoticeLabel")}
                </Label>
                <Input
                  id="advance-notice"
                  type="number"
                  min={0}
                  max={43200}
                  disabled={!canEdit}
                  value={draft.advance_notice_minutes}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      advance_notice_minutes: Number(e.target.value) || 0,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="max-days">{t("maxDaysLabel")}</Label>
                <Input
                  id="max-days"
                  type="number"
                  min={1}
                  max={365}
                  disabled={!canEdit}
                  value={draft.max_days_in_advance}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      max_days_in_advance: Number(e.target.value) || 30,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="max-per-slot">{t("maxPerSlotLabel")}</Label>
                <Input
                  id="max-per-slot"
                  type="number"
                  min={1}
                  max={100}
                  disabled={!canEdit}
                  value={draft.max_bookings_per_slot}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      max_bookings_per_slot: Number(e.target.value) || 1,
                    })
                  }
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="default-location">
                  {t("defaultLocationLabel")}
                </Label>
                <Input
                  id="default-location"
                  disabled={!canEdit}
                  value={draft.default_location_or_link ?? ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      default_location_or_link: e.target.value || null,
                    })
                  }
                  placeholder={t("defaultLocationPlaceholder")}
                />
              </div>

              <div className="flex items-end gap-3">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor="reminder-minutes">
                    {t("reminderWindowLabel")}
                  </Label>
                  <Input
                    id="reminder-minutes"
                    type="number"
                    min={5}
                    max={10080}
                    disabled={!canEdit || !draft.reminder_enabled}
                    value={draft.reminder_minutes_before}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        reminder_minutes_before: Number(e.target.value) || 60,
                      })
                    }
                  />
                </div>
                <div className="flex h-9 items-center gap-2">
                  <Switch
                    disabled={!canEdit}
                    checked={draft.reminder_enabled}
                    onCheckedChange={(checked) =>
                      setDraft({ ...draft, reminder_enabled: Boolean(checked) })
                    }
                  />
                  <span className="text-xs text-muted-foreground">
                    {t("remindSwitchLabel")}
                  </span>
                </div>
              </div>
            </div>

            {/* Working Hours Grid */}
            <div className="space-y-2.5">
              <Label>{t("workingHoursLabel")}</Label>
              <div className="divide-y divide-border rounded-lg border border-border">
                {DAY_OF_WEEK_KEYS.map((dayKey) => {
                  const day = draft.working_hours[dayKey];
                  return (
                    <div
                      key={dayKey}
                      className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
                    >
                      <div className="flex w-32 items-center gap-2.5">
                        <Switch
                          disabled={!canEdit}
                          checked={day.enabled}
                          onCheckedChange={(checked) =>
                            setDraft({
                              ...draft,
                              working_hours: {
                                ...draft.working_hours,
                                [dayKey]: {
                                  ...day,
                                  enabled: Boolean(checked),
                                },
                              },
                            })
                          }
                        />
                        <span className="text-sm font-medium">
                          {t(`days.${dayKey}`)}
                        </span>
                      </div>

                      {day.enabled ? (
                        <div className="flex items-center gap-2">
                          <Input
                            type="time"
                            disabled={!canEdit}
                            value={day.start}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                working_hours: {
                                  ...draft.working_hours,
                                  [dayKey]: { ...day, start: e.target.value },
                                },
                              })
                            }
                            className="w-32"
                          />
                          <span className="text-xs text-muted-foreground">
                            {t("timeRangeSeparator")}
                          </span>
                          <Input
                            type="time"
                            disabled={!canEdit}
                            value={day.end}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                working_hours: {
                                  ...draft.working_hours,
                                  [dayKey]: { ...day, end: e.target.value },
                                },
                              })
                            }
                            className="w-32"
                          />
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {t("unavailable")}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {canEdit && (
              <div className="flex justify-end">
                <Button type="submit" disabled={savingSettings}>
                  {savingSettings ? (
                    <Loader2 className="mr-2 size-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 size-4" />
                  )}
                  {t("saveBtn")}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </form>
    </div>
  );
}
