-- Paste into Supabase SQL Editor. Read-only. Each block answers one question.

-- 1. Is the enum value there?  (expect a row 'loan_product_update')
select enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid
 where t.typname = 'notification_type' order by e.enumsortorder;

-- 2. Are the triggers installed?  (expect: loan_applications_notify_staff + _insert, loan_products_notify_borrowers + _reopened)
select event_object_table as tbl, trigger_name, event_manipulation as event
  from information_schema.triggers
 where trigger_schema = 'public'
   and (trigger_name like '%notify%' or trigger_name like 'notifications_%')
 order by 1, 2;

-- 3. Who would receive staff alerts?  (expect >= 1 active admin or credit_officer)
select id, email, role, is_active from public.profiles
 where role in ('admin', 'credit_officer') order by role;

-- 4. Is Realtime publishing notifications?  (expect a row)
select schemaname, tablename from pg_publication_tables
 where pubname = 'supabase_realtime' and tablename in ('notifications', 'loan_products');

-- 5. RLS policies on notifications  (expect select + update_own + active_auth_session_only)
select policyname, cmd, permissive from pg_policies where tablename = 'notifications';

-- 6. Latest notifications per recipient role
select n.created_at, p.role, n.type, n.is_read, n.title, left(n.message, 70) as message
  from public.notifications n join public.profiles p on p.id = n.user_id
 order by n.created_at desc limit 20;

-- 7. Submitted applications with NO staff notification  (expect 0 rows after the repair migration)
select a.application_no, a.status
  from public.loan_applications a
 where a.status = 'submitted'
   and not exists (select 1 from public.notifications n where n.application_id = a.id and n.title = 'New application to review');

-- 8. Active products with borrowers who got NO notification  (expect 0 rows for products < 30 days old)
select lp.name, count(*) as borrowers_missing
  from public.loan_products lp
  join public.profiles p on p.role = 'borrower' and p.is_active
 where lp.is_active and lp.created_at > now() - interval '30 days'
   and not exists (select 1 from public.notifications n where n.user_id = p.id and n.loan_product_id = lp.id)
 group by lp.name;
