-- ============================================================
-- 062_invite_pending_accounts.sql
--
-- Invite-path signups must not silently become 14-day trial
-- owners. When auth.users.raw_user_meta_data.invite_token is set
-- at signup, we still create the personal account (profiles
-- require account_id NOT NULL) but mark it invite_pending and
-- skip subscription provisioning. Redeem deletes that orphan as
-- before. convert_invite_pending_to_self_serve is the explicit
-- "Start my own workspace" escape hatch when the invite cannot
-- be accepted.
-- ============================================================

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS invite_pending BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.accounts.invite_pending IS
  'True when the account was created only as a holding cell for an invite signup. No trial subscription until convert_invite_pending_to_self_serve, or the row is deleted on redeem.';

-- ------------------------------------------------------------
-- Signup trigger — honour invite_token metadata
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name TEXT;
  v_account_id UUID;
  v_invite_token TEXT;
  v_invite_pending BOOLEAN;
BEGIN
  v_full_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');
  v_invite_token := NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'invite_token', '')), '');
  v_invite_pending := v_invite_token IS NOT NULL;

  INSERT INTO public.accounts (name, owner_user_id, invite_pending)
  VALUES (
    COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'),
    NEW.id,
    v_invite_pending
  )
  RETURNING id INTO v_account_id;

  INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role)
  VALUES (NEW.id, v_full_name, NEW.email, v_account_id, 'owner');

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to bootstrap account/profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;

-- ------------------------------------------------------------
-- Skip trial for invite-pending personal accounts
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.provision_account_subscription()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.invite_pending THEN
    RETURN NEW;
  END IF;

  INSERT INTO account_subscriptions (account_id, plan_code, status, current_period_end, provider)
  VALUES (NEW.id, 'trial', 'trialing', NOW() + INTERVAL '14 days', 'manual')
  ON CONFLICT (account_id) DO NOTHING;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.provision_account_subscription() OWNER TO postgres;

-- ------------------------------------------------------------
-- Explicit opt-in: convert holding account → self-serve trial
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.convert_invite_pending_to_self_serve()
RETURNS UUID  -- the caller's account_id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_account_id UUID;
  v_owner UUID;
  v_pending BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT p.account_id, a.owner_user_id, a.invite_pending
  INTO v_account_id, v_owner, v_pending
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF a;

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_owner <> v_caller_id THEN
    RAISE EXCEPTION 'Only the owner of an invite-pending account can convert it'
      USING ERRCODE = '42501';
  END IF;

  IF NOT v_pending THEN
    -- Idempotent: already a normal account.
    RETURN v_account_id;
  END IF;

  UPDATE accounts
  SET invite_pending = false
  WHERE id = v_account_id;

  INSERT INTO account_subscriptions (account_id, plan_code, status, current_period_end, provider)
  VALUES (v_account_id, 'trial', 'trialing', NOW() + INTERVAL '14 days', 'manual')
  ON CONFLICT (account_id) DO NOTHING;

  RETURN v_account_id;
END;
$$;

ALTER FUNCTION public.convert_invite_pending_to_self_serve() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.convert_invite_pending_to_self_serve() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.convert_invite_pending_to_self_serve() TO authenticated;

-- ------------------------------------------------------------
-- Helper used by app middleware / requireRole — cheap membership
-- read of invite_pending for the current user.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_account_invite_pending()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pending BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT a.invite_pending
  INTO v_pending
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = auth.uid();

  RETURN COALESCE(v_pending, false);
END;
$$;

ALTER FUNCTION public.current_account_invite_pending() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.current_account_invite_pending() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_account_invite_pending() TO authenticated;
