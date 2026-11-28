create table if not exists public.active_auth_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  session_id text not null,
  updated_at timestamptz not null default now()
);

alter table public.active_auth_sessions enable row level security;
revoke all on public.active_auth_sessions from public, anon, authenticated;

create or replace function public.is_current_auth_session()
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
  v_session_id text := nullif(auth.jwt() ->> 'session_id', '');
  v_active_session_id text;
begin
  if v_user_id is null or v_session_id is null then
    raise exception 'A valid signed-in session is required' using errcode = '42501';
  end if;

  select s.session_id
    into v_active_session_id
    from public.active_auth_sessions s
   where s.user_id = v_user_id;

  if not found then
    return null;
  end if;

  return v_active_session_id = v_session_id;
end
$$;

create or replace function public.claim_active_auth_session()
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
  v_session_id text := nullif(auth.jwt() ->> 'session_id', '');
begin
  if v_user_id is null or v_session_id is null then
    raise exception 'A valid signed-in session is required' using errcode = '42501';
  end if;

  insert into public.active_auth_sessions (user_id, session_id, updated_at)
  values (v_user_id, v_session_id, now())
  on conflict (user_id) do update
    set session_id = excluded.session_id,
        updated_at = excluded.updated_at;

  return true;
end
$$;

create or replace function public.register_initial_auth_session()
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
  v_session_id text := nullif(auth.jwt() ->> 'session_id', '');
begin
  if v_user_id is null or v_session_id is null then
    raise exception 'A valid signed-in session is required' using errcode = '42501';
  end if;

  insert into public.active_auth_sessions (user_id, session_id, updated_at)
  values (v_user_id, v_session_id, now())
  on conflict (user_id) do nothing;

  return public.is_current_auth_session();
end
$$;

create or replace function public.current_user_role()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select p.role
    from public.profiles p
   where p.id = auth.uid()
     and p.is_active
     and public.is_current_auth_session()
$$;

create or replace function public.get_borrower_pin_status()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_user_role() is not null
     and exists (
       select 1
         from public.borrower_security_settings
        where user_id = auth.uid()
     )
$$;

revoke execute on function public.is_current_auth_session() from public, anon;
revoke execute on function public.claim_active_auth_session() from public, anon;
revoke execute on function public.register_initial_auth_session() from public, anon;
grant execute on function public.is_current_auth_session() to authenticated, service_role;
grant execute on function public.claim_active_auth_session() to authenticated;
grant execute on function public.register_initial_auth_session() to authenticated;

revoke execute on function public.current_user_role() from public, anon;
grant execute on function public.current_user_role() to authenticated, service_role;
revoke execute on function public.get_borrower_pin_status() from public, anon;
grant execute on function public.get_borrower_pin_status() to authenticated;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'profiles',
    'loan_products',
    'loan_applications',
    'application_documents',
    'credit_evaluations',
    'loans',
    'repayment_schedule',
    'payments',
    'payment_allocations',
    'collection_logs',
    'notifications',
    'audit_logs'
  ]
  loop
    execute format('drop policy if exists active_auth_session_only on public.%I', v_table);
    execute format(
      'create policy active_auth_session_only on public.%I as restrictive for all to authenticated using (public.is_current_auth_session()) with check (public.is_current_auth_session())',
      v_table
    );
  end loop;
end
$$;

drop policy if exists active_auth_session_only on storage.objects;
create policy active_auth_session_only on storage.objects as restrictive for all to authenticated
  using (public.is_current_auth_session())
  with check (public.is_current_auth_session());

revoke execute on function public.build_repayment_schedule(uuid) from public, anon, authenticated;
revoke execute on function public.refresh_loan_status(uuid) from public, anon, authenticated;
revoke execute on function public.refresh_overdue() from public, anon, authenticated;
revoke execute on function public.generate_payment_reminders(int) from public, anon, authenticated;
revoke execute on function public.generate_overdue_alerts() from public, anon, authenticated;
revoke execute on function public.run_daily_jobs(int) from public, anon, authenticated;
grant execute on function public.build_repayment_schedule(uuid) to service_role;
grant execute on function public.refresh_loan_status(uuid) to service_role;
grant execute on function public.refresh_overdue() to service_role;
grant execute on function public.generate_payment_reminders(int) to service_role;
grant execute on function public.generate_overdue_alerts() to service_role;
grant execute on function public.run_daily_jobs(int) to service_role;

notify pgrst, 'reload schema';
