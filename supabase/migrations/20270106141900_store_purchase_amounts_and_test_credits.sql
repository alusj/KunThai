-- App Store and Google Play purchase records: real amounts, test credits kept
-- apart (2026-12-27).
--
-- 1. visibility_credit_purchases.is_test marks purchases that charged no money:
--    Apple sandbox / Xcode transactions (TestFlight, sandbox testers, App
--    Review) and Google Play licence-tester purchases. Their credits still
--    work, so testers and store reviewers can use the app, but they are
--    flagged on the purchase and on its wallet transaction and left out of
--    the spend analytics (churn_spend_daily). Existing rows are backfilled
--    from the environment each one already recorded.
-- 2. apple_grant_visibility_credits() and google_play_grant_visibility_credits()
--    take p_amount_source ('store_price' = what the buyer paid, in their own
--    currency; 'list_price' = the USD list price, when the store gave no
--    amount) and set is_test from p_environment. Their other behaviour is
--    unchanged: one purchase row per transaction / purchase token, then the
--    shared grant_purchased_visibility_credits().
-- 3. churn_currency_exponent() also knows ISK and UYI (no decimals), the same
--    table as server/visibilityCreditPayments.js currencyExponent().
--
-- Credits granted never depend on the amount. Re-runnable.

begin;

alter table public.visibility_credit_purchases
  add column if not exists is_test boolean not null default false;

comment on column public.visibility_credit_purchases.is_test is
  'True for store test purchases (Apple sandbox/Xcode, Google Play licence testers): no money was charged.';

update public.visibility_credit_purchases
set is_test = true
where not is_test
  and (
    (provider = 'apple' and lower(btrim(coalesce(metadata->>'environment', ''))) in ('sandbox', 'xcode', 'localtesting'))
    or (provider = 'google_play' and lower(btrim(coalesce(metadata->>'environment', ''))) = 'test')
  );

-- Google Play purchases recorded so far all used the USD list price.
update public.visibility_credit_purchases
set metadata = metadata || jsonb_build_object('amountSource', 'list_price')
where provider = 'google_play' and not (metadata ? 'amountSource');

create index if not exists visibility_credit_purchases_real_paid_idx
  on public.visibility_credit_purchases (paid_at)
  where status = 'paid' and not is_test;

-- Wallet transactions of test purchases say so too.
update public.visibility_credit_transactions t
set metadata = coalesce(t.metadata, '{}'::jsonb) || jsonb_build_object('test', true)
from public.visibility_credit_purchases p
where t.reference_type = 'visibility_credit_purchase' and t.reference_id = p.id
  and p.is_test and not coalesce((t.metadata->>'test')::boolean, false);

update public.explore_space_credit_transactions t
set metadata = coalesce(t.metadata, '{}'::jsonb) || jsonb_build_object('test', true)
from public.visibility_credit_purchases p
where t.reference_type = 'visibility_credit_purchase' and t.reference_id = p.id
  and p.is_test and not coalesce((t.metadata->>'test')::boolean, false);

