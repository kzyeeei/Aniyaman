alter table public.loan_products
  add column if not exists code text,
  add column if not exists interest_type text not null default 'declining_balance',
  add column if not exists payment_frequency text not null default 'monthly',
  add column if not exists allowed_terms integer[],
  add column if not exists created_by uuid references public.profiles(id);

update public.loan_products
set code = upper(replace(trim(name), ' ', '_'))
where code is null or trim(code) = '';

update public.loan_products
set allowed_terms = (
  select array_agg(term order by term)
  from generate_series(min_term_months, max_term_months) term
)
where allowed_terms is null or cardinality(allowed_terms) = 0;

alter table public.loan_products
  alter column code set not null,
  alter column allowed_terms set not null;

do $$
begin
  if exists (
    select 1
    from pg_constraint
    where conrelid = 'public.loan_products'::regclass
      and conname = 'loan_products_loan_type_key'
  ) then
    alter table public.loan_products drop constraint loan_products_loan_type_key;
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.loan_products'::regclass
      and conname = 'loan_products_code_key'
  ) then
    alter table public.loan_products add constraint loan_products_code_key unique (code);
  end if;
end
$$;

alter table public.loan_products
  drop constraint if exists loan_products_allowed_terms_not_empty,
  drop constraint if exists loan_products_interest_type_valid,
  drop constraint if exists loan_products_payment_frequency_valid;

alter table public.loan_products
  add constraint loan_products_allowed_terms_not_empty
    check (cardinality(allowed_terms) > 0),
  add constraint loan_products_interest_type_valid
    check (interest_type in ('declining_balance', 'flat')),
  add constraint loan_products_payment_frequency_valid
    check (payment_frequency in ('weekly', 'biweekly', 'monthly', 'quarterly'));

alter table public.loan_products enable row level security;

drop policy if exists products_select on public.loan_products;
drop policy if exists products_admin_all on public.loan_products;
drop policy if exists loan_products_select_authenticated on public.loan_products;
drop policy if exists loan_products_insert_admin on public.loan_products;
drop policy if exists loan_products_update_admin on public.loan_products;

create policy loan_products_select_authenticated
on public.loan_products
for select
to authenticated
using (
  is_active
  or public.is_staff()
);

create policy loan_products_insert_admin
on public.loan_products
for insert
to authenticated
with check (public.has_role('admin'));

create policy loan_products_update_admin
on public.loan_products
for update
to authenticated
using (public.has_role('admin'))
with check (public.has_role('admin'));

revoke insert, update, delete on public.loan_products from authenticated;
grant select on public.loan_products to authenticated;
grant insert, update on public.loan_products to authenticated;
revoke delete on public.loan_products from authenticated;

insert into public.loan_products (
  loan_type,
  code,
  name,
  description,
  min_amount,
  max_amount,
  annual_interest_rate,
  min_term_months,
  max_term_months,
  allowed_terms,
  interest_type,
  payment_frequency,
  required_documents,
  is_active
)
select *
from (
  values
    ('crop_production'::public.loan_type, 'CROP_PRODUCTION', 'Crop Production Loan', 'Seeds, fertilizer, labor and other inputs for the planting season.', 5000::numeric, 200000::numeric, 12::numeric, 3, 12, array[3,6,9,12], 'declining_balance', 'monthly', array['valid_id','proof_of_address','land_document','farm_plan']::public.document_type[], true),
    ('farm_equipment'::public.loan_type, 'FARM_EQUIPMENT', 'Farm Equipment Loan', 'Tractors, pumps, tillers and post-harvest equipment.', 20000::numeric, 1000000::numeric, 10::numeric, 6, 36, array[6,12,18,24,30,36], 'declining_balance', 'monthly', array['valid_id','proof_of_address','proof_of_income','supplier_quotation']::public.document_type[], true),
    ('livestock_poultry'::public.loan_type, 'LIVESTOCK_POULTRY', 'Livestock & Poultry Loan', 'Stock, feeds, housing and veterinary needs.', 10000::numeric, 500000::numeric, 12::numeric, 6, 24, array[6,12,18,24], 'declining_balance', 'monthly', array['valid_id','proof_of_address','barangay_certification','farm_plan']::public.document_type[], true),
    ('agri_business_capital'::public.loan_type, 'AGRI_BUSINESS_CAPITAL', 'Agri-Business Capital Loan', 'Working capital for agri-trading, processing and retail.', 25000::numeric, 1500000::numeric, 14::numeric, 6, 36, array[6,12,18,24,30,36], 'declining_balance', 'monthly', array['valid_id','proof_of_address','business_permit','proof_of_income']::public.document_type[], true)
) as seed(
  loan_type,
  code,
  name,
  description,
  min_amount,
  max_amount,
  annual_interest_rate,
  min_term_months,
  max_term_months,
  allowed_terms,
  interest_type,
  payment_frequency,
  required_documents,
  is_active
)
where not exists (select 1 from public.loan_products)
on conflict (code) do nothing;

notify pgrst, 'reload schema';