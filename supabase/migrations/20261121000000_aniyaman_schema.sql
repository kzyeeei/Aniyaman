-- =====================================================================
-- AniYaman Lending App : Supabase / PostgreSQL schema (Modules 1-7)
-- Run once on a FRESH Supabase project (SQL editor or `supabase db push`).
--
-- Design rules
--  * All money is numeric(14,2). Interest/schedule/balance math lives in
--    the database (single source of truth), never in the browser.
--  * Borrowers can only read/write their own rows (RLS). Anything that
--    moves money or changes loan state goes through SECURITY DEFINER
--    functions (decide_application, verify_payment, ...), not raw writes.
--  * Business dates use Asia/Manila (ph_today()).
-- =====================================================================

create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------
-- 1. ENUMS
-- ---------------------------------------------------------------------
create type public.user_role         as enum ('borrower','credit_officer','collection_staff','admin');
create type public.loan_type         as enum ('crop_production','farm_equipment','livestock_poultry','agri_business_capital');
create type public.document_type     as enum ('valid_id','proof_of_address','land_document','proof_of_income','farm_plan','supplier_quotation','business_permit','barangay_certification','other');
create type public.livelihood_type   as enum ('farmer','livestock_raiser','agri_business_owner','employed','other');
create type public.application_status as enum ('draft','submitted','under_review','approved','rejected','cancelled');
create type public.loan_status       as enum ('active','overdue','fully_paid','closed');
create type public.schedule_status   as enum ('pending','partial','paid','overdue');
create type public.payment_status    as enum ('pending','verified','rejected');
create type public.payment_channel   as enum ('online_banking','e_wallet','payment_center');
create type public.contact_channel   as enum ('phone_call','sms','email','in_person','messenger');
create type public.contact_outcome   as enum ('reached','no_answer','promised_to_pay','refused','wrong_number','paid');
create type public.notification_type as enum ('payment_reminder','overdue_alert','application_update','payment_update','general');

-- ---------------------------------------------------------------------
-- 2. SEQUENCES (human-readable reference numbers)
-- ---------------------------------------------------------------------
create sequence public.application_no_seq;
create sequence public.loan_no_seq;
create sequence public.payment_no_seq;

-- ---------------------------------------------------------------------
-- 3. PROFILES  (Module 1 + Module 7 borrower records)
-- ---------------------------------------------------------------------
create table public.profiles (
  id               uuid primary key references auth.users(id) on delete cascade,
  role             public.user_role not null default 'borrower',
  first_name       text not null default '',
  middle_name      text,
  last_name        text not null default '',
  email            text not null,
  mobile_number    text check (mobile_number is null or mobile_number ~ '^(\+63|0)9[0-9]{9}$'),
  birth_date       date,
  address_line     text,
  barangay         text,
  city_municipality text,
  province         text,
  postal_code      text,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index profiles_role_idx   on public.profiles (role);
create index profiles_email_idx  on public.profiles (lower(email));
create index profiles_mobile_idx on public.profiles (mobile_number);
create index profiles_name_trgm  on public.profiles
  using gin ((first_name || ' ' || last_name) extensions.gin_trgm_ops);

-- ---------------------------------------------------------------------
-- 4. HELPER FUNCTIONS
-- ---------------------------------------------------------------------
create or replace function public.ph_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Manila')::date $$;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;

-- SECURITY DEFINER so RLS policies on profiles can call it without recursion.
create or replace function public.current_user_role() returns public.user_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and is_active
$$;

create or replace function public.has_role(variadic roles public.user_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.current_user_role() = any(roles), false)
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_role('credit_officer','collection_staff','admin')
$$;

create or replace function public.is_email_verified() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null)
$$;

-- Allow cron / service role (no JWT) or staff; block everyone else.
create or replace function public.assert_staff_or_system() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_staff() then
    raise exception 'Staff access required' using errcode = '42501';
  end if;
end $$;

-- Equal-installment (declining balance) amortization payment.
create or replace function public.calc_installment(p_principal numeric, p_annual_rate numeric, p_term int)
returns numeric language sql immutable as $$
  select case
    when p_term <= 0 then null
    when p_annual_rate = 0 then round(p_principal / p_term, 2)
    else round(
      p_principal * (p_annual_rate / 1200)
      / (1 - power(1 + p_annual_rate / 1200, -p_term)), 2)
  end
$$;

-- ---------------------------------------------------------------------
-- 5. SIGN-UP HOOK: auth.users -> profiles  (role is ALWAYS 'borrower')
--    Client passes first_name, middle_name, last_name, mobile_number in
--    supabase.auth.signUp({ options: { data: {...} } }).
--    Staff roles are granted only by an admin (or SQL editor).
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, first_name, middle_name, last_name, mobile_number)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'first_name', ''),
    nullif(new.raw_user_meta_data->>'middle_name', ''),
    coalesce(new.raw_user_meta_data->>'last_name', ''),
    nullif(new.raw_user_meta_data->>'mobile_number', '')
  );
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Non-admins can never change their own role / active flag.
-- (SQL editor / service role have no JWT => allowed, used to bootstrap the first admin.)
create or replace function public.guard_profile_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.id := old.id;
  if auth.uid() is not null and not public.has_role('admin') then
    new.role := old.role;
    new.is_active := old.is_active;
    new.email := old.email;
  end if;
  return new;
