alter table public.collection_logs
  add column if not exists promise_to_pay_amount numeric(14,2),
  add column if not exists promise_status text;

update public.collection_logs
   set promise_status = case
     when promise_to_pay_date >= public.ph_today() then 'expected'
     else 'pending'
   end
 where outcome = 'promised_to_pay'
   and promise_to_pay_date is not null
   and promise_status is null;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conrelid = 'public.collection_logs'::regclass
       and conname = 'collection_logs_promise_amount_positive'
  ) then
    alter table public.collection_logs
      add constraint collection_logs_promise_amount_positive
      check (promise_to_pay_amount is null or promise_to_pay_amount > 0);
  end if;

  if not exists (
    select 1
      from pg_constraint
     where conrelid = 'public.collection_logs'::regclass
       and conname = 'collection_logs_promise_status_valid'
  ) then
    alter table public.collection_logs
      add constraint collection_logs_promise_status_valid
      check (promise_status is null or promise_status in ('expected', 'pending', 'kept', 'broken'));
  end if;

  if not exists (
    select 1
      from pg_constraint
     where conrelid = 'public.collection_logs'::regclass
       and conname = 'collection_logs_promise_fields_outcome'
  ) then
    alter table public.collection_logs
      add constraint collection_logs_promise_fields_outcome
      check (
        (promise_to_pay_amount is null and promise_status is null)
        or outcome = 'promised_to_pay'
      );
  end if;

  if not exists (
    select 1
      from pg_constraint
     where conrelid = 'public.collection_logs'::regclass
       and conname = 'collection_logs_promise_date_has_status'
  ) then
    alter table public.collection_logs
      add constraint collection_logs_promise_date_has_status
      check (
        promise_to_pay_date is null
        or outcome <> 'promised_to_pay'
        or promise_status is not null
      );
  end if;
end
$$;

create index if not exists collection_logs_promise_status_date_idx
  on public.collection_logs (promise_status, promise_to_pay_date)
  where promise_to_pay_date is not null;

create or replace function public.validate_collection_promise()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_loan_balance numeric(14,2);
  v_schedule_balance numeric(14,2);
begin
  if new.outcome <> 'promised_to_pay' then
    if new.promise_to_pay_amount is not null or new.promise_status is not null then
      raise exception 'Promise details require a promised-to-pay collection outcome';
    end if;
    return new;
  end if;

  if new.promise_to_pay_date is null or new.promise_to_pay_amount is null or new.promise_status is null then
    raise exception 'A promise amount, date, and status are required';
  end if;
  if new.promise_to_pay_date < public.ph_today() then
    raise exception 'A new promise date cannot be in the past';
  end if;

  select outstanding_balance
    into v_loan_balance
    from public.loans
   where id = new.loan_id
   for update;
  if not found then
    raise exception 'Loan not found';
  end if;
  if new.promise_to_pay_amount > v_loan_balance then
    raise exception 'Promised amount exceeds the outstanding loan balance';
  end if;

  if new.schedule_id is not null then
    select balance_due
      into v_schedule_balance
      from public.repayment_schedule
     where id = new.schedule_id
       and loan_id = new.loan_id
     for update;
    if not found then
      raise exception 'Installment does not belong to the selected loan';
    end if;
    if new.promise_to_pay_amount > v_schedule_balance then
      raise exception 'Promised amount exceeds the outstanding installment balance';
    end if;
  end if;

  return new;
end
$$;

revoke execute on function public.validate_collection_promise() from public, anon;
grant execute on function public.validate_collection_promise() to authenticated, service_role;

drop trigger if exists collection_logs_validate_promise on public.collection_logs;
create trigger collection_logs_validate_promise
  before insert or update of loan_id, schedule_id, outcome, promise_to_pay_date, promise_to_pay_amount
  on public.collection_logs
  for each row execute function public.validate_collection_promise();

drop policy if exists collections_update_promise_status on public.collection_logs;
create policy collections_update_promise_status
  on public.collection_logs
  for update
  to authenticated
  using ((select public.has_role('collection_staff', 'admin')))
  with check ((select public.has_role('collection_staff', 'admin')));

revoke update on public.collection_logs from authenticated;
grant update (promise_status) on public.collection_logs to authenticated;

notify pgrst, 'reload schema';
