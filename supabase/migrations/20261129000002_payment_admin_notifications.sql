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
    user_id,
    type,
    title,
    message,
    loan_id,
    dedupe_key
  )
  select
    staff.id,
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
    'payment-submitted:' || new.id::text || ':' || staff.id::text
  from public.profiles staff
  where staff.is_active
    and staff.role in ('credit_officer', 'collection_staff', 'admin')
  on conflict (dedupe_key) do nothing;

  return new;
end
$$;

drop trigger if exists payments_notify_staff on public.payments;
create trigger payments_notify_staff
after insert on public.payments
for each row execute function public.notify_staff_payment_submitted();

alter table public.notifications replica identity full;

do $$
begin
  begin
    alter publication supabase_realtime add table public.notifications;
  exception
    when duplicate_object then null;
  end;
end
$$;

revoke execute on function public.notify_staff_payment_submitted() from public, anon, authenticated;

notify pgrst, 'reload schema';
