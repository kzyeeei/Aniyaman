-- STEP 2 of 2. Run AFTER 20261204000000_notification_enum_loan_product_update.sql has succeeded.
-- Idempotent: safe to run even if 20261203000000_* was already applied (it re-asserts every piece
-- of the notification pipeline and backfills anything that was missed).
--   1. columns / indexes / unique dedupe key        4. staff "new application" trigger (insert + update)
--   2. RLS + grants on public.notifications         5. borrower "new loan product" trigger (insert + re-activation)
--   3. Realtime publication                         6. backfill of missed notifications

-- 1. Columns, indexes, dedupe key --------------------------------------------------------------
alter table public.notifications
  add column if not exists application_id  uuid references public.loan_applications(id) on delete cascade,
  add column if not exists loan_product_id uuid references public.loan_products(id)     on delete cascade,
  add column if not exists payment_id      uuid references public.payments(id)          on delete cascade;

create index if not exists notifications_application_id_idx  on public.notifications (application_id)  where application_id  is not null;
create index if not exists notifications_loan_product_id_idx on public.notifications (loan_product_id) where loan_product_id is not null;
create index if not exists notifications_payment_id_idx      on public.notifications (payment_id)      where payment_id      is not null;

-- `on conflict (dedupe_key)` needs a plain unique index/constraint on the column.
do $$
begin
  if not exists (
    select 1
      from pg_index i
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
     where i.indrelid = 'public.notifications'::regclass
       and i.indisunique and i.indpred is null and i.indnatts = 1
       and a.attname = 'dedupe_key'
  ) then
    create unique index notifications_dedupe_key_uq on public.notifications (dedupe_key);
  end if;
end $$;

-- 2. RLS: each user reads and marks-read only their own rows; rows are created by SECURITY DEFINER triggers.
alter table public.notifications enable row level security;
drop policy if exists notifications_select     on public.notifications;
drop policy if exists notifications_update_own on public.notifications;
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy notifications_update_own on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select on public.notifications to authenticated;
revoke update on public.notifications from authenticated;
grant update (is_read, read_at) on public.notifications to authenticated;

-- 3. Realtime (RLS-filtered per subscriber; replica identity full so UPDATE/DELETE events carry the row)
alter table public.notifications replica identity full;
do $$
begin
  begin alter publication supabase_realtime add table public.notifications; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.loan_products;  exception when duplicate_object then null; end;
end $$;

-- 4. Staff: "New application to review" ---------------------------------------------------------
-- Fires when an application is inserted as 'submitted' OR moves to 'submitted' (the app saves a draft first,
-- then updates the status). A notification failure never blocks the borrower's submission (logged as WARNING).
create or replace function public.notify_staff_application_submitted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_borrower text;
  v_product  text;
begin
  if new.status <> 'submitted'
     or (tg_op = 'UPDATE' and new.status is not distinct from old.status) then
    return new;
  end if;

  begin
    select coalesce(nullif(trim(concat_ws(' ', b.first_name, b.middle_name, b.last_name)), ''), 'A borrower')
      into v_borrower from public.profiles b where b.id = new.borrower_id;
    select lp.name into v_product from public.loan_products lp where lp.id = new.product_id;

    insert into public.notifications (user_id, type, title, message, application_id, dedupe_key)
    select s.id,
           'application_update',
           'New application to review',
           format('%s submitted application %s for %s. It is waiting for credit review.',
                  coalesce(v_borrower, 'A borrower'), new.application_no, coalesce(v_product, 'a loan product')),
           new.id,
           format('application-submitted:%s:%s', new.id, s.id)
      from public.profiles s
     where s.is_active and s.role in ('credit_officer', 'admin')
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'notify_staff_application_submitted failed for application %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists loan_applications_notify_staff        on public.loan_applications;
drop trigger if exists loan_applications_notify_staff_insert on public.loan_applications;
create trigger loan_applications_notify_staff_insert
  after insert on public.loan_applications
  for each row execute function public.notify_staff_application_submitted();
create trigger loan_applications_notify_staff
  after update of status on public.loan_applications
  for each row execute function public.notify_staff_application_submitted();

-- 5. Borrowers: "New loan product available" ------------------------------------------------------
-- Fires when an ACTIVE product is created, or an inactive one is switched back to active.
create or replace function public.notify_borrowers_new_loan_product()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_suffix text := case when tg_op = 'UPDATE' then ':' || extract(epoch from now())::bigint::text else '' end;
begin
  if not new.is_active or (tg_op = 'UPDATE' and old.is_active) then
    return new;
  end if;

  begin
    insert into public.notifications (user_id, type, title, message, loan_product_id, dedupe_key)
    select p.id,
           'loan_product_update',
           'New loan product available',
           format('%s is now available. Open Loan products to review its terms and apply.', new.name),
           new.id,
           'loan-product-created:' || new.id::text || ':' || p.id::text || v_suffix
      from public.profiles p
     where p.is_active and p.role = 'borrower'
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'notify_borrowers_new_loan_product failed for product %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists loan_products_notify_borrowers          on public.loan_products;
drop trigger if exists loan_products_notify_borrowers_reopened on public.loan_products;
create trigger loan_products_notify_borrowers
  after insert on public.loan_products
  for each row execute function public.notify_borrowers_new_loan_product();
create trigger loan_products_notify_borrowers_reopened
  after update of is_active on public.loan_products
  for each row when (old.is_active is distinct from new.is_active)
  execute function public.notify_borrowers_new_loan_product();

revoke execute on function public.notify_staff_application_submitted() from public, anon, authenticated;
revoke execute on function public.notify_borrowers_new_loan_product()  from public, anon, authenticated;

-- 6. Backfill what was missed (idempotent) --------------------------------------------------------
-- 6a. Applications still waiting for review that never produced a staff notification (e.g. APP-2026-000006).
insert into public.notifications (user_id, type, title, message, application_id, dedupe_key, created_at)
select s.id,
       'application_update',
       'New application to review',
       format('%s submitted application %s for %s. It is waiting for credit review.',
              coalesce(nullif(trim(concat_ws(' ', b.first_name, b.middle_name, b.last_name)), ''), 'A borrower'),
              a.application_no, coalesce(lp.name, 'a loan product')),
       a.id,
       format('application-submitted:%s:%s', a.id, s.id),
       coalesce(a.submitted_at, a.created_at)
  from public.loan_applications a
  join public.profiles s on s.is_active and s.role in ('credit_officer', 'admin')
  left join public.profiles b on b.id = a.borrower_id
  left join public.loan_products lp on lp.id = a.product_id
 where a.status = 'submitted'
   and not exists (
     select 1 from public.notifications n
      where n.user_id = s.id and n.title = 'New application to review'
        and (n.application_id = a.id or position(a.application_no in n.message) > 0))
on conflict (dedupe_key) do nothing;

-- 6b. Active products created in the last 30 days that borrowers were never told about (e.g. "Equipments").
insert into public.notifications (user_id, type, title, message, loan_product_id, dedupe_key, created_at)
select p.id,
       'loan_product_update',
       'New loan product available',
       format('%s is now available. Open Loan products to review its terms and apply.', lp.name),
       lp.id,
       'loan-product-created:' || lp.id::text || ':' || p.id::text,
       lp.created_at
  from public.loan_products lp
  join public.profiles p on p.is_active and p.role = 'borrower'
 where lp.is_active
   and lp.created_at > now() - interval '30 days'
   and not exists (
     select 1 from public.notifications n where n.user_id = p.id and n.loan_product_id = lp.id)
on conflict (dedupe_key) do nothing;

notify pgrst, 'reload schema';
