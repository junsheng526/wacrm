"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { contactSearchFilter } from "@/lib/contacts/search-filter";
import { getZonedDateString } from "@/lib/bookings/timezone";
import type { AvailableSlot, Booking, Contact } from "@/types";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Calendar, Clock, Loader2, Search, User, Video } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export interface BookingModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-filled contact (e.g. from the Shared Inbox right sidebar). */
  initialContact?: Pick<Contact, "id" | "name" | "phone" | "email"> | null;
  /** Pre-filled conversation ID when launched from Inbox. */
  conversationId?: string | null;
  /** When set, the modal operates in Reschedule mode for this booking. */
  rescheduleTarget?: Booking | null;
  /** Workspace IANA timezone when already loaded by the parent page. */
  workspaceTimezone?: string | null;
  onSaved?: (booking: Booking) => void;
}

const DEFAULT_TIMEZONE = "Asia/Kuala_Lumpur";

function safeZonedDateString(date: Date, timeZone: string): string {
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  try {
    return getZonedDateString(safeDate, timeZone);
  } catch {
    return getZonedDateString(safeDate, "UTC");
  }
}

export function BookingModal({
  open,
  onOpenChange,
  initialContact = null,
  conversationId = null,
  rescheduleTarget = null,
  workspaceTimezone = null,
  onSaved,
}: BookingModalProps) {
  const t = useTranslations("Bookings.modal");
  const isReschedule = Boolean(rescheduleTarget);
  const dateTouchedRef = useRef(false);

  const [contactSearch, setContactSearch] = useState("");
  const [contacts, setContacts] = useState<
    Pick<Contact, "id" | "name" | "phone" | "email">[]
  >([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [selectedContact, setSelectedContact] = useState<Pick<
    Contact,
    "id" | "name" | "phone" | "email"
  > | null>(initialContact);

  const [title, setTitle] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [notes, setNotes] = useState("");

  const [slotsTimezone, setSlotsTimezone] = useState(
    workspaceTimezone || DEFAULT_TIMEZONE,
  );
  const [selectedDate, setSelectedDate] = useState(() =>
    safeZonedDateString(new Date(), workspaceTimezone || DEFAULT_TIMEZONE),
  );
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<AvailableSlot | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Reset form state whenever modal opens or target changes.
  useEffect(() => {
    if (!open) return;
    dateTouchedRef.current = false;

    const initialTz =
      rescheduleTarget?.timezone || workspaceTimezone || DEFAULT_TIMEZONE;
    setSlotsTimezone(initialTz);

    if (rescheduleTarget) {
      setSelectedContact({
        id: rescheduleTarget.contact_id,
        name: rescheduleTarget.customer_name,
        phone: rescheduleTarget.customer_phone ?? "",
        email: rescheduleTarget.customer_email ?? undefined,
      });
      setTitle(rescheduleTarget.title);
      setCustomerName(rescheduleTarget.customer_name);
      setCustomerEmail(rescheduleTarget.customer_email ?? "");
      setNotes(rescheduleTarget.notes ?? "");
      setSelectedDate(
        safeZonedDateString(new Date(rescheduleTarget.start_time), initialTz),
      );
    } else if (initialContact) {
      setSelectedContact(initialContact);
      setTitle(
        initialContact.name
          ? t("defaultCallTitleWith", { name: initialContact.name })
          : t("defaultCallTitle"),
      );
      setCustomerName(initialContact.name ?? "");
      setCustomerEmail(initialContact.email ?? "");
      setNotes("");
      setSelectedDate(safeZonedDateString(new Date(), initialTz));
    } else {
      setSelectedContact(null);
      setContactSearch("");
      setTitle(t("defaultCallTitle"));
      setCustomerName("");
      setCustomerEmail("");
      setNotes("");
      setSelectedDate(safeZonedDateString(new Date(), initialTz));
    }
    setSelectedSlot(null);
  }, [open, initialContact, rescheduleTarget, workspaceTimezone, t]);

  // Search contacts when creating a new booking without a pre-filled contact.
  useEffect(() => {
    if (!open || isReschedule || initialContact) return;
    let active = true;

    const timer = setTimeout(async () => {
      const q = contactSearch.trim();
      const filter = q ? contactSearchFilter(q, { includeEmail: true }) : null;
      if (q && !filter) {
        if (active) {
          setContacts([]);
          setLoadingContacts(false);
        }
        return;
      }

      setLoadingContacts(true);
      try {
        const supabase = createClient();
        let query = supabase
          .from("contacts")
          .select("id, name, phone, email")
          .order("updated_at", { ascending: false })
          .limit(15);

        if (filter) {
          query = query.or(filter);
        }

        const { data } = await query;
        if (active && data) {
          setContacts(
            data as Pick<Contact, "id" | "name" | "phone" | "email">[],
          );
        }
      } finally {
        if (active) setLoadingContacts(false);
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, isReschedule, initialContact, contactSearch]);

  // Fetch live availability slots for selectedDate.
  const fetchSlots = useCallback(async () => {
    if (!open || !selectedDate) return;
    setLoadingSlots(true);
    setSelectedSlot(null);
    try {
      const params = new URLSearchParams({ date: selectedDate });
      if (rescheduleTarget) {
        params.set("excludeBookingId", rescheduleTarget.id);
      }
      const res = await fetch(`/api/bookings/slots?${params.toString()}`);
      const data = (await res.json().catch(() => null)) as {
        slots?: AvailableSlot[];
        timezone?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        toast.error(data?.error ?? t("toasts.slotsLoadFailed"));
        setSlots([]);
        return;
      }
      if (data?.timezone) {
        setSlotsTimezone(data.timezone);
        if (!isReschedule && !dateTouchedRef.current) {
          const zonedToday = safeZonedDateString(new Date(), data.timezone);
          dateTouchedRef.current = true;
          if (selectedDate !== zonedToday) {
            setSelectedDate(zonedToday);
            return;
          }
        }
      }
      setSlots(data?.slots ?? []);
    } catch {
      toast.error(t("toasts.slotsLoadFailed"));
      setSlots([]);
    } finally {
      setLoadingSlots(false);
    }
  }, [open, selectedDate, rescheduleTarget, isReschedule, t]);

  useEffect(() => {
    void fetchSlots();
  }, [fetchSlots]);

  const handleSelectContact = (
    contact: Pick<Contact, "id" | "name" | "phone" | "email">,
  ) => {
    setSelectedContact(contact);
    setCustomerName(contact.name ?? "");
    setCustomerEmail(contact.email ?? "");
    if (!title || title === t("defaultCallTitle")) {
      setTitle(
        contact.name
          ? t("defaultCallTitleWith", { name: contact.name })
          : t("defaultCallTitle"),
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSlot) {
      toast.error(t("toasts.selectSlotRequired"));
      return;
    }

    setSubmitting(true);
    try {
      if (isReschedule && rescheduleTarget) {
        const res = await fetch(`/api/bookings/${rescheduleTarget.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            start_time: selectedSlot.start,
            end_time: selectedSlot.end,
            timezone: slotsTimezone,
            notes: notes.trim() || undefined,
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          booking?: Booking;
          error?: string;
        } | null;
        if (!res.ok || !data?.booking) {
          toast.error(data?.error ?? t("toasts.rescheduleFailed"));
          if (res.status === 409) void fetchSlots();
          return;
        }
        toast.success(t("toasts.rescheduleSuccess"));
        onSaved?.(data.booking);
        onOpenChange(false);
      } else {
        if (!selectedContact) {
          toast.error(t("toasts.selectContactRequired"));
          return;
        }
        const defaultName =
          customerName.trim() || selectedContact.name || t("unnamedContact");
        const res = await fetch("/api/bookings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contact_id: selectedContact.id,
            conversation_id: conversationId ?? undefined,
            title:
              title.trim() ||
              t("defaultCallTitleWith", { name: defaultName }),
            customer_name:
              customerName.trim() || selectedContact.name || defaultName,
            customer_phone: selectedContact.phone || undefined,
            customer_email: customerEmail.trim() || undefined,
            start_time: selectedSlot.start,
            end_time: selectedSlot.end,
            timezone: slotsTimezone,
            notes: notes.trim() || undefined,
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          booking?: Booking;
          error?: string;
        } | null;
        if (!res.ok || !data?.booking) {
          toast.error(data?.error ?? t("toasts.createFailed"));
          if (res.status === 409) void fetchSlots();
          return;
        }
        toast.success(
          data.booking.meet_link
            ? t("toasts.createdWithMeet")
            : t("toasts.created"),
        );
        onSaved?.(data.booking);
        onOpenChange(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const minDate = safeZonedDateString(new Date(), slotsTimezone);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Calendar className="size-4 text-primary" />
            {isReschedule ? t("rescheduleTitle") : t("newTitle")}
          </DialogTitle>
          <DialogDescription>
            {isReschedule
              ? t("rescheduleDesc", {
                  name: rescheduleTarget?.customer_name ?? "",
                })
              : t("newDesc")}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {!isReschedule && !initialContact && (
            <div className="space-y-2">
              <Label>{t("contactLabel")}</Label>
              {selectedContact ? (
                <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <User className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium">
                      {selectedContact.name || selectedContact.phone}
                    </span>
                    {selectedContact.phone && (
                      <span className="truncate text-xs text-muted-foreground">
                        {selectedContact.phone}
                      </span>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedContact(null)}
                  >
                    {t("changeContact")}
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
                    <Input
                      value={contactSearch}
                      onChange={(e) => setContactSearch(e.target.value)}
                      placeholder={t("searchPlaceholder")}
                      className="pl-8"
                    />
                  </div>
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-border bg-card">
                    {loadingContacts ? (
                      <div className="flex items-center justify-center py-4 text-xs text-muted-foreground">
                        <Loader2 className="mr-2 size-3.5 animate-spin" />
                        {t("searchingContacts")}
                      </div>
                    ) : contacts.length === 0 ? (
                      <p className="py-4 text-center text-xs text-muted-foreground">
                        {t("noMatchingContacts")}
                      </p>
                    ) : (
                      contacts.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleSelectContact(c)}
                          className="flex w-full items-center justify-between border-b border-border/50 px-3 py-2 text-left text-sm transition-colors last:border-b-0 hover:bg-muted/60"
                        >
                          <span className="truncate font-medium">
                            {c.name || c.phone || t("unnamedContact")}
                          </span>
                          <span className="ml-2 shrink-0 text-xs text-muted-foreground">
                            {c.phone}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {!isReschedule && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="booking-title">{t("titleLabel")}</Label>
                  <Input
                    id="booking-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t("titlePlaceholder")}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="booking-customer-name">
                    {t("customerNameLabel")}
                  </Label>
                  <Input
                    id="booking-customer-name"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder={t("customerNamePlaceholder")}
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="booking-customer-email">
                  {t("customerEmailLabel")}{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    {t("customerEmailHint")}
                  </span>
                </Label>
                <Input
                  id="booking-customer-email"
                  type="email"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder={t("customerEmailPlaceholder")}
                />
              </div>
            </>
          )}

          {/* Date & Live Slot Picker */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="booking-date">{t("dateLabel")}</Label>
              <span className="text-xs text-muted-foreground">
                {t("timezoneLabel", { timezone: slotsTimezone })}
              </span>
            </div>
            <Input
              id="booking-date"
              type="date"
              value={selectedDate}
              min={minDate}
              onChange={(e) => {
                dateTouchedRef.current = true;
                setSelectedDate(e.target.value);
              }}
              required
            />
          </div>

          <div className="space-y-2">
            <Label className="flex items-center gap-1.5">
              <Clock className="size-3.5 text-muted-foreground" />
              {t("availableSlotsLabel")}
            </Label>
            {loadingSlots ? (
              <div className="flex items-center justify-center rounded-lg border border-border py-6 text-xs text-muted-foreground">
                <Loader2 className="mr-2 size-4 animate-spin" />
                {t("checkingSlots")}
              </div>
            ) : slots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                {t("noSlots")}
              </div>
            ) : (
              <div className="grid max-h-44 grid-cols-3 gap-2 overflow-y-auto rounded-lg border border-border bg-muted/20 p-2 sm:grid-cols-4">
                {slots.map((slot) => {
                  const isSelected = selectedSlot?.start === slot.start;
                  return (
                    <button
                      key={slot.start}
                      type="button"
                      onClick={() => setSelectedSlot(slot)}
                      className={cn(
                        "rounded-md border px-2.5 py-2 text-xs font-medium transition-colors",
                        isSelected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-foreground hover:border-primary/50 hover:bg-primary/5",
                      )}
                    >
                      {slot.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="booking-notes">{t("notesLabel")}</Label>
            <Textarea
              id="booking-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t("notesPlaceholder")}
            />
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              {t("cancelBtn")}
            </Button>
            <Button
              type="submit"
              disabled={
                submitting || !selectedSlot || (!isReschedule && !selectedContact)
              }
            >
              {submitting ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <Video className="mr-2 size-4" />
              )}
              {isReschedule
                ? t("confirmRescheduleBtn")
                : t("confirmBookingBtn")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
