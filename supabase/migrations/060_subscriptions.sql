-- ============================================================
-- 060_subscriptions
--
-- Multi-tenant SaaS subscription & billing tables for Malaysia.
--
-- 1. `account_subscriptions` — 1-to-1 with `accounts`. Tracks plan
--    tier, subscription status, billing period end, payment provider,
--    and optional per-account custom quota overrides.
-- 2. `billing_payments` — immutable audit log of gateway webhooks
--    (Billplz / ToyyibPay / Curlec) and manual DuitNow / bank
--    transfer activations recorded from the /admin portal.
-- 3. Auto-provisioning trigger — every newly created account starts
--    with a 14-day `trial` subscription.
--
-- RLS:
--   - Account members can SELECT their own subscription & payment
--     history.
--   - Only the service role (payment webhooks & /admin routes) can
--     INSERT/UPDATE/DELETE billing records.
-- ============================================================

CREATE TABLE IF NOT EXISTS account_subscriptions (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL DEFAULT 'trial'
    CHECK (plan_code IN ('trial', 'starter', 'pro', 'business')),
  status TEXT NOT NULL DEFAULT 'trialing'
    CHECK (status IN ('trialing', 'active', 'past_due', 'suspended', 'canceled')),
  current_period_end TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days'),
  provider TEXT NOT NULL DEFAULT 'manual'
    CHECK (provider IN ('billplz', 'toyyibpay', 'curlec', 'manual')),
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  custom_limits JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_account_subscriptions_status
  ON account_subscriptions(status);

CREATE INDEX IF NOT EXISTS idx_account_subscriptions_period_end
  ON account_subscriptions(current_period_end);

CREATE TABLE IF NOT EXISTS billing_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL
    CHECK (plan_code IN ('trial', 'starter', 'pro', 'business')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly'
    CHECK (billing_cycle IN ('monthly', 'annual', 'custom')),
  amount_myr_sen INTEGER NOT NULL CHECK (amount_myr_sen >= 0),
  currency TEXT NOT NULL DEFAULT 'MYR',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'failed', 'refunded')),
  provider TEXT NOT NULL DEFAULT 'manual'
    CHECK (provider IN ('billplz', 'toyyibpay', 'curlec', 'manual')),
  provider_ref TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_payments_account_created
  ON billing_payments(account_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_payments_provider_ref
  ON billing_payments(provider, provider_ref)
  WHERE provider_ref IS NOT NULL;

-- Enable RLS
ALTER TABLE account_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_payments ENABLE ROW LEVEL SECURITY;

-- Members can read their own account's subscription and payment history.
DROP POLICY IF EXISTS account_subscriptions_select ON account_subscriptions;
CREATE POLICY account_subscriptions_select ON account_subscriptions
  FOR SELECT
  USING (is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS billing_payments_select ON billing_payments;
CREATE POLICY billing_payments_select ON billing_payments
  FOR SELECT
  USING (is_account_member(account_id, 'admin'));

-- Auto-provision a 14-day trial subscription for new accounts.
CREATE OR REPLACE FUNCTION provision_account_subscription()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO account_subscriptions (account_id, plan_code, status, current_period_end, provider)
  VALUES (NEW.id, 'trial', 'trialing', NOW() + INTERVAL '14 days', 'manual')
  ON CONFLICT (account_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_accounts_provision_subscription ON accounts;
CREATE TRIGGER trg_accounts_provision_subscription
  AFTER INSERT ON accounts
  FOR EACH ROW
  EXECUTE FUNCTION provision_account_subscription();

-- Backfill existing accounts that don't yet have a subscription row.
INSERT INTO account_subscriptions (account_id, plan_code, status, current_period_end, provider)
SELECT id, 'trial', 'trialing', NOW() + INTERVAL '14 days', 'manual'
FROM accounts
ON CONFLICT (account_id) DO NOTHING;
