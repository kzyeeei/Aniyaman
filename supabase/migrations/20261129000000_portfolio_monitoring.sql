create or replace function public.get_admin_portfolio_monitoring()
returns table (
  portfolio_loans          bigint,
  principal_total           numeric,
  paid_total                numeric,
  outstanding_total         numeric,
  current_installments      bigint,
  current_balance           numeric,
  overdue_installments      bigint,
  overdue_balance           numeric,
  overdue_1_30_count        bigint,
  overdue_1_30_balance      numeric,
  overdue_31_60_count       bigint,
  overdue_31_60_balance     numeric,
  overdue_61_90_count       bigint,
  overdue_61_90_balance     numeric,
  overdue_91_plus_count     bigint,
  overdue_91_plus_balance   numeric,
  top_outstanding_accounts jsonb,
  top_overdue_accounts     jsonb
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := public.ph_today();
begin
  if not public.has_role('admin') then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  return query
  with unpaid_installments as (
    select
      schedule.loan_id,
      schedule.due_date,
      schedule.balance_due,
      case when schedule.due_date < v_today then v_today - schedule.due_date end as overdue_days
    from public.repayment_schedule schedule
    where schedule.status <> 'paid'
      and schedule.balance_due > 0
  ),
  aging as (
    select
      count(*) filter (where ui.due_date >= v_today)::bigint as current_installments,
      coalesce(sum(ui.balance_due) filter (where ui.due_date >= v_today), 0)::numeric as current_balance,
      count(*) filter (where ui.overdue_days between 1 and 30)::bigint as overdue_1_30_count,
      coalesce(sum(ui.balance_due) filter (where ui.overdue_days between 1 and 30), 0)::numeric as overdue_1_30_balance,
      count(*) filter (where ui.overdue_days between 31 and 60)::bigint as overdue_31_60_count,
      coalesce(sum(ui.balance_due) filter (where ui.overdue_days between 31 and 60), 0)::numeric as overdue_31_60_balance,
      count(*) filter (where ui.overdue_days between 61 and 90)::bigint as overdue_61_90_count,
      coalesce(sum(ui.balance_due) filter (where ui.overdue_days between 61 and 90), 0)::numeric as overdue_61_90_balance,
      count(*) filter (where ui.overdue_days > 90)::bigint as overdue_91_plus_count,
      coalesce(sum(ui.balance_due) filter (where ui.overdue_days > 90), 0)::numeric as overdue_91_plus_balance,
      count(*) filter (where ui.overdue_days is not null)::bigint as overdue_installments,
      coalesce(sum(ui.balance_due) filter (where ui.overdue_days is not null), 0)::numeric as overdue_balance
    from unpaid_installments ui
  ),
  per_loan as (
    select
      ui.loan_id,
      count(*) filter (where ui.overdue_days is not null)::bigint as overdue_installments,
      coalesce(sum(ui.balance_due) filter (where ui.overdue_days is not null), 0)::numeric as overdue_balance,
      min(ui.due_date) filter (where ui.due_date >= v_today) as next_due_date
    from unpaid_installments ui
    group by ui.loan_id
  ),
  loan_rows as (
    select
      loan.id as loan_id,
      loan.loan_no,
      coalesce(
        nullif(trim(concat_ws(' ', profile.first_name, profile.middle_name, profile.last_name)), ''),
        'Borrower'
      ) as borrower_name,
      loan.status::text as loan_status,
      loan.principal,
      loan.total_paid,
      loan.outstanding_balance,
      coalesce(per_loan.overdue_installments, 0)::bigint as overdue_installments,
      coalesce(per_loan.overdue_balance, 0)::numeric as overdue_balance,
      per_loan.next_due_date
    from public.loans loan
    left join public.profiles profile on profile.id = loan.borrower_id
    left join per_loan on per_loan.loan_id = loan.id
  ),
  portfolio as (
    select
      count(*)::bigint as portfolio_loans,
      coalesce(sum(l.principal), 0)::numeric as principal_total,
      coalesce(sum(l.total_paid), 0)::numeric as paid_total,
      coalesce(sum(l.outstanding_balance), 0)::numeric as outstanding_total
    from public.loans l
  )
  select
    p.portfolio_loans,
    p.principal_total,
    p.paid_total,
    p.outstanding_total,
    a.current_installments,
    a.current_balance,
    a.overdue_installments,
    a.overdue_balance,
    a.overdue_1_30_count,
    a.overdue_1_30_balance,
    a.overdue_31_60_count,
    a.overdue_31_60_balance,
    a.overdue_61_90_count,
    a.overdue_61_90_balance,
    a.overdue_91_plus_count,
    a.overdue_91_plus_balance,
    (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'loan_id', account.loan_id,
            'loan_no', account.loan_no,
            'borrower_name', account.borrower_name,
            'loan_status', account.loan_status,
            'principal', account.principal,
            'total_paid', account.total_paid,
            'outstanding_balance', account.outstanding_balance,
            'overdue_installments', account.overdue_installments,
            'overdue_balance', account.overdue_balance,
            'next_due_date', account.next_due_date
          )
          order by account.outstanding_balance desc, account.loan_no
        ),
        '[]'::jsonb
      )
      from (
        select lr.*
        from loan_rows lr
        where lr.outstanding_balance > 0
        order by lr.outstanding_balance desc, lr.loan_no
        limit 10
      ) account
    ) as top_outstanding_accounts,
    (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'loan_id', account.loan_id,
            'loan_no', account.loan_no,
            'borrower_name', account.borrower_name,
            'loan_status', account.loan_status,
            'principal', account.principal,
            'total_paid', account.total_paid,
            'outstanding_balance', account.outstanding_balance,
            'overdue_installments', account.overdue_installments,
            'overdue_balance', account.overdue_balance,
            'next_due_date', account.next_due_date
          )
          order by account.overdue_balance desc, account.loan_no
        ),
        '[]'::jsonb
      )
      from (
        select lr.*
        from loan_rows lr
        where lr.overdue_balance > 0
        order by lr.overdue_balance desc, lr.loan_no
        limit 10
      ) account
    ) as top_overdue_accounts
  from portfolio p
  cross join aging a;
end
$$;

revoke execute on function public.get_admin_portfolio_monitoring() from public, anon;
grant execute on function public.get_admin_portfolio_monitoring() to authenticated, service_role;

notify pgrst, 'reload schema';