end $$;

create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile_update();
create trigger profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- 6. LOAN PRODUCTS  (agriculture loan types + required documents)
-- ---------------------------------------------------------------------
create table public.loan_products (
  id                   uuid primary key default gen_random_uuid(),
  loan_type            public.loan_type not null unique,
  name                 text not null,
  description          text,
  min_amount           numeric(14,2) not null check (min_amount > 0),
  max_amount           numeric(14,2) not null,
  annual_interest_rate numeric(5,2)  not null check (annual_interest_rate between 0 and 100),
  min_term_months      int not null check (min_term_months > 0),
  max_term_months      int not null,
  required_documents   public.document_type[] not null default '{}',
  is_active            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (max_amount >= min_amount),
  check (max_term_months >= min_term_months)
);
create trigger loan_products_updated before update on public.loan_products
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- 7. LOAN APPLICATIONS  (Module 2)
-- ---------------------------------------------------------------------
create table public.loan_applications (
  id                 uuid primary key default gen_random_uuid(),
  application_no     text not null unique default (
    'APP-' || to_char(now() at time zone 'Asia/Manila', 'YYYY') || '-' ||
    lpad(nextval('public.application_no_seq')::text, 6, '0')),
  borrower_id        uuid not null references public.profiles(id) on delete restrict,
  product_id         uuid not null references public.loan_products(id),
  requested_amount   numeric(14,2) not null check (requested_amount > 0),
  term_months        int not null check (term_months > 0),
  purpose            text not null,
  livelihood         public.livelihood_type not null,
  business_or_farm_name text,
  farm_business_address text,
  farm_size_hectares numeric(10,2) check (farm_size_hectares is null or farm_size_hectares >= 0),
  main_commodity     text,                       -- e.g. rice, hogs, vegetables
  years_in_operation numeric(4,1) check (years_in_operation is null or years_in_operation >= 0),
  employer_name      text,
  monthly_income     numeric(14,2) not null check (monthly_income >= 0),
  declared_monthly_obligations numeric(14,2) not null default 0 check (declared_monthly_obligations >= 0),
  status             public.application_status not null default 'draft',
  documents_complete boolean not null default false,
  submitted_at       timestamptz,
  reviewed_by        uuid references public.profiles(id),
  reviewed_at        timestamptz,
  rejection_reason   text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index loan_applications_borrower_idx on public.loan_applications (borrower_id);
create index loan_applications_status_idx   on public.loan_applications (status, submitted_at);

create table public.application_documents (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid not null references public.loan_applications(id) on delete cascade,
  document_type   public.document_type not null,
  storage_path    text not null unique,          -- {borrower_id}/{application_id}/{file}
  file_name       text not null,
  mime_type       text,
  file_size_bytes bigint,
  uploaded_by     uuid default auth.uid() references public.profiles(id),
  uploaded_at     timestamptz not null default now()
);
create index application_documents_app_idx on public.application_documents (application_id);

-- Automated document completeness check (Module 3).
-- security invoker: borrowers see their own docs, staff see all, via RLS.
create or replace function public.missing_documents(p_application_id uuid)
returns public.document_type[] language sql stable as $$
  select coalesce(
    array(
      select unnest(p.required_documents)
      except
      select d.document_type from public.application_documents d where d.application_id = a.id
    ), '{}')
  from public.loan_applications a
  join public.loan_products p on p.id = a.product_id
  where a.id = p_application_id
$$;

-- Keeps documents_complete fresh whenever documents change.
create or replace function public.touch_application_after_doc_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.loan_applications set updated_at = now()
  where id = coalesce(new.application_id, old.application_id);
  return null;
end $$;

create trigger application_documents_sync
  after insert or delete on public.application_documents
  for each row execute function public.touch_application_after_doc_change();

-- Validation + completeness + borrower field protection.
create or replace function public.guard_loan_application() returns trigger
language plpgsql set search_path = public as $$
declare
  prod public.loan_products%rowtype;
  missing public.document_type[];
begin
  select * into prod from public.loan_products where id = new.product_id;

  missing := public.missing_documents(new.id);
  new.documents_complete := coalesce(cardinality(missing), 0) = 0;

  if public.current_user_role() = 'borrower' then
    new.borrower_id       := old.borrower_id;
    new.reviewed_by       := old.reviewed_by;
    new.reviewed_at       := old.reviewed_at;
    new.rejection_reason  := old.rejection_reason;
    new.submitted_at      := old.submitted_at;
  end if;

  if new.status = 'submitted' and old.status = 'draft' then
    if not new.documents_complete then
      raise exception 'Missing required documents: %', array_to_string(missing, ', ');
    end if;
    if new.requested_amount < prod.min_amount or new.requested_amount > prod.max_amount then
      raise exception 'Requested amount must be between % and % for %', prod.min_amount, prod.max_amount, prod.name;
    end if;
    if new.term_months < prod.min_term_months or new.term_months > prod.max_term_months then
      raise exception 'Term must be between % and % months for %', prod.min_term_months, prod.max_term_months, prod.name;
    end if;
    new.submitted_at := now();
  end if;
  return new;
end $$;

create trigger loan_applications_guard before update on public.loan_applications
  for each row execute function public.guard_loan_application();
create trigger loan_applications_updated before update on public.loan_applications
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- 8. CREDIT EVALUATION  (Module 3)
-- ---------------------------------------------------------------------
create table public.credit_evaluations (
  id                        uuid primary key default gen_random_uuid(),
  application_id            uuid not null unique references public.loan_applications(id) on delete cascade,
  evaluator_id              uuid not null references public.profiles(id),
  verified_monthly_income   numeric(14,2) not null check (verified_monthly_income >= 0),
  monthly_expenses          numeric(14,2) not null check (monthly_expenses >= 0),
  existing_obligations      numeric(14,2) not null check (existing_obligations >= 0),
  disposable_income         numeric(14,2) generated always as
                              (verified_monthly_income - monthly_expenses - existing_obligations) stored,
  proposed_installment      numeric(14,2) not null,
  meets_repayment_capacity  boolean generated always as
                              (verified_monthly_income - monthly_expenses - existing_obligations >= proposed_installment) stored,
  debt_to_income_ratio      numeric(7,4),
  decision                  text not null check (decision in ('approved','rejected')),
  approved_amount           numeric(14,2),
  approved_term_months      int,
  approved_interest_rate    numeric(5,2),
  remarks                   text,
  decided_at                timestamptz not null default now(),
  created_at                timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 9. LOANS + REPAYMENT SCHEDULE  (Module 4)
-- ---------------------------------------------------------------------
create table public.loans (
  id                    uuid primary key default gen_random_uuid(),
  loan_no               text not null unique default (
    'LN-' || to_char(now() at time zone 'Asia/Manila', 'YYYY') || '-' ||
    lpad(nextval('public.loan_no_seq')::text, 6, '0')),
  application_id        uuid not null unique references public.loan_applications(id),
  borrower_id           uuid not null references public.profiles(id) on delete restrict,
  principal             numeric(14,2) not null check (principal > 0),
  annual_interest_rate  numeric(5,2)  not null check (annual_interest_rate >= 0),
  term_months           int not null check (term_months > 0),
  installment_amount    numeric(14,2) not null check (installment_amount > 0),
  total_interest        numeric(14,2) not null default 0 check (total_interest >= 0),
  total_payable         numeric(14,2) not null check (total_payable > 0),
  total_paid            numeric(14,2) not null default 0 check (total_paid >= 0),
  outstanding_principal numeric(14,2) not null check (outstanding_principal >= 0),
  outstanding_balance   numeric(14,2) not null check (outstanding_balance >= 0),  -- principal + interest still unpaid
  status                public.loan_status not null default 'active',
  disbursed_on          date not null default public.ph_today(),
  first_due_date        date not null,
  maturity_date         date not null,
  next_due_date         date,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index loans_borrower_idx on public.loans (borrower_id);
create index loans_status_idx   on public.loans (status, next_due_date);
create trigger loans_updated before update on public.loans
  for each row execute function public.set_updated_at();

create table public.repayment_schedule (
  id              uuid primary key default gen_random_uuid(),
  loan_id         uuid not null references public.loans(id) on delete cascade,
  installment_no  int not null check (installment_no > 0),
  due_date        date not null,
  principal_due   numeric(14,2) not null check (principal_due >= 0),
  interest_due    numeric(14,2) not null check (interest_due >= 0),
  principal_paid  numeric(14,2) not null default 0 check (principal_paid >= 0),
  interest_paid   numeric(14,2) not null default 0 check (interest_paid >= 0),
  total_due       numeric(14,2) generated always as (principal_due + interest_due) stored,
  amount_paid     numeric(14,2) generated always as (principal_paid + interest_paid) stored,
  balance_due     numeric(14,2) generated always as (principal_due + interest_due - principal_paid - interest_paid) stored,
  status          public.schedule_status not null default 'pending',
  paid_at         timestamptz,
  unique (loan_id, installment_no)
);
create index repayment_schedule_due_idx on public.repayment_schedule (status, due_date);

-- Builds the amortization table. Last installment absorbs rounding drift.
create or replace function public.build_repayment_schedule(p_loan_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.loans%rowtype;
  r numeric;
  bal numeric(14,2);
  i int;
  v_int numeric(14,2);
  v_prin numeric(14,2);
begin
  select * into l from public.loans where id = p_loan_id;
  r   := l.annual_interest_rate / 1200;
  bal := l.principal;
  for i in 1..l.term_months loop
    v_int := round(bal * r, 2);
    if i = l.term_months then
      v_prin := bal;
    else
      v_prin := round(l.installment_amount - v_int, 2);
    end if;
    insert into public.repayment_schedule (loan_id, installment_no, due_date, principal_due, interest_due)
    values (l.id, i, (l.first_due_date + make_interval(months => i - 1))::date, v_prin, v_int);
    bal := bal - v_prin;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 10. PAYMENTS  (Module 5)
-- ---------------------------------------------------------------------
create table public.payments (
  id               uuid primary key default gen_random_uuid(),
  payment_no       text not null unique default (
    'PAY-' || to_char(now() at time zone 'Asia/Manila', 'YYYY') || '-' ||
    lpad(nextval('public.payment_no_seq')::text, 6, '0')),
  loan_id          uuid not null references public.loans(id),
  borrower_id      uuid not null references public.profiles(id),
  amount           numeric(14,2) not null check (amount > 0),
  channel          public.payment_channel not null,
  provider         text,                                 -- e.g. GCash, Maya, BDO, Bayad Center
  reference_number text not null check (length(trim(reference_number)) >= 4),
  proof_path       text,                                 -- payment-proofs bucket
  paid_on          date not null default public.ph_today(),
  status           public.payment_status not null default 'pending',
  submitted_by     uuid references public.profiles(id) default auth.uid(),
  verified_by      uuid references public.profiles(id),
  verified_at      timestamptz,
  rejection_reason text,
  created_at       timestamptz not null default now()
);
create index payments_loan_idx     on public.payments (loan_id, created_at desc);
create index payments_borrower_idx on public.payments (borrower_id);
create index payments_status_idx   on public.payments (status, created_at);
-- Same reference can't be logged twice (rejected ones may be resubmitted).
create unique index payments_reference_uq
  on public.payments (channel, lower(trim(reference_number))) where status <> 'rejected';

create table public.payment_allocations (
  id                uuid primary key default gen_random_uuid(),
  payment_id        uuid not null references public.payments(id) on delete cascade,
  schedule_id       uuid not null references public.repayment_schedule(id),
  principal_applied numeric(14,2) not null default 0,
  interest_applied  numeric(14,2) not null default 0,
  amount_applied    numeric(14,2) generated always as (principal_applied + interest_applied) stored
);
create index payment_allocations_payment_idx on public.payment_allocations (payment_id);

create or replace function public.validate_payment_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_loan public.loans%rowtype;
begin
  select * into v_loan from public.loans where id = new.loan_id;
  if not found then raise exception 'Loan not found'; end if;
  if v_loan.status not in ('active','overdue') then
    raise exception 'Loan % is not open for payments', v_loan.loan_no;
  end if;
  if new.amount > v_loan.outstanding_balance then
    raise exception 'Amount exceeds remaining balance of %', v_loan.outstanding_balance;
  end if;
  new.borrower_id      := v_loan.borrower_id;
  new.status           := 'pending';
  new.verified_by      := null;
  new.verified_at      := null;
  new.rejection_reason := null;
  new.submitted_by     := coalesce(new.submitted_by, auth.uid());
  return new;
end $$;

create trigger payments_validate before insert on public.payments
  for each row execute function public.validate_payment_insert();

-- ---------------------------------------------------------------------
-- 11. COLLECTIONS, NOTIFICATIONS, AUDIT  (Modules 6 and 7)
-- ---------------------------------------------------------------------
create table public.collection_logs (
  id                uuid primary key default gen_random_uuid(),
  loan_id           uuid not null references public.loans(id) on delete cascade,
  schedule_id       uuid references public.repayment_schedule(id) on delete set null,
  staff_id          uuid not null default auth.uid() references public.profiles(id),
  channel           public.contact_channel not null,
  outcome           public.contact_outcome not null,
  promise_to_pay_date date,
  notes             text not null,
  contacted_at      timestamptz not null default now(),
  next_followup_date date
);
create index collection_logs_loan_idx on public.collection_logs (loan_id, contacted_at desc);

create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  type        public.notification_type not null default 'general',
  title       text not null,
  message     text not null,
  loan_id     uuid references public.loans(id) on delete cascade,
  schedule_id uuid references public.repayment_schedule(id) on delete cascade,
  dedupe_key  text unique,
  is_read     boolean not null default false,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, is_read, created_at desc);

create table public.audit_logs (
  id         bigint generated always as identity primary key,
  actor_id   uuid,
  action     text not null,
  table_name text not null,
  record_id  uuid,
  old_data   jsonb,
  new_data   jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_record_idx on public.audit_logs (table_name, record_id, created_at desc);

create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), tg_op, tg_table_name,
    coalesce(to_jsonb(new)->>'id', to_jsonb(old)->>'id')::uuid,
    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return null;
end $$;

create trigger audit_loan_applications after insert or update or delete on public.loan_applications
  for each row execute function public.audit_row_change();
create trigger audit_credit_evaluations after insert or update or delete on public.credit_evaluations
  for each row execute function public.audit_row_change();
create trigger audit_loans after insert or update or delete on public.loans
  for each row execute function public.audit_row_change();
create trigger audit_payments after insert or update or delete on public.payments
  for each row execute function public.audit_row_change();
create trigger audit_profiles after update or delete on public.profiles
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 12. BUSINESS FUNCTIONS (RPC)
-- ---------------------------------------------------------------------

-- Credit decision. Approval creates the loan and its repayment schedule.
-- Returns the new loan id (approved) or null (rejected).
create or replace function public.decide_application(
  p_application_id          uuid,
  p_decision                text,              -- 'approved' | 'rejected'
  p_verified_monthly_income numeric,
  p_monthly_expenses        numeric,
  p_existing_obligations    numeric,
  p_approved_amount         numeric default null,
  p_approved_term_months    int     default null,
  p_approved_interest_rate  numeric default null,
  p_remarks                 text    default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  app    public.loan_applications%rowtype;
  prod   public.loan_products%rowtype;
  v_amount numeric(14,2);
  v_term   int;
  v_rate   numeric(5,2);
  v_inst   numeric(14,2);
  v_dti    numeric;
  v_loan_id uuid;
  v_first  date;
begin
  if not public.has_role('credit_officer','admin') then
    raise exception 'Only credit officers or admins can decide applications' using errcode = '42501';
  end if;
  if p_decision not in ('approved','rejected') then
    raise exception 'Decision must be approved or rejected';
  end if;

  select * into app from public.loan_applications where id = p_application_id for update;
  if not found then raise exception 'Application not found'; end if;
  if app.status not in ('submitted','under_review') then
    raise exception 'Application is %, so it cannot be decided', app.status;
  end if;
  select * into prod from public.loan_products where id = app.product_id;

  v_amount := round(coalesce(p_approved_amount, app.requested_amount), 2);
  v_term   := coalesce(p_approved_term_months, app.term_months);
  v_rate   := coalesce(p_approved_interest_rate, prod.annual_interest_rate);

  if p_decision = 'approved' then
    if not app.documents_complete then raise exception 'Required documents are incomplete'; end if;
    if v_amount < prod.min_amount or v_amount > prod.max_amount then
      raise exception 'Approved amount must be between % and %', prod.min_amount, prod.max_amount;
    end if;
    if v_term < prod.min_term_months or v_term > prod.max_term_months then
      raise exception 'Approved term must be between % and % months', prod.min_term_months, prod.max_term_months;
    end if;
  elsif coalesce(trim(p_remarks), '') = '' then
    raise exception 'A reason is required when rejecting an application';
  end if;

  v_inst := public.calc_installment(v_amount, v_rate, v_term);
  v_dti  := case when p_verified_monthly_income > 0
                 then round((p_existing_obligations + v_inst) / p_verified_monthly_income, 4) end;

  insert into public.credit_evaluations (
    application_id, evaluator_id, verified_monthly_income, monthly_expenses, existing_obligations,
    proposed_installment, debt_to_income_ratio, decision,
    approved_amount, approved_term_months, approved_interest_rate, remarks)
  values (
    app.id, auth.uid(), p_verified_monthly_income, p_monthly_expenses, p_existing_obligations,
    v_inst, v_dti, p_decision,
    case when p_decision = 'approved' then v_amount end,
    case when p_decision = 'approved' then v_term end,
    case when p_decision = 'approved' then v_rate end,
    p_remarks)
  on conflict (application_id) do update set
    evaluator_id = excluded.evaluator_id,
    verified_monthly_income = excluded.verified_monthly_income,
    monthly_expenses = excluded.monthly_expenses,
    existing_obligations = excluded.existing_obligations,
    proposed_installment = excluded.proposed_installment,
    debt_to_income_ratio = excluded.debt_to_income_ratio,
    decision = excluded.decision,
    approved_amount = excluded.approved_amount,
    approved_term_months = excluded.approved_term_months,
    approved_interest_rate = excluded.approved_interest_rate,
    remarks = excluded.remarks,
    decided_at = now();

  update public.loan_applications
     set status = p_decision::public.application_status,
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         rejection_reason = case when p_decision = 'rejected' then p_remarks end
   where id = app.id;

  if p_decision = 'approved' then
    v_first := (public.ph_today() + interval '1 month')::date;
    insert into public.loans (
      application_id, borrower_id, principal, annual_interest_rate, term_months, installment_amount,
      total_payable, outstanding_principal, outstanding_balance, first_due_date, maturity_date)
    values (
      app.id, app.borrower_id, v_amount, v_rate, v_term, v_inst,
      v_amount, v_amount, v_amount, v_first, v_first)
    returning id into v_loan_id;

    perform public.build_repayment_schedule(v_loan_id);

    update public.loans set
      total_interest      = s.ti,
      total_payable       = loans.principal + s.ti,
      outstanding_balance = loans.principal + s.ti,
      maturity_date       = s.md,
      next_due_date       = s.nd
    from (select sum(interest_due) ti, max(due_date) md, min(due_date) nd
            from public.repayment_schedule where loan_id = v_loan_id) s
    where loans.id = v_loan_id;

    insert into public.notifications (user_id, type, title, message, loan_id)
    values (app.borrower_id, 'application_update', 'Loan approved',
            format('Your application %s was approved for PHP %s. Your first payment is due on %s.',
                   app.application_no, to_char(v_amount, 'FM999,999,990.00'), to_char(v_first, 'Mon DD, YYYY')),
            v_loan_id);
    return v_loan_id;
  end if;

  insert into public.notifications (user_id, type, title, message)
  values (app.borrower_id, 'application_update', 'Application not approved',
          format('Your application %s was not approved. Reason: %s', app.application_no, p_remarks));
  return null;
end $$;

-- Re-derives next_due_date and loan status from the schedule.
create or replace function public.refresh_loan_status(p_loan_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.repayment_schedule set status = 'overdue'
   where loan_id = p_loan_id and status in ('pending','partial') and due_date < public.ph_today();

  update public.loans l set
    next_due_date = (select min(s.due_date) from public.repayment_schedule s
                      where s.loan_id = l.id and s.status <> 'paid'),
    status = case
      when l.outstanding_balance <= 0 then 'fully_paid'::public.loan_status
      when exists (select 1 from public.repayment_schedule s where s.loan_id = l.id and s.status = 'overdue')
        then 'overdue'::public.loan_status
      else 'active'::public.loan_status end
  where l.id = p_loan_id and l.status in ('active','overdue','fully_paid');
end $$;

-- Staff verifies (or rejects) a payment. On approval the amount is applied
-- oldest-installment-first, interest before principal, and the loan balance,
-- schedule and status are updated atomically.
create or replace function public.verify_payment(
  p_payment_id uuid, p_approve boolean, p_reason text default null
) returns public.payments
language plpgsql security definer set search_path = public as $$
declare
  v_pay  public.payments%rowtype;
  v_loan public.loans%rowtype;
  sch    record;
  rem    numeric(14,2);
  v_int  numeric(14,2);
  v_prin numeric(14,2);
  v_total_prin numeric(14,2) := 0;
  v_done boolean;
begin
  if not public.has_role('collection_staff','credit_officer','admin') then
    raise exception 'Staff access required' using errcode = '42501';
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if v_pay.status <> 'pending' then raise exception 'Payment is already %', v_pay.status; end if;

  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reject a payment'; end if;
    update public.payments
       set status = 'rejected', verified_by = auth.uid(), verified_at = now(), rejection_reason = p_reason
     where id = v_pay.id returning * into v_pay;
    insert into public.notifications (user_id, type, title, message, loan_id)
    values (v_pay.borrower_id, 'payment_update', 'Payment not verified',
            format('Payment %s (ref %s) was not verified. Reason: %s', v_pay.payment_no, v_pay.reference_number, p_reason),
            v_pay.loan_id);
    return v_pay;
  end if;

  select * into v_loan from public.loans where id = v_pay.loan_id for update;
  if v_pay.amount > v_loan.outstanding_balance then
    raise exception 'Amount exceeds remaining balance of %', v_loan.outstanding_balance;
  end if;

  rem := v_pay.amount;
  for sch in
    select * from public.repayment_schedule
     where loan_id = v_loan.id and status <> 'paid'
     order by installment_no for update
  loop
    exit when rem <= 0;
    v_int  := least(rem, sch.interest_due - sch.interest_paid);
    rem    := rem - v_int;
    v_prin := least(rem, sch.principal_due - sch.principal_paid);
    rem    := rem - v_prin;

    if v_int + v_prin > 0 then
      v_done := (sch.interest_paid + v_int >= sch.interest_due)
            and (sch.principal_paid + v_prin >= sch.principal_due);
      update public.repayment_schedule set
        interest_paid  = interest_paid  + v_int,
        principal_paid = principal_paid + v_prin,
        status  = case when v_done then 'paid'::public.schedule_status else 'partial'::public.schedule_status end,
        paid_at = case when v_done then now() else paid_at end
      where id = sch.id;

      insert into public.payment_allocations (payment_id, schedule_id, principal_applied, interest_applied)
      values (v_pay.id, sch.id, v_prin, v_int);
      v_total_prin := v_total_prin + v_prin;
    end if;
  end loop;

  update public.loans set
    total_paid            = total_paid + v_pay.amount,
    outstanding_principal = outstanding_principal - v_total_prin,
    outstanding_balance   = outstanding_balance - v_pay.amount
  where id = v_loan.id;

  update public.payments
     set status = 'verified', verified_by = auth.uid(), verified_at = now()
   where id = v_pay.id returning * into v_pay;

  perform public.refresh_loan_status(v_loan.id);

  insert into public.notifications (user_id, type, title, message, loan_id)
  values (v_pay.borrower_id, 'payment_update', 'Payment received',
          format('Payment %s of PHP %s was verified and applied to your loan.',
                 v_pay.payment_no, to_char(v_pay.amount, 'FM999,999,990.00')),
          v_pay.loan_id);
  return v_pay;
end $$;

-- Daily jobs (Module 6) ----------------------------------------------------
create or replace function public.refresh_overdue() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_staff_or_system();
  update public.repayment_schedule set status = 'overdue'
   where status in ('pending','partial') and due_date < public.ph_today();
  perform public.refresh_loan_status(id) from public.loans where status in ('active','overdue');
end $$;

create or replace function public.generate_payment_reminders(p_days_before int default 3) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  perform public.assert_staff_or_system();
  insert into public.notifications (user_id, type, title, message, loan_id, schedule_id, dedupe_key)
  select l.borrower_id, 'payment_reminder', 'Payment due soon',
         format('Installment %s of PHP %s for loan %s is due on %s.',
                s.installment_no, to_char(s.balance_due, 'FM999,999,990.00'), l.loan_no, to_char(s.due_date, 'Mon DD, YYYY')),
         l.id, s.id, 'reminder:' || s.id
    from public.repayment_schedule s
    join public.loans l on l.id = s.loan_id
   where s.status in ('pending','partial')
     and s.due_date between public.ph_today() and public.ph_today() + p_days_before
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.generate_overdue_alerts() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  perform public.assert_staff_or_system();
  insert into public.notifications (user_id, type, title, message, loan_id, schedule_id, dedupe_key)
  select l.borrower_id, 'overdue_alert', 'Payment overdue',
         format('Installment %s of PHP %s for loan %s was due on %s and is now %s day(s) overdue.',
                s.installment_no, to_char(s.balance_due, 'FM999,999,990.00'), l.loan_no,
                to_char(s.due_date, 'Mon DD, YYYY'), public.ph_today() - s.due_date),
         l.id, s.id, 'overdue:' || s.id || ':' || public.ph_today()
    from public.repayment_schedule s
    join public.loans l on l.id = s.loan_id
   where s.status = 'overdue'
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.run_daily_jobs(p_days_before int default 3) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_staff_or_system();
  perform public.refresh_overdue();
  perform public.generate_payment_reminders(p_days_before);
  perform public.generate_overdue_alerts();
end $$;

-- Schedule it (Database > Extensions > enable pg_cron). 16:05 UTC = 00:05 Manila.
-- select cron.schedule('aniyaman-daily', '5 16 * * *', $$select public.run_daily_jobs(3)$$);

-- ---------------------------------------------------------------------
-- 13. VIEWS (security_invoker => RLS of the caller applies)
-- ---------------------------------------------------------------------
create view public.v_collection_queue with (security_invoker = true) as
select
  s.id                         as schedule_id,
  l.id                         as loan_id,
  l.loan_no,
  l.borrower_id,
  trim(p.first_name || ' ' || p.last_name) as borrower_name,
  p.mobile_number,
  p.email,
  s.installment_no,
  s.due_date,
  s.balance_due,
  s.status,
  greatest(public.ph_today() - s.due_date, 0) as days_overdue,
  l.outstanding_balance,
  lc.last_contacted_at,
  lc.next_followup_date
from public.repayment_schedule s
join public.loans l    on l.id = s.loan_id
join public.profiles p on p.id = l.borrower_id
left join lateral (
  select max(c.contacted_at) as last_contacted_at, max(c.next_followup_date) as next_followup_date
  from public.collection_logs c where c.loan_id = l.id
) lc on true
where s.status in ('pending','partial','overdue')
  and s.due_date <= public.ph_today() + 7;

create view public.v_borrower_directory with (security_invoker = true) as
select
  p.id, p.first_name, p.middle_name, p.last_name, p.email, p.mobile_number,
  p.city_municipality, p.province, p.is_active, p.created_at,
  coalesce(a.active_loans, 0)       as active_loans,
  coalesce(a.overdue_loans, 0)      as overdue_loans,
  coalesce(a.total_outstanding, 0)  as total_outstanding
from public.profiles p
left join lateral (
  select count(*) filter (where status in ('active','overdue'))  as active_loans,
         count(*) filter (where status = 'overdue')              as overdue_loans,
         sum(outstanding_balance) filter (where status in ('active','overdue')) as total_outstanding
  from public.loans where borrower_id = p.id
) a on true
where p.role = 'borrower';

create view public.v_application_overview with (security_invoker = true) as
select
  a.*,
  lp.name as product_name,
  lp.loan_type,
  trim(p.first_name || ' ' || p.last_name) as borrower_name,
  public.missing_documents(a.id) as missing_documents
from public.loan_applications a
join public.loan_products lp on lp.id = a.product_id
join public.profiles p       on p.id = a.borrower_id;

-- ---------------------------------------------------------------------
-- 14. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------
alter table public.profiles              enable row level security;
alter table public.loan_products         enable row level security;
alter table public.loan_applications     enable row level security;
alter table public.application_documents enable row level security;
alter table public.credit_evaluations    enable row level security;
alter table public.loans                 enable row level security;
alter table public.repayment_schedule    enable row level security;
alter table public.payments              enable row level security;
alter table public.payment_allocations   enable row level security;
alter table public.collection_logs       enable row level security;
alter table public.notifications         enable row level security;
alter table public.audit_logs            enable row level security;

-- profiles (no insert policy: rows come from the sign-up trigger only)
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_staff()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy profiles_update_admin on public.profiles for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

-- loan_products
create policy products_select on public.loan_products for select to authenticated
  using (is_active or (select public.is_staff()));
create policy products_admin_all on public.loan_products for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

-- loan_applications
create policy applications_select on public.loan_applications for select to authenticated
  using (borrower_id = (select auth.uid()) or (select public.is_staff()));
create policy applications_insert_own on public.loan_applications for insert to authenticated
  with check (borrower_id = (select auth.uid()) and status = 'draft' and (select public.is_email_verified()));
create policy applications_update_own_draft on public.loan_applications for update to authenticated
  using (borrower_id = (select auth.uid()) and status = 'draft')
  with check (borrower_id = (select auth.uid()) and status in ('draft','submitted','cancelled'));
create policy applications_delete_own_draft on public.loan_applications for delete to authenticated
  using (borrower_id = (select auth.uid()) and status = 'draft');
create policy applications_update_staff on public.loan_applications for update to authenticated
  using ((select public.has_role('credit_officer','admin')))
  with check ((select public.has_role('credit_officer','admin')));

-- application_documents
create policy app_docs_select on public.application_documents for select to authenticated
  using ((select public.is_staff()) or exists (
    select 1 from public.loan_applications a
     where a.id = application_id and a.borrower_id = (select auth.uid())));
create policy app_docs_insert_own on public.application_documents for insert to authenticated
  with check (exists (
    select 1 from public.loan_applications a
     where a.id = application_id and a.borrower_id = (select auth.uid()) and a.status = 'draft'));
create policy app_docs_delete_own on public.application_documents for delete to authenticated
  using (exists (
    select 1 from public.loan_applications a
     where a.id = application_id and a.borrower_id = (select auth.uid()) and a.status = 'draft'));

-- credit_evaluations (written only by decide_application)
create policy evaluations_select on public.credit_evaluations for select to authenticated
  using ((select public.has_role('credit_officer','admin')));

-- loans / schedule / allocations (written only by SECURITY DEFINER functions)
create policy loans_select on public.loans for select to authenticated
  using (borrower_id = (select auth.uid()) or (select public.is_staff()));
create policy schedule_select on public.repayment_schedule for select to authenticated
  using ((select public.is_staff()) or exists (
    select 1 from public.loans l where l.id = loan_id and l.borrower_id = (select auth.uid())));
create policy allocations_select on public.payment_allocations for select to authenticated
  using ((select public.is_staff()) or exists (
    select 1 from public.payments p where p.id = payment_id and p.borrower_id = (select auth.uid())));

-- payments
create policy payments_select on public.payments for select to authenticated
  using (borrower_id = (select auth.uid()) or (select public.is_staff()));
create policy payments_insert_borrower on public.payments for insert to authenticated
  with check (borrower_id = (select auth.uid()) and status = 'pending' and exists (
    select 1 from public.loans l
     where l.id = loan_id and l.borrower_id = (select auth.uid()) and l.status in ('active','overdue')));
create policy payments_insert_staff on public.payments for insert to authenticated
  with check ((select public.has_role('collection_staff','admin')));

-- collection_logs
create policy collections_select on public.collection_logs for select to authenticated
  using ((select public.is_staff()));
create policy collections_insert on public.collection_logs for insert to authenticated
  with check (staff_id = (select auth.uid()) and (select public.has_role('collection_staff','admin')));

-- notifications (inserted by functions; users may only flip is_read/read_at)
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy notifications_update_own on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke update on public.notifications from authenticated;
grant  update (is_read, read_at) on public.notifications to authenticated;

-- audit_logs
create policy audit_select_admin on public.audit_logs for select to authenticated
  using ((select public.has_role('admin')));

-- Function execute rights: signed-in users only (RLS/role checks do the rest).
revoke execute on all functions in schema public from public, anon;
grant  execute on all functions in schema public to authenticated, service_role;
alter default privileges in schema public revoke execute on functions from public, anon;
grant usage on all sequences in schema public to authenticated;
grant select on public.v_collection_queue, public.v_borrower_directory, public.v_application_overview to authenticated;

-- ---------------------------------------------------------------------
-- 15. STORAGE (private buckets, path = {borrower_id}/{...}/{file})
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('application-documents', 'application-documents', false, 10485760,
    array['application/pdf','image/jpeg','image/png']),
  ('payment-proofs', 'payment-proofs', false, 5242880,
    array['application/pdf','image/jpeg','image/png'])
on conflict (id) do nothing;

create policy storage_insert_own on storage.objects for insert to authenticated
  with check (bucket_id in ('application-documents','payment-proofs')
              and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy storage_select_own_or_staff on storage.objects for select to authenticated
  using (bucket_id in ('application-documents','payment-proofs')
         and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_staff())));
create policy storage_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'application-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------
-- 16. SEED: loan products
--     Rates, limits and terms are PLACEHOLDERS: edit to your lending policy.
-- ---------------------------------------------------------------------
insert into public.loan_products
  (loan_type, name, description, min_amount, max_amount, annual_interest_rate, min_term_months, max_term_months, required_documents)
values
  ('crop_production', 'Crop Production Loan',
   'Seeds, fertilizer, labor and other inputs for the planting season.',
   5000, 200000, 12.00, 3, 12, '{valid_id,proof_of_address,land_document,farm_plan}'),
  ('farm_equipment', 'Farm Equipment Loan',
   'Tractors, pumps, tillers and post-harvest equipment.',
   20000, 1000000, 10.00, 6, 36, '{valid_id,proof_of_address,proof_of_income,supplier_quotation}'),
  ('livestock_poultry', 'Livestock & Poultry Loan',
   'Stock, feeds, housing and veterinary needs.',
   10000, 500000, 12.00, 6, 24, '{valid_id,proof_of_address,barangay_certification,farm_plan}'),
  ('agri_business_capital', 'Agri-Business Capital Loan',
   'Working capital for agri-trading, processing and retail.',
   25000, 1500000, 14.00, 6, 36, '{valid_id,proof_of_address,business_permit,proof_of_income}');

-- ---------------------------------------------------------------------
-- BOOTSTRAP THE FIRST ADMIN (run in SQL editor after you sign up once):
--   update public.profiles set role = 'admin' where email = 'you@example.com';
-- ---------------------------------------------------------------------
