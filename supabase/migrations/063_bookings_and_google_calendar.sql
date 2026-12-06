-- ============================================================
-- 063_bookings_and_google_calendar.sql
--
-- Full-stack Appointment & Call Booking System with Two-Way
-- Google Calendar Sync.
--
-- Tables:
--   1. google_calendar_connections — 1 active OAuth connection per account
--   2. booking_settings            — 1 configuration row per account
--   3. bookings                    — scheduled appointments & calls
--
-- Also extends `messages.sender_type` to permit `'system'` so booking
-- activity events can be recorded in the conversation timeline.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- Shared updated_at trigger helper
CREATE OR REPLACE FUNCTION public.update_bookings_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- 1. google_calendar_connections
-- ============================================================
CREATE TABLE IF NOT EXISTS google_calendar_connections (
  account_id              uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  google_email            text NOT NULL,
  calendar_id             text NOT NULL DEFAULT 'primary',
  access_token_encrypted  text NOT NULL,
  refresh_token_encrypted text NOT NULL,
  token_expires_at        timestamptz NOT NULL,
  auto_create_meet        boolean NOT NULL DEFAULT true,
  send_guest_invites      boolean NOT NULL DEFAULT true,
  status                  text NOT NULL DEFAULT 'active'
                            CHECK (status IN ('active', 'revoked', 'error')),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE google_calendar_connections ENABLE ROW LEVEL SECURITY;

-- Only owner & admin may inspect or mutate OAuth connections.
DROP POLICY IF EXISTS google_calendar_connections_select ON google_calendar_connections;
CREATE POLICY google_calendar_connections_select ON google_calendar_connections
  FOR SELECT USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS google_calendar_connections_insert ON google_calendar_connections;
CREATE POLICY google_calendar_connections_insert ON google_calendar_connections
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS google_calendar_connections_update ON google_calendar_connections;
CREATE POLICY google_calendar_connections_update ON google_calendar_connections
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS google_calendar_connections_delete ON google_calendar_connections;
CREATE POLICY google_calendar_connections_delete ON google_calendar_connections
  FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS google_calendar_connections_updated_at ON google_calendar_connections;
CREATE TRIGGER google_calendar_connections_updated_at
  BEFORE UPDATE ON google_calendar_connections
  FOR EACH ROW
  EXECUTE FUNCTION public.update_bookings_updated_at();

-- ============================================================
-- 2. booking_settings
-- ============================================================
CREATE TABLE IF NOT EXISTS booking_settings (
  account_id                uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled                   boolean NOT NULL DEFAULT true,
  timezone                  text NOT NULL DEFAULT 'Asia/Kuala_Lumpur',
  slot_duration_minutes     integer NOT NULL DEFAULT 30
                              CHECK (slot_duration_minutes BETWEEN 5 AND 480),
  buffer_minutes            integer NOT NULL DEFAULT 15
                              CHECK (buffer_minutes BETWEEN 0 AND 240),
  max_bookings_per_slot     integer NOT NULL DEFAULT 1
                              CHECK (max_bookings_per_slot BETWEEN 1 AND 100),
  advance_notice_minutes    integer NOT NULL DEFAULT 60
                              CHECK (advance_notice_minutes >= 0),
  max_days_in_advance       integer NOT NULL DEFAULT 30
                              CHECK (max_days_in_advance BETWEEN 1 AND 365),
  working_hours             jsonb NOT NULL DEFAULT '{
    "mon": { "enabled": true,  "start": "09:00", "end": "17:00" },
    "tue": { "enabled": true,  "start": "09:00", "end": "17:00" },
    "wed": { "enabled": true,  "start": "09:00", "end": "17:00" },
    "thu": { "enabled": true,  "start": "09:00", "end": "17:00" },
    "fri": { "enabled": true,  "start": "09:00", "end": "17:00" },
    "sat": { "enabled": false, "start": "09:00", "end": "13:00" },
    "sun": { "enabled": false, "start": "09:00", "end": "13:00" }
  }'::jsonb,
  default_location_or_link  text,
  reminder_enabled          boolean NOT NULL DEFAULT true,
  reminder_minutes_before   integer NOT NULL DEFAULT 60
                              CHECK (reminder_minutes_before BETWEEN 5 AND 10080),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE booking_settings ENABLE ROW LEVEL SECURITY;

-- Any member (viewer+) can read booking settings; only owner/admin can edit.
DROP POLICY IF EXISTS booking_settings_select ON booking_settings;
CREATE POLICY booking_settings_select ON booking_settings
  FOR SELECT USING (is_account_member(account_id));

DROP POLICY IF EXISTS booking_settings_insert ON booking_settings;
CREATE POLICY booking_settings_insert ON booking_settings
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS booking_settings_update ON booking_settings;
CREATE POLICY booking_settings_update ON booking_settings
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS booking_settings_delete ON booking_settings;
CREATE POLICY booking_settings_delete ON booking_settings
  FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS booking_settings_updated_at ON booking_settings;
CREATE TRIGGER booking_settings_updated_at
  BEFORE UPDATE ON booking_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.update_bookings_updated_at();

-- ============================================================
-- 3. bookings
-- ============================================================
CREATE TABLE IF NOT EXISTS bookings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id        uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id   uuid REFERENCES conversations(id) ON DELETE SET NULL,
  assigned_user_id  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  title             text NOT NULL,
  customer_name     text NOT NULL,
  customer_phone    text,
  customer_email    text,
  start_time        timestamptz NOT NULL,
  end_time          timestamptz NOT NULL,
  timezone          text NOT NULL DEFAULT 'Asia/Kuala_Lumpur',
  status            text NOT NULL DEFAULT 'confirmed'
                      CHECK (status IN ('pending', 'confirmed', 'completed', 'cancelled', 'no_show')),
  booked_by         text NOT NULL DEFAULT 'staff'
                      CHECK (booked_by IN ('staff', 'ai', 'api')),
  google_event_id   text,
  meet_link         text,
  location_or_link  text,
  notes             text,
  reminder_sent_at  timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_bookings_account_start_status
  ON bookings(account_id, start_time, status);

CREATE INDEX IF NOT EXISTS idx_bookings_account_contact
  ON bookings(account_id, contact_id);

CREATE INDEX IF NOT EXISTS idx_bookings_account_google_event
  ON bookings(account_id, google_event_id)
  WHERE google_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bookings_reminder_due
  ON bookings(start_time)
  WHERE status = 'confirmed' AND reminder_sent_at IS NULL;

ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;

-- Viewer+ can read bookings; owner, admin, and agent can create/update/cancel.
DROP POLICY IF EXISTS bookings_select ON bookings;
CREATE POLICY bookings_select ON bookings
  FOR SELECT USING (is_account_member(account_id));

DROP POLICY IF EXISTS bookings_insert ON bookings;
CREATE POLICY bookings_insert ON bookings
  FOR INSERT WITH CHECK (
    is_account_member(bookings.account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = bookings.contact_id
        AND c.account_id = bookings.account_id
    )
    AND (
      bookings.conversation_id IS NULL
      OR EXISTS (
        SELECT 1 FROM conversations conv
        WHERE conv.id = bookings.conversation_id
          AND conv.account_id = bookings.account_id
      )
    )
    AND (
      bookings.assigned_user_id IS NULL
      OR EXISTS (
        SELECT 1 FROM profiles p
        WHERE p.user_id = bookings.assigned_user_id
          AND p.account_id = bookings.account_id
      )
    )
  );

DROP POLICY IF EXISTS bookings_update ON bookings;
CREATE POLICY bookings_update ON bookings
  FOR UPDATE USING (is_account_member(bookings.account_id, 'agent'))
  WITH CHECK (
    is_account_member(bookings.account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = bookings.contact_id
        AND c.account_id = bookings.account_id
    )
    AND (
      bookings.conversation_id IS NULL
      OR EXISTS (
        SELECT 1 FROM conversations conv
        WHERE conv.id = bookings.conversation_id
          AND conv.account_id = bookings.account_id
      )
    )
    AND (
      bookings.assigned_user_id IS NULL
      OR EXISTS (
        SELECT 1 FROM profiles p
        WHERE p.user_id = bookings.assigned_user_id
          AND p.account_id = bookings.account_id
      )
    )
  );

DROP POLICY IF EXISTS bookings_delete ON bookings;
CREATE POLICY bookings_delete ON bookings
  FOR DELETE USING (is_account_member(account_id, 'agent'));

DROP TRIGGER IF EXISTS bookings_updated_at ON bookings;
CREATE TRIGGER bookings_updated_at
  BEFORE UPDATE ON bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.update_bookings_updated_at();

-- ============================================================
-- 4. Allow 'system' activity events in messages timeline
-- ============================================================
ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_sender_type_check;
ALTER TABLE messages
  ADD CONSTRAINT messages_sender_type_check
  CHECK (sender_type IN ('customer', 'agent', 'bot', 'system'));

-- ============================================================
-- 5. Atomic booking reservation & reschedule RPCs
--    Serializes capacity checks + DB writes per account_id via
--    pg_advisory_xact_lock to eliminate double-booking TOCTOU races.
-- ============================================================
CREATE OR REPLACE FUNCTION public.create_booking_atomic(
  p_account_id              uuid,
  p_contact_id              uuid,
  p_conversation_id         uuid,
  p_assigned_user_id        uuid,
  p_title                   text,
  p_customer_name           text,
  p_customer_phone          text,
  p_customer_email          text,
  p_start_time              timestamptz,
  p_end_time                timestamptz,
  p_timezone                text,
  p_booked_by               text,
  p_location_or_link        text,
  p_notes                   text,
  p_skip_availability_check boolean DEFAULT false
) RETURNS bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_buffer_minutes integer := 15;
  v_max_per_slot   integer := 1;
  v_overlap_count  integer := 0;
  v_booking        bookings%ROWTYPE;
BEGIN
  IF p_end_time <= p_start_time THEN
    RAISE EXCEPTION 'invalid_time' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_account_id::text));

  IF NOT EXISTS (
    SELECT 1 FROM contacts c
    WHERE c.id = p_contact_id AND c.account_id = p_account_id
  ) THEN
    RAISE EXCEPTION 'contact_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_conversation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM conversations conv
    WHERE conv.id = p_conversation_id AND conv.account_id = p_account_id
  ) THEN
    RAISE EXCEPTION 'conversation_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_assigned_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.user_id = p_assigned_user_id AND p.account_id = p_account_id
  ) THEN
    RAISE EXCEPTION 'invalid_assignee' USING ERRCODE = '22023';
  END IF;

  SELECT bs.buffer_minutes, bs.max_bookings_per_slot
  INTO v_buffer_minutes, v_max_per_slot
  FROM booking_settings bs
  WHERE bs.account_id = p_account_id;

  IF NOT FOUND THEN
    v_buffer_minutes := 15;
    v_max_per_slot := 1;
  END IF;

  v_buffer_minutes := COALESCE(v_buffer_minutes, 15);
  v_max_per_slot := COALESCE(v_max_per_slot, 1);

  IF NOT COALESCE(p_skip_availability_check, false) THEN
    SELECT COUNT(*)::integer
    INTO v_overlap_count
    FROM bookings b
    WHERE b.account_id = p_account_id
      AND b.status IN ('pending', 'confirmed')
      AND b.start_time < p_end_time + make_interval(mins => v_buffer_minutes)
      AND b.end_time > p_start_time - make_interval(mins => v_buffer_minutes);

    IF v_overlap_count >= v_max_per_slot THEN
      RAISE EXCEPTION 'slot_unavailable' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  INSERT INTO bookings (
    account_id,
    contact_id,
    conversation_id,
    assigned_user_id,
    title,
    customer_name,
    customer_phone,
    customer_email,
    start_time,
    end_time,
    timezone,
    status,
    booked_by,
    location_or_link,
    notes
  ) VALUES (
    p_account_id,
    p_contact_id,
    p_conversation_id,
    p_assigned_user_id,
    p_title,
    p_customer_name,
    p_customer_phone,
    p_customer_email,
    p_start_time,
    p_end_time,
    p_timezone,
    'confirmed',
    COALESCE(NULLIF(p_booked_by, ''), 'staff'),
    p_location_or_link,
    p_notes
  )
  RETURNING * INTO v_booking;

  RETURN v_booking;
