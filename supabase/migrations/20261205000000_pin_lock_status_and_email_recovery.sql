-- Profile & Account Security: PIN lock status for the UI + email-OTP PIN recovery.
-- Run in the Supabase SQL Editor after 20261124000000_profile_avatars_and_pin.sql.
-- Lock policy is unchanged and enforced by verify_borrower_pin / set_borrower_pin:
-- 5 consecutive wrong PINs lock verification for 15 minutes.

create or replace function public.get_borrower_pin_lock_status()
returns table (has_pin boolean, locked_seconds integer, attempts_left integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_setting public.borrower_security_settings%rowtype;
begin
  if v_user_id is null then
    raise exception 'Sign in is required' using errcode = '42501';
  end if;

  select * into v_setting
    from public.borrower_security_settings
   where user_id = v_user_id;

  if not found then
    return query select false, 0, 5;
    return;
  end if;

  if v_setting.locked_until is not null and v_setting.locked_until > now() then
    return query select true, ceil(extract(epoch from (v_setting.locked_until - now())))::integer, 0;
    return;
  end if;

  -- After a lock expires the counter is still at 5, so exactly one more attempt is allowed.
  return query select true, 0, case when v_setting.failed_attempts >= 5 then 1 else 5 - v_setting.failed_attempts end;
end
$$;

-- "Forgot PIN?" recovery. The caller must hold a session that was created by a fresh
-- email one-time code (supabase.auth.verifyOtp), proven by the JWT's `amr` claim.
create or replace function public.reset_borrower_pin_with_email_otp(p_new_pin text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_fresh boolean;
begin
  if v_user_id is null or public.current_user_role() is null then
    raise exception 'Sign in is required' using errcode = '42501';
  end if;
  if p_new_pin is null or p_new_pin !~ '^[0-9]{6}$' then
    raise exception 'PIN must contain exactly six digits' using errcode = '22023';
  end if;

  select exists (
    select 1
      from jsonb_array_elements(
             case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end
           ) as a
     where a ->> 'method' in ('otp', 'magiclink')
       and case when (a ->> 'timestamp') ~ '^[0-9]+$'
                then to_timestamp((a ->> 'timestamp')::bigint) > now() - interval '10 minutes'
                else false end
  ) into v_fresh;

  if not v_fresh then
    return false;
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

revoke execute on function public.get_borrower_pin_lock_status() from public, anon;
revoke execute on function public.reset_borrower_pin_with_email_otp(text) from public, anon;
grant execute on function public.get_borrower_pin_lock_status() to authenticated;
grant execute on function public.reset_borrower_pin_with_email_otp(text) to authenticated;

notify pgrst, 'reload schema';
