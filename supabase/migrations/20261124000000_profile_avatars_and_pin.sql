create extension if not exists pgcrypto with schema extensions;

alter table public.profiles
  add column if not exists avatar_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-avatars',
  'profile-avatars',
  false,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists profile_avatars_insert_own on storage.objects;
create policy profile_avatars_insert_own on storage.objects for insert to authenticated
  with check (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists profile_avatars_select_own_or_staff on storage.objects;
create policy profile_avatars_select_own_or_staff on storage.objects for select to authenticated
  using (
    bucket_id = 'profile-avatars'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_staff())
    )
  );

drop policy if exists profile_avatars_update_own on storage.objects;
create policy profile_avatars_update_own on storage.objects for update to authenticated
  using (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists profile_avatars_delete_own on storage.objects;
create policy profile_avatars_delete_own on storage.objects for delete to authenticated
  using (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create table if not exists public.borrower_security_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  failed_attempts smallint not null default 0 check (failed_attempts between 0 and 5),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.borrower_security_settings enable row level security;
revoke all on public.borrower_security_settings from anon, authenticated;

create or replace function public.get_borrower_pin_status()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.borrower_security_settings
     where user_id = auth.uid()
  )
$$;

create or replace function public.verify_borrower_pin(p_pin text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_setting public.borrower_security_settings%rowtype;
  v_attempts smallint;
begin
  if v_user_id is null or public.current_user_role() is null then
    raise exception 'Sign in is required' using errcode = '42501';
  end if;

  select * into v_setting
    from public.borrower_security_settings
   where user_id = v_user_id
   for update;

  if not found or (v_setting.locked_until is not null and v_setting.locked_until > now()) then
    return false;
  end if;

  if p_pin is null
     or p_pin !~ '^[0-9]{6}$'
     or extensions.crypt(p_pin, v_setting.pin_hash) is distinct from v_setting.pin_hash then
    v_attempts := least(v_setting.failed_attempts + 1, 5);
    update public.borrower_security_settings
       set failed_attempts = v_attempts,
           locked_until = case when v_attempts >= 5 then now() + interval '15 minutes' else null end,
           updated_at = now()
     where user_id = v_user_id;
    return false;
  end if;

  update public.borrower_security_settings
     set failed_attempts = 0, locked_until = null, updated_at = now()
   where user_id = v_user_id;
  return true;
end
$$;

create or replace function public.set_borrower_pin(p_new_pin text, p_current_pin text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_setting public.borrower_security_settings%rowtype;
  v_attempts smallint;
begin
  if v_user_id is null or public.current_user_role() is null then
    raise exception 'Sign in is required' using errcode = '42501';
  end if;
  if p_new_pin is null or p_new_pin !~ '^[0-9]{6}$' then
    raise exception 'PIN must contain exactly six digits' using errcode = '22023';
  end if;

  select * into v_setting
    from public.borrower_security_settings
   where user_id = v_user_id
   for update;

  if found then
    if v_setting.locked_until is not null and v_setting.locked_until > now() then
      return false;
    end if;
    if p_current_pin is null
       or p_current_pin !~ '^[0-9]{6}$'
       or extensions.crypt(p_current_pin, v_setting.pin_hash) is distinct from v_setting.pin_hash then
      v_attempts := least(v_setting.failed_attempts + 1, 5);
      update public.borrower_security_settings
         set failed_attempts = v_attempts,
             locked_until = case when v_attempts >= 5 then now() + interval '15 minutes' else null end,
             updated_at = now()
       where user_id = v_user_id;
      return false;
    end if;
  end if;

  insert into public.borrower_security_settings (user_id, pin_hash, failed_attempts, locked_until, updated_at)
  values (v_user_id, extensions.crypt(p_new_pin, extensions.gen_salt('bf', 12)), 0, null, now())
  on conflict (user_id) do update
    set pin_hash = excluded.pin_hash,
        failed_attempts = 0,
        locked_until = null,
        updated_at = now();
  return true;
end
$$;

create or replace function public.submit_payment_with_pin(
  p_loan_id uuid,
  p_amount numeric,
  p_channel public.payment_channel,
  p_provider text,
  p_reference_number text,
  p_proof_path text,
  p_paid_on date,
  p_pin text
)
returns table (payment_no text, failure text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_payment_no text;
begin
  if v_user_id is null or public.current_user_role() is distinct from 'borrower'::public.user_role then
    raise exception 'Borrower access required' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0
     or p_channel is null
     or coalesce(length(trim(p_provider)), 0) = 0
     or length(trim(p_provider)) > 60
     or coalesce(length(trim(p_reference_number)), 0) < 4
     or p_paid_on is null
     or p_paid_on > public.ph_today() then
    raise exception 'Payment details are invalid' using errcode = '22023';
  end if;
  if p_proof_path is null
     or split_part(p_proof_path, '/', 1) <> v_user_id::text
     or split_part(p_proof_path, '/', 2) <> p_loan_id::text
     or coalesce(split_part(p_proof_path, '/', 3), '') = '' then
    raise exception 'Payment proof path is invalid' using errcode = '22023';
  end if;
  if not exists (
    select 1
      from storage.objects
     where bucket_id = 'payment-proofs'
       and name = p_proof_path
  ) then
    raise exception 'Payment proof must be uploaded before submitting' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.loans
     where id = p_loan_id
       and borrower_id = v_user_id
       and status in ('active', 'overdue')
  ) then
    raise exception 'Loan is not available for payment' using errcode = '42501';
  end if;

  if not public.verify_borrower_pin(p_pin) then
    return query select null::text, 'pin_invalid'::text;
    return;
  end if;

  insert into public.payments as created_payment (
    loan_id, borrower_id, amount, channel, provider, reference_number, proof_path, paid_on
  )
  values (
    p_loan_id, v_user_id, p_amount, p_channel, trim(p_provider),
    trim(p_reference_number), p_proof_path, p_paid_on
  )
  returning created_payment.payment_no into v_payment_no;

  return query select v_payment_no, null::text;
end
$$;

drop policy if exists payments_insert_borrower on public.payments;

revoke execute on function public.get_borrower_pin_status() from public, anon;
revoke execute on function public.verify_borrower_pin(text) from public, anon;
revoke execute on function public.set_borrower_pin(text, text) from public, anon;
revoke execute on function public.submit_payment_with_pin(uuid, numeric, public.payment_channel, text, text, text, date, text) from public, anon;
grant execute on function public.get_borrower_pin_status() to authenticated;
grant execute on function public.verify_borrower_pin(text) to authenticated;
grant execute on function public.set_borrower_pin(text, text) to authenticated;
grant execute on function public.submit_payment_with_pin(uuid, numeric, public.payment_channel, text, text, text, date, text) to authenticated;

notify pgrst, 'reload schema';
