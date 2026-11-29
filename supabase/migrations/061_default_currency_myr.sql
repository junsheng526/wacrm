-- ============================================================
-- 061_default_currency_myr
--
-- Default new accounts to Malaysian Ringgit (MYR) for the Malaysia
-- SaaS deployment. Existing accounts keep their configured currency.
-- ============================================================

ALTER TABLE accounts
  ALTER COLUMN default_currency SET DEFAULT 'MYR';
