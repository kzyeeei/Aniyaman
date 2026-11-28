create or replace function public.get_admin_dashboard_analytics()
returns table (
  applications_total bigint,
  applications_draft bigint,
  applications_submitted bigint,
  applications_under_review bigint,
  applications_approved bigint,
  applications_rejected bigint,
  applications_cancelled bigint,
  loans_total bigint,
  loans_active bigint,
  loans_overdue bigint,
  loans_fully_paid bigint,
  loans_closed bigint,
  principal_total numeric,
  paid_total numeric,
  outstanding_total numeric,
  pending_payments bigint,
  pending_payment_amount numeric,
  installments_total bigint,
  overdue_installments bigint,
  overdue_balance numeric,
  overdue_1_30_count bigint,
  overdue_1_30_balance numeric,
  overdue_31_60_count bigint,
  overdue_31_60_balance numeric,
  overdue_61_plus_count bigint,
  overdue_61_plus_balance numeric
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
  with application_totals as (
    select
      count(*)::bigint as total,
      count(*) filter (where app.status = 'draft')::bigint as draft,
      count(*) filter (where app.status = 'submitted')::bigint as submitted,
      count(*) filter (where app.status = 'under_review')::bigint as under_review,
      count(*) filter (where app.status = 'approved')::bigint as approved,
      count(*) filter (where app.status = 'rejected')::bigint as rejected,
      count(*) filter (where app.status = 'cancelled')::bigint as cancelled
    from public.loan_applications app
  ),
  loan_totals as (
    select
      count(*)::bigint as total,
      count(*) filter (where l.status = 'active')::bigint as active,
      count(*) filter (where l.status = 'overdue')::bigint as overdue,
      count(*) filter (where l.status = 'fully_paid')::bigint as fully_paid,
      count(*) filter (where l.status = 'closed')::bigint as closed,
      coalesce(sum(l.principal), 0)::numeric as principal,
      coalesce(sum(l.total_paid), 0)::numeric as paid,
      coalesce(sum(l.outstanding_balance), 0)::numeric as outstanding
    from public.loans l
  ),
  payment_totals as (
    select
      count(*) filter (where p.status = 'pending')::bigint as pending,
      coalesce(sum(p.amount) filter (where p.status = 'pending'), 0)::numeric as pending_amount
    from public.payments p
  ),
  schedule_totals as (
    select
      count(*)::bigint as total,
      count(*) filter (
        where rs.status <> 'paid' and rs.balance_due > 0 and rs.due_date < v_today
      )::bigint as overdue_count,
      coalesce(sum(rs.balance_due) filter (
        where rs.status <> 'paid' and rs.balance_due > 0 and rs.due_date < v_today
      ), 0)::numeric as overdue_amount,
      count(*) filter (
        where rs.status <> 'paid' and rs.balance_due > 0
          and rs.due_date < v_today and v_today - rs.due_date between 1 and 30
      )::bigint as overdue_1_30_count,
      coalesce(sum(rs.balance_due) filter (
        where rs.status <> 'paid' and rs.balance_due > 0
          and rs.due_date < v_today and v_today - rs.due_date between 1 and 30
      ), 0)::numeric as overdue_1_30_balance,
      count(*) filter (
        where rs.status <> 'paid' and rs.balance_due > 0
          and rs.due_date < v_today and v_today - rs.due_date between 31 and 60
      )::bigint as overdue_31_60_count,
      coalesce(sum(rs.balance_due) filter (
        where rs.status <> 'paid' and rs.balance_due > 0
          and rs.due_date < v_today and v_today - rs.due_date between 31 and 60
      ), 0)::numeric as overdue_31_60_balance,
      count(*) filter (
        where rs.status <> 'paid' and rs.balance_due > 0
          and rs.due_date < v_today and v_today - rs.due_date > 60
      )::bigint as overdue_61_plus_count,
      coalesce(sum(rs.balance_due) filter (
        where rs.status <> 'paid' and rs.balance_due > 0
          and rs.due_date < v_today and v_today - rs.due_date > 60
      ), 0)::numeric as overdue_61_plus_balance
    from public.repayment_schedule rs
  )
  select
    at.total,
    at.draft,
    at.submitted,
    at.under_review,
    at.approved,
    at.rejected,
    at.cancelled,
    lt.total,
    lt.active,
    lt.overdue,
    lt.fully_paid,
    lt.closed,
    lt.principal,
    lt.paid,
    lt.outstanding,
    pt.pending,
    pt.pending_amount,
    st.total,
    st.overdue_count,
    st.overdue_amount,
    st.overdue_1_30_count,
    st.overdue_1_30_balance,
    st.overdue_31_60_count,
    st.overdue_31_60_balance,
    st.overdue_61_plus_count,
    st.overdue_61_plus_balance
  from application_totals at
  cross join loan_totals lt
  cross join payment_totals pt
  cross join schedule_totals st;
end
$$;

revoke execute on function public.get_admin_dashboard_analytics() from public, anon;
grant execute on function public.get_admin_dashboard_analytics() to authenticated, service_role;

create or replace function public.get_admin_portfolio_monitoring()
returns table (
  portfolio_loans bigint,
  principal_total numeric,
  paid_total numeric,
  outstanding_total numeric,
  current_installments bigint,
  current_balance numeric,
  overdue_installments bigint,
  overdue_balance numeric,
  overdue_1_30_count bigint,
  overdue_1_30_balance numeric,
  overdue_31_60_count bigint,
  overdue_31_60_balance numeric,
  overdue_61_90_count bigint,
  overdue_61_90_balance numeric,
  overdue_91_plus_count bigint,
  overdue_91_plus_balance numeric,
  top_outstanding_accounts jsonb,
  top_overdue_accounts jsonb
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
      rs.loan_id,
      rs.due_date,
      rs.balance_due,
      case when rs.due_date < v_today then v_today - rs.due_date end as overdue_days
    from public.repayment_schedule rs
    where rs.status <> 'paid' and rs.balance_due > 0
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
      l.id as loan_id,
      l.loan_no,
      coalesce(
        nullif(trim(concat_ws(' ', p.first_name, p.middle_name, p.last_name)), ''),
        'Borrower'
      ) as borrower_name,
      l.status::text as loan_status,
      l.principal,
      l.total_paid,
      l.outstanding_balance,
      coalesce(pl.overdue_installments, 0)::bigint as overdue_installments,
      coalesce(pl.overdue_balance, 0)::numeric as overdue_balance,
      pl.next_due_date
    from public.loans l
    left join public.profiles p on p.id = l.borrower_id
    left join per_loan pl on pl.loan_id = l.id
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
            'loan_id', ar.loan_id,
            'loan_no', ar.loan_no,
            'borrower_name', ar.borrower_name,
            'loan_status', ar.loan_status,
            'principal', ar.principal,
            'total_paid', ar.total_paid,
            'outstanding_balance', ar.outstanding_balance,
            'overdue_installments', ar.overdue_installments,
            'overdue_balance', ar.overdue_balance,
            'next_due_date', ar.next_due_date
          )
          order by ar.outstanding_balance desc, ar.loan_no
        ),
        '[]'::jsonb
      )
      from (
        select lr.*
        from loan_rows lr
        where lr.outstanding_balance > 0
        order by lr.outstanding_balance desc, lr.loan_no
        limit 10
      ) ar
    ),
    (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'loan_id', ar.loan_id,
            'loan_no', ar.loan_no,
            'borrower_name', ar.borrower_name,
            'loan_status', ar.loan_status,
            'principal', ar.principal,
            'total_paid', ar.total_paid,
            'outstanding_balance', ar.outstanding_balance,
            'overdue_installments', ar.overdue_installments,
            'overdue_balance', ar.overdue_balance,
            'next_due_date', ar.next_due_date
          )
          order by ar.overdue_balance desc, ar.loan_no
        ),
        '[]'::jsonb
      )
      from (
        select lr.*
        from loan_rows lr
        where lr.overdue_balance > 0
        order by lr.overdue_balance desc, lr.loan_no
        limit 10
      ) ar
    )
  from portfolio p
  cross join aging a;
end
$$;

revoke execute on function public.get_admin_portfolio_monitoring() from public, anon;
grant execute on function public.get_admin_portfolio_monitoring() to authenticated, service_role;

notify pgrst, 'reload schema';
