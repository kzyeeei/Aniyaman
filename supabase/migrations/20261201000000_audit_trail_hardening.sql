-- Step 2 hardening: audit trail completeness + reviewer remarks.
--
-- Sensitive actions are now recorded SERVER-SIDE in public.activity_logs so they cannot be skipped
-- by a client, and every entry carries actor (stamped from auth.uid()), timestamp and target details:
--   * loan application status changes (under review / approved / rejected / cancelled)
--   * payment verification and rejection (with the reviewer remark)
--   * PIN created, PIN changed, PIN locked after failed attempts
-- Borrower submissions of applications and payments, sign-ins, profile edits and password changes
-- continue to be logged by the app. Safe to run more than once.

-- ---------------------------------------------------------------------
-- 1. Internal helpers (not callable from the API)
-- ---------------------------------------------------------------------
create or replace function public.record_activity(p_action text, p_category text, p_details text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- System jobs have no signed-in actor; the stamp trigger would reject them, so skip quietly.
  if auth.uid() is null then
    return;
  end if;
  begin
    insert into public.activity_logs (action, category, details)
    values (left(p_action, 120), p_category, left(coalesce(p_details, ''), 1000));
  exception when others then
    -- An audit hiccup must never block the business action it describes.
    raise warning 'AniYaman activity log skipped: %', sqlerrm;
  end;
end
$$;

create or replace function public.activity_person_name(p_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    nullif(trim(concat_ws(' ', first_name, middle_name, last_name)), ''),
    email,
    'unknown borrower'
  )
  from public.profiles
  where id = p_id
$$;

revoke execute on function public.record_activity(text, text, text) from public, anon, authenticated;
revoke execute on function public.activity_person_name(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Application status changes
-- ---------------------------------------------------------------------
create or replace function public.log_application_status_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_action text;
  v_details text;
begin
  if old.status is not distinct from new.status then
    return new;
  end if;
  -- The borrower's own draft -> submitted step is already logged by the app.
  if old.status = 'draft' and new.status = 'submitted' then
    return new;
  end if;

  v_action := case new.status::text
    when 'under_review' then 'Application moved to under review'
    when 'approved' then 'Application approved'
    when 'rejected' then 'Application rejected'
    when 'cancelled' then 'Application cancelled'
    else 'Application status changed'
  end;
  v_details := format(
    '%s for %s: %s to %s',
    new.application_no,
    public.activity_person_name(new.borrower_id),
    replace(old.status::text, '_', ' '),
    replace(new.status::text, '_', ' ')
  );
  if new.status::text = 'rejected' and coalesce(trim(new.rejection_reason), '') <> '' then
    v_details := v_details || format('. Reason: %s', trim(new.rejection_reason));
  end if;

  perform public.record_activity(
    v_action,
    case when public.is_staff() then 'admin' else 'loans_payments' end,
    v_details
  );
  return new;
end
$$;

drop trigger if exists loan_applications_activity on public.loan_applications;
create trigger loan_applications_activity
  after update of status on public.loan_applications
  for each row
  when (old.status is distinct from new.status)
  execute function public.log_application_status_change();

revoke execute on function public.log_application_status_change() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Payment verification / rejection
-- ---------------------------------------------------------------------
create or replace function public.log_payment_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan_no text;
  v_details text;
begin
  if old.status is not distinct from new.status then
    return new;
  end if;

  select loan_no into v_loan_no from public.loans where id = new.loan_id;
  v_details := format(
    '%s (ref %s) for %s · %s · PHP %s',
    new.payment_no,
    new.reference_number,
    coalesce(v_loan_no, 'a loan'),
    public.activity_person_name(new.borrower_id),
    to_char(new.amount, 'FM999,999,999,990.00')
  );
  if new.status::text = 'rejected' then
    v_details := v_details || format('. Reviewer remark: %s', coalesce(nullif(trim(new.rejection_reason), ''), 'none recorded'));
  end if;

  perform public.record_activity(
    case new.status::text
      when 'verified' then 'Payment verified'
      when 'rejected' then 'Payment rejected'
      else 'Payment status changed'
    end,
    'loans_payments',
    v_details
  );
  return new;
end
$$;

drop trigger if exists payments_activity on public.payments;
create trigger payments_activity
  after update of status on public.payments
  for each row
  when (old.status is distinct from new.status)
  execute function public.log_payment_review();

revoke execute on function public.log_payment_review() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. PIN created / changed / locked
-- ---------------------------------------------------------------------
create or replace function public.log_pin_security_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.record_activity('PIN created', 'security', 'Six-digit security PIN was created.');
  elsif new.pin_hash is distinct from old.pin_hash then
    perform public.record_activity('PIN changed', 'security', 'Six-digit security PIN was changed.');
  elsif new.locked_until is not null
        and new.locked_until > now()
        and (old.locked_until is null or old.locked_until <= now()) then
    perform public.record_activity(
      'PIN locked',
      'security',
      'Too many incorrect PIN attempts. PIN entry is locked for 15 minutes.'
    );
  end if;
  return new;
end
$$;

drop trigger if exists borrower_security_settings_activity on public.borrower_security_settings;
create trigger borrower_security_settings_activity
  after insert or update on public.borrower_security_settings
  for each row
  execute function public.log_pin_security_event();

revoke execute on function public.log_pin_security_event() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Rejected payments must carry a remark the borrower can act on
--    (NOT VALID: applies to new and updated rows, existing history is untouched)
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'payments_rejection_reason_chk') then
    alter table public.payments
      add constraint payments_rejection_reason_chk
      check (status::text <> 'rejected' or length(trim(coalesce(rejection_reason, ''))) >= 10)
      not valid;
  end if;
end
$$;

notify pgrst, 'reload schema';
