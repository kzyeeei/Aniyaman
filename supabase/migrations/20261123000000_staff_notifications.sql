-- Staff-facing notifications (so the bell in /staff has real content).
-- Clients cannot insert into public.notifications (no INSERT policy), so these are SECURITY DEFINER triggers.
-- Safe to run once after 20261122000000_notification_triggers.sql.

create or replace function public.notify_staff_application_submitted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'submitted' and old.status is distinct from new.status then
    insert into public.notifications (user_id, type, title, message)
    select p.id,
           'application_update',
           'New application to review',
           format('Application %s was submitted and is waiting for credit review.', new.application_no)
      from public.profiles p
     where p.is_active and p.role in ('credit_officer', 'admin');
  end if;
  return new;
end;
$$;

drop trigger if exists loan_applications_notify_staff on public.loan_applications;
create trigger loan_applications_notify_staff
after update of status on public.loan_applications
for each row execute function public.notify_staff_application_submitted();

create or replace function public.notify_staff_payment_submitted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'pending' then
    insert into public.notifications (user_id, type, title, message, loan_id)
    select p.id,
           'payment_update',
           'Payment awaiting verification',
           format('Payment %s (ref %s) needs to be verified.', new.payment_no, new.reference_number),
           new.loan_id
      from public.profiles p
     where p.is_active and p.role in ('collection_staff', 'admin');
  end if;
  return new;
end;
$$;

drop trigger if exists payments_notify_staff on public.payments;
create trigger payments_notify_staff
after insert on public.payments
for each row execute function public.notify_staff_payment_submitted();

revoke execute on function public.notify_staff_application_submitted() from public, anon, authenticated;
revoke execute on function public.notify_staff_payment_submitted() from public, anon, authenticated;
