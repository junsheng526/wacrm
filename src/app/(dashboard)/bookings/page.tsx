"use client";

import { useState, useEffect, useCallback, useMemo, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/hooks/use-auth";
import { canSendMessages } from "@/lib/auth/roles";
import type {
  Booking,
  BookingSettings,
  BookingStatus,
  GoogleCalendarConnectionSummary,
} from "@/types";
import { BookingModal } from "@/components/bookings/booking-modal";
import { BookingSettingsPanel } from "@/components/bookings/booking-settings-panel";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Bot,
  Calendar,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  List,
  Loader2,
  Mail,
  Phone,
  Plus,
  Settings2,
  User,
  Video,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type BookingsTab = "upcoming" | "past" | "cancelled" | "settings";
type ViewMode = "list" | "agenda";

const STATUS_STYLE: Record<BookingStatus, string> = {
  confirmed: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
  pending: "border-amber-500/40 bg-amber-500/10 text-amber-400",
  completed: "border-blue-500/40 bg-blue-500/10 text-blue-400",
  cancelled: "border-border bg-muted text-muted-foreground",
  no_show: "border-destructive/40 bg-destructive/10 text-destructive",
};

function formatBookingRange(
  booking: Booking,
  locale: string,
): {
  dateLabel: string;
  timeLabel: string;
  dayKey: string;
} {
  const start = new Date(booking.start_time);
  const end = new Date(booking.end_time);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return {
      dateLabel: booking.start_time,
      timeLabel: `${booking.start_time} – ${booking.end_time}`,
      dayKey: booking.start_time.slice(0, 10),
    };
  }

  const formatWithZone = (tz: string) => {
    const dateLabel = new Intl.DateTimeFormat(locale, {
      timeZone: tz,
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(start);

    const timeFmt = new Intl.DateTimeFormat(locale, {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
    });
    const timeLabel = `${timeFmt.format(start)} – ${timeFmt.format(end)}`;

    const dayKey = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(start);

    return { dateLabel, timeLabel, dayKey };
  };

  try {
    return formatWithZone(booking.timezone || "Asia/Kuala_Lumpur");
  } catch {
    return formatWithZone("UTC");
  }
}

function BookingsPageContent() {
  const t = useTranslations("Bookings");
  const locale = useLocale();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { accountRole } = useAuth();
  const canManage = accountRole ? canSendMessages(accountRole) : false;

  const initialTab = (searchParams.get("tab") as BookingsTab) || "upcoming";
  const [activeTab, setActiveTab] = useState<BookingsTab>(
    ["upcoming", "past", "cancelled", "settings"].includes(initialTab)
      ? initialTab
      : "upcoming",
  );
  const [viewMode, setViewMode] = useState<ViewMode>("list");

  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loadingBookings, setLoadingBookings] = useState(true);

  const [settings, setSettings] = useState<BookingSettings | null>(null);
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [googleSecretCorrupted, setGoogleSecretCorrupted] = useState(false);
  const [googleConnection, setGoogleConnection] =
    useState<GoogleCalendarConnectionSummary | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState<Booking | null>(
    null,
  );
  const [busyBookingId, setBusyBookingId] = useState<string | null>(null);

  // Surface OAuth callback status toast once on redirect back from Google.
  useEffect(() => {
    const connected = searchParams.get("connected");
    const oauthError = searchParams.get("error");
    if (connected === "1") {
      toast.success(t("toasts.gcalConnected"));
      router.replace("/bookings?tab=settings");
    } else if (oauthError) {
      toast.error(t("toasts.gcalFailed", { error: oauthError }));
      router.replace("/bookings?tab=settings");
    }
  }, [searchParams, router, t]);

  const fetchSettings = useCallback(async () => {
    const res = await fetch("/api/bookings/settings");
    if (!res.ok) return;
    const data = (await res.json()) as {
      settings: BookingSettings;
      googleCalendar: {
        configured: boolean;
        secretCorrupted?: boolean;
        connection: GoogleCalendarConnectionSummary | null;
      };
    };
    setSettings(data.settings);
    setGoogleConfigured(data.googleCalendar.configured);
    setGoogleSecretCorrupted(Boolean(data.googleCalendar.secretCorrupted));
    setGoogleConnection(data.googleCalendar.connection);
  }, []);

  const fetchBookings = useCallback(async () => {
    if (activeTab === "settings") return;
    setLoadingBookings(true);
    try {
      const res = await fetch(`/api/bookings?tab=${activeTab}`);
      if (!res.ok) {
        toast.error(t("toasts.loadFailed"));
        return;
      }
      const data = (await res.json()) as { bookings?: Booking[] };
      setBookings(data.bookings ?? []);
    } finally {
      setLoadingBookings(false);
    }
  }, [activeTab, t]);

  useEffect(() => {
    void fetchSettings();
  }, [fetchSettings]);

  useEffect(() => {
    void fetchBookings();
  }, [fetchBookings]);

  const handleCopyMeetLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t("toasts.meetCopied"));
    } catch {
      toast.error(t("toasts.copyFailed"));
    }
  };

  const handleStatusChange = async (
    booking: Booking,
    status: BookingStatus,
  ) => {
    setBusyBookingId(booking.id);
    try {
      const res = await fetch(`/api/bookings/${booking.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        toast.error(err?.error ?? t("toasts.updateFailed"));
        return;
      }
      toast.success(
        status === "cancelled"
          ? t("toasts.cancelled")
          : t("toasts.markedStatus", { status: t(`status.${status}`) }),
      );
      await fetchBookings();
    } finally {
      setBusyBookingId(null);
    }
  };

  const agendaGroups = useMemo(() => {
    const map = new Map<string, { dateLabel: string; items: Booking[] }>();
    for (const b of bookings) {
      const { dayKey, dateLabel } = formatBookingRange(b, locale);
      const existing = map.get(dayKey);
      if (existing) {
        existing.items.push(b);
      } else {
        map.set(dayKey, { dateLabel, items: [b] });
      }
    }
    return Array.from(map.entries());
  }, [bookings, locale]);

  const renderBookingCard = (booking: Booking) => {
    const { dateLabel, timeLabel } = formatBookingRange(booking, locale);
    const isBusy = busyBookingId === booking.id;
    const isActionable =
      canManage &&
      booking.status !== "cancelled" &&
      booking.status !== "completed";

    return (
      <Card key={booking.id} className="transition-colors hover:border-border">
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-sm font-semibold text-foreground">
                {booking.title}
              </h3>
              <Badge
                variant="outline"
                className={cn(STATUS_STYLE[booking.status])}
              >
                {t(`status.${booking.status}`)}
              </Badge>
              {booking.booked_by === "ai" && (
                <Badge
                  variant="outline"
                  className="border-primary/40 bg-primary/10 text-primary"
                >
                  <Bot className="mr-1 size-3" />
                  {t("aiBooked")}
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1 text-foreground">
                <Calendar className="size-3.5 text-primary" />
                {dateLabel}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3.5" />
                {timeLabel} ({booking.timezone})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <User className="size-3.5" />
                {booking.customer_name}
              </span>
              {booking.customer_phone && (
                <span className="inline-flex items-center gap-1">
                  <Phone className="size-3.5" />
                  {booking.customer_phone}
                </span>
              )}
              {booking.customer_email && (
                <span className="inline-flex items-center gap-1">
                  <Mail className="size-3.5" />
                  {booking.customer_email}
                </span>
              )}
            </div>

            {booking.notes && (
              <p className="line-clamp-2 text-xs text-muted-foreground">
                {booking.notes}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            {booking.meet_link && (
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleCopyMeetLink(booking.meet_link!)}
                >
                  <Copy className="mr-1.5 size-3.5" />
                  {t("actions.copyMeet")}
                </Button>
                <a
                  href={booking.meet_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/20"
                >
                  <Video className="size-3.5" />
                  {t("actions.join")}
                  <ExternalLink className="size-3" />
                </a>
              </div>
            )}

            {isActionable && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => void handleStatusChange(booking, "completed")}
                >
                  <CheckCircle2 className="mr-1.5 size-3.5 text-emerald-500" />
                  {t("actions.complete")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => {
                    setRescheduleTarget(booking);
                    setModalOpen(true);
                  }}
                >
                  <CalendarClock className="mr-1.5 size-3.5" />
                  {t("actions.reschedule")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={isBusy}
                  onClick={() => void handleStatusChange(booking, "cancelled")}
                >
                  <XCircle className="mr-1.5 size-3.5" />
                  {t("actions.cancel")}
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {t("title")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>

        <div className="flex items-center gap-2">
          {googleConnection?.status === "active" && (
            <Badge
              variant="outline"
              className="hidden border-emerald-500/30 bg-emerald-500/10 text-emerald-400 sm:inline-flex"
            >
              <CheckCircle2 className="mr-1 size-3" />
              {t("gcalSyncedBadge")}
            </Badge>
          )}
          {canManage && (
            <Button
              type="button"
              onClick={() => {
                setRescheduleTarget(null);
                setModalOpen(true);
              }}
            >
              <Plus className="mr-1.5 size-4" />
              {t("newBooking")}
            </Button>
          )}
        </div>
      </div>

      {/* Tabs + View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: "upcoming", label: t("tabs.upcoming") },
              { id: "past", label: t("tabs.past") },
              { id: "cancelled", label: t("tabs.cancelled") },
              { id: "settings", label: t("tabs.settings") },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                activeTab === tab.id
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {tab.id === "settings" && <Settings2 className="size-3.5" />}
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab !== "settings" && (
          <div className="inline-flex rounded-lg border border-border bg-card p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                viewMode === "list"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <List className="size-3.5" />
              {t("view.list")}
            </button>
            <button
              type="button"
              onClick={() => setViewMode("agenda")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                viewMode === "agenda"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <CalendarDays className="size-3.5" />
              {t("view.agenda")}
            </button>
          </div>
        )}
      </div>

      {/* Content */}
      {activeTab === "settings" ? (
        <BookingSettingsPanel
          settings={settings}
          googleConfigured={googleConfigured}
          googleSecretCorrupted={googleSecretCorrupted}
          connection={googleConnection}
          onRefresh={fetchSettings}
        />
      ) : loadingBookings ? (
        <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          {t("loading")}
        </div>
      ) : bookings.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <Calendar className="size-10 text-muted-foreground/50" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                {t(`empty.${activeTab}Title`)}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(`empty.${activeTab}Body`)}
              </p>
            </div>
            {canManage && activeTab === "upcoming" && (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setRescheduleTarget(null);
                  setModalOpen(true);
                }}
              >
                <Plus className="mr-1.5 size-4" />
                {t("newBooking")}
              </Button>
            )}
          </CardContent>
        </Card>
      ) : viewMode === "agenda" ? (
        <div className="space-y-6">
          {agendaGroups.map(([dayKey, group]) => (
            <div key={dayKey} className="space-y-2.5">
              <h2 className="sticky top-0 z-10 flex items-center gap-2 bg-background/95 py-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground backdrop-blur">
                <CalendarDays className="size-3.5 text-primary" />
                {group.dateLabel}
                <Badge variant="secondary" className="ml-1 text-[10px]">
                  {group.items.length}
                </Badge>
              </h2>
              <div className="space-y-2.5">
                {group.items.map(renderBookingCard)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2.5">{bookings.map(renderBookingCard)}</div>
      )}

      <BookingModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        rescheduleTarget={rescheduleTarget}
        workspaceTimezone={settings?.timezone}
        onSaved={() => {
          void fetchBookings();
        }}
      />
    </div>
  );
}

function BookingsFallback() {
  const t = useTranslations("Bookings");
  return (
    <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
      <Loader2 className="mr-2 size-4 animate-spin" />
      {t("loading")}
    </div>
  );
}

export default function BookingsPage() {
  return (
    <Suspense fallback={<BookingsFallback />}>
      <BookingsPageContent />
    </Suspense>
  );
}
