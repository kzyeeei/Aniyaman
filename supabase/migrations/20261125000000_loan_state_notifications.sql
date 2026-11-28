create or replace function public.notify_loan_state_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  notification_type public.notification_type;
  notification_title text;
  notification_message text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  case new.status
    when 'active' then
      notification_type := 'general';
      notification_title := 'Loan is active';
      notification_message := format('Loan %s is active and ready for repayment.', new.loan_no);
    when 'overdue' then
      notification_type := 'overdue_alert';
      notification_title := 'Loan is overdue';
      notification_message := format('Loan %s has an overdue installment. Visit My loans to review your schedule.', new.loan_no);
    when 'fully_paid' then
      notification_type := 'payment_update';
      notification_title := 'Loan paid in full';
      notification_message := format('Congratulations! Loan %s has been fully repaid.', new.loan_no);
    else
      return new;
  end case;

  insert into public.notifications (user_id, type, title, message, loan_id)
  values (new.borrower_id, notification_type, notification_title, notification_message, new.id);
  return new;
end
$$;

drop trigger if exists loans_notify_state_change on public.loans;
create trigger loans_notify_state_change
after update of status on public.loans
for each row execute function public.notify_loan_state_change();

create or replace function public.notify_installment_state_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan public.loans%rowtype;
  v_title text;
  v_message text;
  v_type public.notification_type;
begin
  if new.status is not distinct from old.status or new.status not in ('overdue', 'paid') then
    return new;
  end if;

  select * into v_loan from public.loans where id = new.loan_id;
  if not found then
    return new;
  end if;

  if new.status = 'overdue' then
    v_type := 'overdue_alert';
    v_title := 'Installment overdue';
    v_message := format('Installment %s for loan %s was due on %s and remains unpaid.',
      new.installment_no, v_loan.loan_no, to_char(new.due_date, 'Mon DD, YYYY'));
  else
    v_type := 'payment_update';
    v_title := 'Installment paid';
    v_message := format('Installment %s for loan %s has been fully paid.',
      new.installment_no, v_loan.loan_no);
  end if;

  insert into public.notifications (user_id, type, title, message, loan_id, schedule_id, dedupe_key)
  values (
    v_loan.borrower_id, v_type, v_title, v_message, v_loan.id, new.id,
    format('schedule-state:%s:%s', new.id, new.status)
  )
  on conflict (dedupe_key) do nothing;
  return new;
end
$$;

drop trigger if exists repayment_schedule_notify_state_change on public.repayment_schedule;
create trigger repayment_schedule_notify_state_change
after update of status on public.repayment_schedule
for each row execute function public.notify_installment_state_change();

revoke execute on function public.notify_loan_state_change() from public, anon, authenticated;
revoke execute on function public.notify_installment_state_change() from public, anon, authenticated;