-- Store environments that charge no money.
create or replace function public.store_purchase_is_test(p_provider text, p_environment text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case lower(btrim(coalesce(p_provider, '')))
    when 'apple' then lower(btrim(coalesce(p_environment, ''))) in ('sandbox', 'xcode', 'localtesting')
    when 'google_play' then lower(btrim(coalesce(p_environment, ''))) = 'test'
    else false
  end
$$;

-- Flags the wallet transaction(s) of a test purchase once it is granted.
create or replace function public.mark_test_purchase_transactions(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.visibility_credit_transactions
  set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('test', true)
  where reference_type = 'visibility_credit_purchase' and reference_id = p_purchase_id
    and not coalesce((metadata->>'test')::boolean, false);
  update public.explore_space_credit_transactions
  set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('test', true)
  where reference_type = 'visibility_credit_purchase' and reference_id = p_purchase_id
    and not coalesce((metadata->>'test')::boolean, false);
end;
$$;

drop function if exists public.apple_grant_visibility_credits(uuid, text, text, text, integer, bigint, text, text, text);
drop function if exists public.google_play_grant_visibility_credits(uuid, text, text, text, integer, bigint, text, text, text);

-- A verified Apple transaction -> one purchase row, then the shared grant.
-- p_user_id is the Apple appAccountToken the server already matched to the
-- signed-in account; a transaction already recorded for another account is refused.
create or replace function public.apple_grant_visibility_credits(
  p_user_id uuid,
  p_transaction_id text,
  p_original_transaction_id text,
  p_product_id text,
  p_credits integer,
  p_amount_minor bigint,
  p_currency text,
  p_environment text,
  p_storefront text default '',
  p_amount_source text default ''
)
returns public.visibility_credit_wallets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reference text := btrim(coalesce(p_transaction_id, ''));
  v_purchase public.visibility_credit_purchases;
  v_wallet public.visibility_credit_wallets;
begin
  if p_user_id is null or v_reference = '' or coalesce(p_credits, 0) <= 0 or coalesce(p_amount_minor, 0) <= 0 then
    raise exception 'Invalid Apple purchase.';
  end if;

  insert into public.visibility_credit_purchases (user_id, credits, amount_minor, currency, provider, provider_reference, status, is_test, metadata)
  values (p_user_id, p_credits, p_amount_minor, upper(btrim(p_currency)), 'apple', v_reference, 'pending',
          public.store_purchase_is_test('apple', p_environment),
          jsonb_build_object('productId', p_product_id, 'originalTransactionId', p_original_transaction_id,
                             'environment', p_environment, 'storefront', coalesce(p_storefront, ''),
                             'amountSource', coalesce(nullif(btrim(p_amount_source), ''), 'store_price')))
  on conflict (provider, provider_reference) do nothing;

  select * into v_purchase
  from public.visibility_credit_purchases
  where provider = 'apple' and provider_reference = v_reference;

  if v_purchase.user_id is distinct from p_user_id then
    raise exception 'This App Store purchase belongs to another account.';
  end if;

  v_wallet := public.grant_purchased_visibility_credits(
    v_purchase.id, v_reference, v_reference, v_purchase.amount_minor, v_purchase.currency
  );
  if v_purchase.is_test then
    perform public.mark_test_purchase_transactions(v_purchase.id);
  end if;
  return v_wallet;
end;
$$;

-- A verified Google Play purchase -> one purchase row, then the shared grant.
-- p_user_id is the purchase's obfuscatedAccountId the server already matched
-- to the account; a purchase token already recorded for another account is refused.
-- License-tester purchases may have no order id; the token stands in for it.
create or replace function public.google_play_grant_visibility_credits(
  p_user_id uuid,
  p_purchase_token text,
  p_order_id text,
  p_product_id text,
  p_credits integer,
  p_amount_minor bigint,
  p_currency text,
  p_environment text,
  p_region_code text default '',
  p_amount_source text default ''
)
returns public.visibility_credit_wallets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reference text := btrim(coalesce(p_purchase_token, ''));
  v_order_id text := coalesce(nullif(btrim(coalesce(p_order_id, '')), ''), btrim(coalesce(p_purchase_token, '')));
  v_purchase public.visibility_credit_purchases;
  v_wallet public.visibility_credit_wallets;
begin
  if p_user_id is null or v_reference = '' or coalesce(p_credits, 0) <= 0 or coalesce(p_amount_minor, 0) <= 0 then
    raise exception 'Invalid Google Play purchase.';
  end if;

  insert into public.visibility_credit_purchases (user_id, credits, amount_minor, currency, provider, provider_reference, status, is_test, metadata)
  values (p_user_id, p_credits, p_amount_minor, upper(btrim(p_currency)), 'google_play', v_reference, 'pending',
          public.store_purchase_is_test('google_play', p_environment),
          jsonb_build_object('productId', p_product_id, 'orderId', v_order_id,
                             'environment', p_environment, 'regionCode', coalesce(p_region_code, ''),
                             'amountSource', coalesce(nullif(btrim(p_amount_source), ''), 'list_price')))
  on conflict (provider, provider_reference) do nothing;

  select * into v_purchase
  from public.visibility_credit_purchases
  where provider = 'google_play' and provider_reference = v_reference;

  if v_purchase.user_id is distinct from p_user_id then
    raise exception 'This Google Play purchase belongs to another account.';
  end if;

  v_wallet := public.grant_purchased_visibility_credits(
    v_purchase.id, v_reference, v_order_id, v_purchase.amount_minor, v_purchase.currency
  );
  if v_purchase.is_test then
    perform public.mark_test_purchase_transactions(v_purchase.id);
  end if;
  return v_wallet;
end;
$$;

revoke all on function public.apple_grant_visibility_credits(uuid, text, text, text, integer, bigint, text, text, text, text) from public;
revoke all on function public.google_play_grant_visibility_credits(uuid, text, text, text, integer, bigint, text, text, text, text) from public;
revoke all on function public.mark_test_purchase_transactions(uuid) from public;
revoke all on function public.store_purchase_is_test(text, text) from public;
do $$ begin
  revoke all on function public.apple_grant_visibility_credits(uuid, text, text, text, integer, bigint, text, text, text, text) from anon, authenticated;
  revoke all on function public.google_play_grant_visibility_credits(uuid, text, text, text, integer, bigint, text, text, text, text) from anon, authenticated;
  revoke all on function public.mark_test_purchase_transactions(uuid) from anon, authenticated;
  revoke all on function public.store_purchase_is_test(text, text) from anon, authenticated;
exception when undefined_object then null;
end $$;
grant execute on function public.apple_grant_visibility_credits(uuid, text, text, text, integer, bigint, text, text, text, text) to service_role;
grant execute on function public.google_play_grant_visibility_credits(uuid, text, text, text, integer, bigint, text, text, text, text) to service_role;
grant execute on function public.mark_test_purchase_transactions(uuid) to service_role;
grant execute on function public.store_purchase_is_test(text, text) to service_role;

-- Same rule as server/visibilityCreditPayments.js currencyExponent().
create or replace function public.churn_currency_exponent(p_currency text)
returns integer
language sql
immutable
set search_path = public
as $$
  select case
    when upper(coalesce(p_currency, '')) in ('BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','MGA','PYG','RWF','UGX','UYI','VND','VUV','XAF','XOF','XPF') then 0
    when upper(coalesce(p_currency, '')) in ('BHD','IQD','JOD','KWD','LYD','OMR','TND') then 3
    else 2
  end
$$;

-- Spend analytics count only purchases that charged money. The spend query of
-- churn_refresh_activity() (20261106131000) gets one extra condition; nothing
-- else in it changes. Skipped, with a warning, if its text is not as expected.
do $$
declare
  v_def text;
  v_old text := 'where vp.status = ''paid'' and vp.paid_at >= v_start and vp.paid_at < v_end';
  v_new text := 'where vp.status = ''paid'' and not vp.is_test and vp.paid_at >= v_start and vp.paid_at < v_end';
begin
  if to_regprocedure('public.churn_refresh_activity(date,date)') is null then
    return;
  end if;
  v_def := pg_get_functiondef('public.churn_refresh_activity(date,date)'::regprocedure);
  if position(v_new in v_def) > 0 then
    return;
  end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise warning 'churn_refresh_activity: spend query not found; test purchases still count as spend.';
    return;
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- Take test purchases out of the spend already summed: the 'credits' spend of
-- each user on each day that had a test purchase is summed again from that
-- day's real purchases only, exactly as churn_refresh_activity() sums it.
-- Nothing else in the analytics is recomputed.
do $$
begin
  if to_regclass('public.churn_spend_daily') is null then
    return;
  end if;
  create temporary table store_test_purchase_days on commit drop as
    select distinct user_id, (paid_at at time zone 'utc')::date as day
    from public.visibility_credit_purchases
    where is_test and status = 'paid' and paid_at is not null;

  delete from public.churn_spend_daily s
  using store_test_purchase_days d
  where s.user_id = d.user_id and s.day = d.day and s.product = 'credits';

  insert into public.churn_spend_daily (user_id, product, day, currency, amount, country_iso)
  select summed.user_id, 'credits', summed.day, summed.currency, summed.amount, upper(r.country_iso)
  from (
    select vp.user_id, d.day, upper(trim(vp.currency)) as currency,
           sum(vp.amount_minor::numeric / power(10, public.churn_currency_exponent(vp.currency))) as amount
    from public.visibility_credit_purchases vp
    join store_test_purchase_days d on d.user_id = vp.user_id and d.day = (vp.paid_at at time zone 'utc')::date
    where vp.status = 'paid' and not vp.is_test
      and vp.amount_minor > 0
      and upper(trim(coalesce(vp.currency, ''))) ~ '^[A-Z]{3}$'
      and exists (select 1 from auth.users u where u.id = vp.user_id)
    group by 1, 2, 3
  ) summed
  left join public.kunthai_account_regions r on r.user_id = summed.user_id;
end $$;

commit;
