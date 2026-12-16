-- Reconcile the live plan catalogue with the server-approved Stripe lookup keys.
-- The yearly lookup-key column was present in the original schema migration but
-- is absent in some deployed databases; add it idempotently before updating rows.

alter table public.plans
  add column if not exists stripe_price_id_yearly text;

update public.plans
set
  is_active = false,
  price_pence = 0,
  currency = 'GBP',
  billing_interval = 'month',
  updated_at = now()
where code = 'explorer';

update public.plans
set
  is_active = true,
  price_pence = 15000,
  currency = 'GBP',
  billing_interval = 'month',
  stripe_price_id = 'builder_monthly_150_gbp',
  stripe_price_id_yearly = 'builder_yearly_1530_gbp',
  updated_at = now()
where code = 'builder';

update public.plans
set
  is_active = true,
  price_pence = 150000,
  currency = 'GBP',
  billing_interval = 'month',
  stripe_price_id = 'business_monthly_1500_gbp',
  stripe_price_id_yearly = 'business_yearly_15300_gbp',
  updated_at = now()
where code = 'business';

update public.plans
set
  is_active = true,
  price_pence = 350000,
  currency = 'GBP',
  billing_interval = 'month',
  stripe_price_id = 'enterprise_monthly_3500_gbp',
  stripe_price_id_yearly = 'enterprise_yearly_35700_gbp',
  updated_at = now()
where code = 'enterprise';
