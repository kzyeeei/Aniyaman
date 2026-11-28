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
  if new.status is not distinct from old.status then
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

  insert into public.notifications (user_id, type, title, message)
  values (new.borrower_id, 'application_update', notification_title, notification_message);
  return new;
end;
$$;

create trigger loan_applications_notify_status
after update of status on public.loan_applications
for each row execute function public.notify_application_status_change();

create or replace function public.notify_payment_submitted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'pending' then
    insert into public.notifications (user_id, type, title, message, loan_id)
    select new.borrower_id,
           'payment_update',
           'Payment recorded',
           format('Payment %s was recorded and is awaiting verification.', new.payment_no),
           new.loan_id;
  end if;
  return new;
end;
$$;

create trigger payments_notify_submission
after insert on public.payments
for each row execute function public.notify_payment_submitted();

create or replace function public.notify_collection_contact()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (user_id, type, title, message, loan_id, schedule_id)
  select l.borrower_id,
         'general',
         'Collection contact recorded',
         format('AniYaman recorded a collection contact about loan %s.', l.loan_no),
         l.id,
         new.schedule_id
    from public.loans l
   where l.id = new.loan_id;
  return new;
end;
$$;

create trigger collection_logs_notify_borrower
after insert on public.collection_logs
for each row execute function public.notify_collection_contact();

revoke execute on function public.notify_application_status_change() from public, anon, authenticated;
revoke execute on function public.notify_payment_submitted() from public, anon, authenticated;
revoke execute on function public.notify_collection_contact() from public, anon, authenticated;
