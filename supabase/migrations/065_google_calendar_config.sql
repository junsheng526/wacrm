-- ============================================================
-- 065_google_calendar_config.sql
--
-- Per-tenant Google Calendar OAuth 2.0 application credentials.
-- Mirrors `whatsapp_config` so every workspace configures its own
-- Google Cloud OAuth Client ID and AES-256-GCM encrypted Client
-- Secret independently without global env fallbacks.
--
-- Idempotent — safe to re-run.
-- ============================================================

CREATE OR REPLACE FUNCTION public.update_google_calendar_config_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE IF NOT EXISTS google_calendar_config (
  account_id              uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  user_id                 uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  client_id               text NOT NULL,
  client_secret_encrypted text NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE google_calendar_config ENABLE ROW LEVEL SECURITY;

-- Only owner & admin may inspect or mutate workspace OAuth app credentials.
DROP POLICY IF EXISTS google_calendar_config_select ON google_calendar_config;
CREATE POLICY google_calendar_config_select ON google_calendar_config
  FOR SELECT USING (is_account_member(google_calendar_config.account_id, 'admin'));

DROP POLICY IF EXISTS google_calendar_config_insert ON google_calendar_config;
CREATE POLICY google_calendar_config_insert ON google_calendar_config
  FOR INSERT WITH CHECK (is_account_member(google_calendar_config.account_id, 'admin'));

DROP POLICY IF EXISTS google_calendar_config_update ON google_calendar_config;
CREATE POLICY google_calendar_config_update ON google_calendar_config
  FOR UPDATE USING (is_account_member(google_calendar_config.account_id, 'admin'))
  WITH CHECK (is_account_member(google_calendar_config.account_id, 'admin'));

DROP POLICY IF EXISTS google_calendar_config_delete ON google_calendar_config;
CREATE POLICY google_calendar_config_delete ON google_calendar_config
  FOR DELETE USING (is_account_member(google_calendar_config.account_id, 'admin'));

DROP TRIGGER IF EXISTS google_calendar_config_updated_at ON google_calendar_config;
CREATE TRIGGER google_calendar_config_updated_at
  BEFORE UPDATE ON google_calendar_config
  FOR EACH ROW
  EXECUTE FUNCTION public.update_google_calendar_config_updated_at();
