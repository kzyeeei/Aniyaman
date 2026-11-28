alter type public.notification_type
  add value if not exists 'loan_product_update';

alter table public.notifications
  add column if not exists application_id uuid references public.loan_applications(id) on delete cascade,
  add column if not exists loan_product_id uuid references public.loan_products(id) on delete cascade,
  add column if not exists payment_id uuid references public.payments(id) on delete cascade;

create index if not exists notifications_application_id_idx
  on public.notifications (application_id)
  where application_id is not null;
create index if not exists notifications_loan_product_id_idx
  on public.notifications (loan_product_id)
  where loan_product_id is not null;
create index if not exists notifications_payment_id_idx
  on public.notifications (payment_id)
  where payment_id is not null;

update public.notifications n
   set application_id = a.id
  from public.loan_applications a
 where n.application_id is null
   and n.type = 'application_update'
   and position(a.application_no in n.message) > 0;

update public.notifications n
   set payment_id = p.id
  from public.payments p
 where n.payment_id is null
   and n.type = 'payment_update'
   and (n.loan_id is null or n.loan_id = p.loan_id)
   and position(p.payment_no in n.message) > 0;

create or replace function public.resolve_notification_target_ids()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_application_id uuid;
  v_payment_id uuid;
begin
  if new.application_id is null and new.type = 'application_update' then
    select a.id into v_application_id
      from public.loan_applications a
     where position(a.application_no in new.message) > 0
     order by a.created_at desc
     limit 1;
    new.application_id := v_application_id;
  end if;

  if new.payment_id is null and new.type = 'payment_update' then
    select p.id into v_payment_id
      from public.payments p
     where (new.loan_id is null or new.loan_id = p.loan_id)
       and position(p.payment_no in new.message) > 0
     order by p.created_at desc
     limit 1;
    new.payment_id := v_payment_id;
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_resolve_target_ids on public.notifications;
create trigger notifications_resolve_target_ids
before insert on public.notifications
for each row execute function public.resolve_notification_target_ids();

create or replace function public.notify_application_status_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  notification_title text;
  notification_message text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  case new.status
    when 'submitted' then
      notification_title := 'Application submitted';
      notification_message := format('Application %s was submitted and is waiting for review.', new.application_no);
    when 'under_review' then
      notification_title := 'Application under review';
      notification_message := format('Application %s is now being reviewed.', new.application_no);
    when 'cancelled' then
      notification_title := 'Application cancelled';
      notification_message := format('Application %s was cancelled.', new.application_no);
    else
      return new;
  end case;

  insert into public.notifications (user_id, type, title, message, application_id, dedupe_key)
  values (
    new.borrower_id,
    'application_update',
    notification_title,
    notification_message,
    new.id,
    format('application:%s:%s:%s', new.id, new.status, new.borrower_id)
  )
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;

drop trigger if exists loan_applications_notify_status on public.loan_applications;
drop trigger if exists loan_applications_notify_status_insert on public.loan_applications;
create trigger loan_applications_notify_status_insert
after insert on public.loan_applications
for each row execute function public.notify_application_status_change();
create trigger loan_applications_notify_status
after update of status on public.loan_applications
for each row execute function public.notify_application_status_change();

create or replace function public.notify_staff_application_submitted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status <> 'submitted'
    or (tg_op = 'UPDATE' and new.status is not distinct from old.status) then
    return new;
  end if;

  insert into public.notifications (user_id, type, title, message, application_id, dedupe_key)
  select p.id,
         'application_update',
         'New application to review',
         format('Application %s was submitted and is waiting for credit review.', new.application_no),
         new.id,
         format('application-submitted:%s:%s', new.id, p.id)
    from public.profiles p
   where p.is_active and p.role in ('credit_officer', 'admin')
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;

drop trigger if exists loan_applications_notify_staff on public.loan_applications;
drop trigger if exists loan_applications_notify_staff_insert on public.loan_applications;
create trigger loan_applications_notify_staff_insert
after insert on public.loan_applications
for each row execute function public.notify_staff_application_submitted();
create trigger loan_applications_notify_staff
after update of status on public.loan_applications
for each row execute function public.notify_staff_application_submitted();

create or replace function public.notify_payment_submitted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'pending' then
    insert into public.notifications (user_id, type, title, message, loan_id, payment_id)
    values (
      new.borrower_id,
      'payment_update',
      'Payment recorded',
      format('Payment %s was recorded and is awaiting verification.', new.payment_no),
      new.loan_id,
      new.id
    );
  end if;
  return new;
end;
$$;

create or replace function public.notify_staff_payment_submitted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan public.loans%rowtype;
  v_borrower public.profiles%rowtype;
  v_amount text;
begin
  if new.status <> 'pending' then
    return new;
  end if;

  select * into v_loan
    from public.loans
   where id = new.loan_id;

  select * into v_borrower
    from public.profiles
   where id = new.borrower_id;

  v_amount := 'PHP ' || to_char(coalesce(new.amount, 0), 'FM999,999,990.00');

  insert into public.notifications (
    user_id, type, title, message, loan_id, payment_id, dedupe_key
  )
  select staff.id,
         'payment_update',
         'Payment awaiting verification',
         format(
           '%s submitted %s for loan %s (payment %s, reference %s).',
           coalesce(nullif(trim(concat_ws(' ', v_borrower.first_name, v_borrower.middle_name, v_borrower.last_name)), ''), 'Borrower'),
           v_amount,
           coalesce(v_loan.loan_no, '—'),
           new.payment_no,
           coalesce(nullif(trim(new.reference_number), ''), '—')
         ),
         new.loan_id,
         new.id,
         'payment-submitted:' || new.id::text || ':' || staff.id::text
    from public.profiles staff
   where staff.is_active
     and staff.role in ('credit_officer', 'collection_staff', 'admin')
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;

create or replace function public.notify_borrowers_new_loan_product()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not new.is_active then
    return new;
  end if;

  insert into public.notifications (
    user_id, type, title, message, loan_product_id, dedupe_key
  )
  select p.id,
         'loan_product_update',
         'New loan product available',
         format('%s is now available. Open Loan products to review its terms and apply.', new.name),
         new.id,
         'loan-product-created:' || new.id::text || ':' || p.id::text
    from public.profiles p
   where p.is_active and p.role = 'borrower'
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;

drop trigger if exists loan_products_notify_borrowers on public.loan_products;
create trigger loan_products_notify_borrowers
after insert on public.loan_products
for each row execute function public.notify_borrowers_new_loan_product();

alter table public.notifications replica identity full;

do $$
begin
  begin
    alter publication supabase_realtime add table public.notifications;
  exception
    when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.loan_products;
  exception
    when duplicate_object then null;
  end;
end
$$;

revoke execute on function public.notify_application_status_change() from public, anon, authenticated;
revoke execute on function public.resolve_notification_target_ids() from public, anon, authenticated;
revoke execute on function public.notify_staff_application_submitted() from public, anon, authenticated;
revoke execute on function public.notify_payment_submitted() from public, anon, authenticated;
revoke execute on function public.notify_staff_payment_submitted() from public, anon, authenticated;
revoke execute on function public.notify_borrowers_new_loan_product() from public, anon, authenticated;

notify pgrst, 'reload schema';
