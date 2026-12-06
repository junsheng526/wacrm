-- ============================================================
-- 064_device_tokens.sql
--
-- FCM / push notification device token registration for native
-- mobile (Android / iOS) and web clients.
--
-- Idempotent — safe to re-run.
-- ============================================================

CREATE OR REPLACE FUNCTION public.update_device_tokens_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE IF NOT EXISTS device_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token       text NOT NULL,
  platform    text NOT NULL DEFAULT 'android'
                CHECK (platform IN ('android', 'ios', 'web')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, token)
);

CREATE INDEX IF NOT EXISTS idx_device_tokens_account_id
  ON device_tokens(account_id);

CREATE INDEX IF NOT EXISTS idx_device_tokens_user_id
  ON device_tokens(user_id);

CREATE INDEX IF NOT EXISTS idx_device_tokens_account_user
  ON device_tokens(account_id, user_id);

ALTER TABLE device_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS device_tokens_select ON device_tokens;
CREATE POLICY device_tokens_select ON device_tokens
  FOR SELECT USING (
    auth.uid() = device_tokens.user_id
    AND is_account_member(device_tokens.account_id)
  );

DROP POLICY IF EXISTS device_tokens_insert ON device_tokens;
CREATE POLICY device_tokens_insert ON device_tokens
  FOR INSERT WITH CHECK (
    auth.uid() = device_tokens.user_id
    AND is_account_member(device_tokens.account_id)
  );

DROP POLICY IF EXISTS device_tokens_update ON device_tokens;
CREATE POLICY device_tokens_update ON device_tokens
  FOR UPDATE USING (auth.uid() = device_tokens.user_id)
  WITH CHECK (
    auth.uid() = device_tokens.user_id
    AND is_account_member(device_tokens.account_id)
  );

DROP POLICY IF EXISTS device_tokens_delete ON device_tokens;
CREATE POLICY device_tokens_delete ON device_tokens
  FOR DELETE USING (
    auth.uid() = device_tokens.user_id
    AND is_account_member(device_tokens.account_id)
  );

DROP TRIGGER IF EXISTS device_tokens_updated_at ON device_tokens;
CREATE TRIGGER device_tokens_updated_at
  BEFORE UPDATE ON device_tokens
  FOR EACH ROW
  EXECUTE FUNCTION public.update_device_tokens_updated_at();