END;
$$;

ALTER FUNCTION public.create_booking_atomic(
  uuid, uuid, uuid, uuid, text, text, text, text, timestamptz, timestamptz, text, text, text, text, boolean
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_booking_atomic(
  uuid, uuid, uuid, uuid, text, text, text, text, timestamptz, timestamptz, text, text, text, text, boolean
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_booking_atomic(
  uuid, uuid, uuid, uuid, text, text, text, text, timestamptz, timestamptz, text, text, text, text, boolean
) TO service_role;

CREATE OR REPLACE FUNCTION public.reschedule_booking_atomic(
  p_account_id          uuid,
  p_booking_id          uuid,
  p_new_start_time      timestamptz,
  p_new_end_time        timestamptz,
  p_timezone            text,
  p_update_notes        boolean DEFAULT false,
  p_notes               text DEFAULT NULL,
  p_expected_contact_id uuid DEFAULT NULL
) RETURNS bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_buffer_minutes integer := 15;
  v_max_per_slot   integer := 1;
  v_overlap_count  integer := 0;
  v_booking        bookings%ROWTYPE;
BEGIN
  IF p_new_end_time <= p_new_start_time THEN
    RAISE EXCEPTION 'invalid_time' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_account_id::text));

  SELECT *
  INTO v_booking
  FROM bookings
  WHERE id = p_booking_id
    AND account_id = p_account_id
  FOR UPDATE;

  IF NOT FOUND OR (
    p_expected_contact_id IS NOT NULL
    AND v_booking.contact_id <> p_expected_contact_id
  ) THEN
    RAISE EXCEPTION 'booking_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_booking.status IN ('cancelled', 'completed') THEN
    RAISE EXCEPTION 'invalid_status:%', v_booking.status USING ERRCODE = 'P0001';
  END IF;

  SELECT bs.buffer_minutes, bs.max_bookings_per_slot
  INTO v_buffer_minutes, v_max_per_slot
  FROM booking_settings bs
  WHERE bs.account_id = p_account_id;

  IF NOT FOUND THEN
    v_buffer_minutes := 15;
    v_max_per_slot := 1;
  END IF;

  v_buffer_minutes := COALESCE(v_buffer_minutes, 15);
  v_max_per_slot := COALESCE(v_max_per_slot, 1);

  SELECT COUNT(*)::integer
  INTO v_overlap_count
  FROM bookings b
  WHERE b.account_id = p_account_id
    AND b.id <> p_booking_id
    AND b.status IN ('pending', 'confirmed')
    AND b.start_time < p_new_end_time + make_interval(mins => v_buffer_minutes)
    AND b.end_time > p_new_start_time - make_interval(mins => v_buffer_minutes);

  IF v_overlap_count >= v_max_per_slot THEN
    RAISE EXCEPTION 'slot_unavailable' USING ERRCODE = 'P0001';
  END IF;

  UPDATE bookings
  SET start_time = p_new_start_time,
      end_time = p_new_end_time,
      timezone = p_timezone,
      status = 'confirmed',
      notes = CASE WHEN p_update_notes THEN NULLIF(BTRIM(p_notes), '') ELSE notes END,
      reminder_sent_at = NULL
  WHERE id = p_booking_id
    AND account_id = p_account_id
  RETURNING * INTO v_booking;

  RETURN v_booking;
END;
$$;

ALTER FUNCTION public.reschedule_booking_atomic(
  uuid, uuid, timestamptz, timestamptz, text, boolean, text, uuid
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reschedule_booking_atomic(
  uuid, uuid, timestamptz, timestamptz, text, boolean, text, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reschedule_booking_atomic(
  uuid, uuid, timestamptz, timestamptz, text, boolean, text, uuid
) TO service_role;
