create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  actor_name text not null,
  actor_role text not null,
  action text not null check (length(action) between 1 and 120),
  category text not null check (category in ('security', 'profile', 'loans_payments', 'admin')),
  details text not null default '' check (length(details) <= 1000),
  created_at timestamptz not null default now()
);

create index if not exists activity_logs_user_created_idx
  on public.activity_logs (user_id, created_at desc);
create index if not exists activity_logs_category_created_idx
  on public.activity_logs (category, created_at desc);

alter table public.activity_logs enable row level security;

drop policy if exists activity_logs_select_workspace on public.activity_logs;
create policy activity_logs_select_workspace
  on public.activity_logs for select to authenticated
  using ((select public.is_staff()));

drop policy if exists activity_logs_insert_own on public.activity_logs;
create policy activity_logs_insert_own
  on public.activity_logs for insert to authenticated
  with check (user_id = (select auth.uid()));

revoke all on public.activity_logs from anon, authenticated;
grant select, insert on public.activity_logs to authenticated;

create or replace function public.stamp_activity_actor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select
    coalesce(nullif(trim(concat_ws(' ', first_name, middle_name, last_name)), ''), email),
    role::text
  into new.actor_name, new.actor_role
  from public.profiles
  where id = auth.uid() and is_active;
  if not found then
    raise exception 'Active profile required' using errcode = '42501';
  end if;
  new.user_id := auth.uid();
  new.action := trim(new.action);
  return new;
end
$$;

drop trigger if exists activity_logs_stamp_actor on public.activity_logs;
create trigger activity_logs_stamp_actor
  before insert on public.activity_logs
  for each row execute function public.stamp_activity_actor();

revoke execute on function public.stamp_activity_actor() from public, anon, authenticated;

alter table public.activity_logs replica identity full;

do $$
begin
  begin
    alter publication supabase_realtime add table public.activity_logs;
  exception
    when duplicate_object then null;
  end;
end
$$;

notify pgrst, 'reload schema';
