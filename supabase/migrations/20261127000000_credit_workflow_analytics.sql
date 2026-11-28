alter table public.credit_evaluations
  add column if not exists underwriting_checklist jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conrelid = 'public.credit_evaluations'::regclass
       and conname = 'credit_evaluations_checklist_object'
  ) then
    alter table public.credit_evaluations
      add constraint credit_evaluations_checklist_object
      check (jsonb_typeof(underwriting_checklist) = 'object');
  end if;
end
$$;

drop function if exists public.decide_application(uuid, text, numeric, numeric, numeric, numeric, integer, numeric, text);

create function public.decide_application(
  p_application_id          uuid,
  p_decision                text,
  p_verified_monthly_income numeric,
  p_monthly_expenses        numeric,
  p_existing_obligations    numeric,
  p_approved_amount         numeric default null,
  p_approved_term_months    int     default null,
  p_approved_interest_rate  numeric default null,
  p_remarks                 text    default null,
  p_checklist               jsonb   default '{}'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  app public.loan_applications%rowtype;
  prod public.loan_products%rowtype;
  v_amount numeric(14,2);
  v_term int;
  v_rate numeric(5,2);
  v_installment numeric(14,2);
  v_dti numeric;
  v_loan_id uuid;
  v_first date;
begin
  if not public.has_role('credit_officer', 'admin') then
    raise exception 'Only credit officers or admins can decide applications' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected';
  end if;
  if p_checklist is null or jsonb_typeof(p_checklist) <> 'object' then
    raise exception 'The underwriting checklist must be an object';
  end if;
  if p_decision = 'approved' and (
    coalesce((p_checklist ->> 'identity_address_reviewed')::boolean, false) = false
    or coalesce((p_checklist ->> 'income_documents_reviewed')::boolean, false) = false
    or coalesce((p_checklist ->> 'credit_history_reviewed')::boolean, false) = false
    or coalesce((p_checklist ->> 'repayment_capacity_confirmed')::boolean, false) = false
    or coalesce((p_checklist ->> 'terms_and_schedule_reviewed')::boolean, false) = false
  ) then
    raise exception 'Complete every underwriting checklist item before approval';
  end if;

  select * into app from public.loan_applications where id = p_application_id for update;
  if not found then raise exception 'Application not found'; end if;
  if app.status not in ('submitted', 'under_review') then
    raise exception 'Application is %, so it cannot be decided', app.status;
  end if;
  select * into prod from public.loan_products where id = app.product_id;

  v_amount := round(coalesce(p_approved_amount, app.requested_amount), 2);
  v_term := coalesce(p_approved_term_months, app.term_months);
  v_rate := coalesce(p_approved_interest_rate, prod.annual_interest_rate);

  if p_decision = 'approved' then
    if not app.documents_complete then raise exception 'Required documents are incomplete'; end if;
    if v_amount < prod.min_amount or v_amount > prod.max_amount then
      raise exception 'Approved amount must be between % and %', prod.min_amount, prod.max_amount;
    end if;
    if v_term < prod.min_term_months or v_term > prod.max_term_months then
      raise exception 'Approved term must be between % and % months', prod.min_term_months, prod.max_term_months;
    end if;
  elsif coalesce(trim(p_remarks), '') = '' then
    raise exception 'A reason is required when rejecting an application';
  end if;

  v_installment := public.calc_installment(v_amount, v_rate, v_term);
  v_dti := case when p_verified_monthly_income > 0
    then round((p_existing_obligations + v_installment) / p_verified_monthly_income, 4)
  end;

  insert into public.credit_evaluations (
    application_id, evaluator_id, verified_monthly_income, monthly_expenses, existing_obligations,
    proposed_installment, debt_to_income_ratio, decision, approved_amount, approved_term_months,
    approved_interest_rate, remarks, underwriting_checklist
  )
  values (
    app.id, auth.uid(), p_verified_monthly_income, p_monthly_expenses, p_existing_obligations,
    v_installment, v_dti, p_decision,
    case when p_decision = 'approved' then v_amount end,
    case when p_decision = 'approved' then v_term end,
    case when p_decision = 'approved' then v_rate end,
    p_remarks, p_checklist
  )
  on conflict (application_id) do update set
    evaluator_id = excluded.evaluator_id,
    verified_monthly_income = excluded.verified_monthly_income,
    monthly_expenses = excluded.monthly_expenses,
    existing_obligations = excluded.existing_obligations,
    proposed_installment = excluded.proposed_installment,
    debt_to_income_ratio = excluded.debt_to_income_ratio,
    decision = excluded.decision,
    approved_amount = excluded.approved_amount,
    approved_term_months = excluded.approved_term_months,
    approved_interest_rate = excluded.approved_interest_rate,
    remarks = excluded.remarks,
    underwriting_checklist = excluded.underwriting_checklist,
    decided_at = now();

  update public.loan_applications
     set status = p_decision::public.application_status,
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         rejection_reason = case when p_decision = 'rejected' then p_remarks end
   where id = app.id;

  if p_decision = 'approved' then
    v_first := (public.ph_today() + interval '1 month')::date;
    insert into public.loans (
      application_id, borrower_id, principal, annual_interest_rate, term_months, installment_amount,
      total_payable, outstanding_principal, outstanding_balance, first_due_date, maturity_date
    )
    values (
      app.id, app.borrower_id, v_amount, v_rate, v_term, v_installment,
      v_amount, v_amount, v_amount, v_first, v_first
    )
    returning id into v_loan_id;

    perform public.build_repayment_schedule(v_loan_id);

    update public.loans set
      total_interest = s.total_interest,
      total_payable = loans.principal + s.total_interest,
      outstanding_balance = loans.principal + s.total_interest,
      maturity_date = s.maturity_date,
      next_due_date = s.next_due_date
    from (
      select sum(interest_due) as total_interest, max(due_date) as maturity_date, min(due_date) as next_due_date
        from public.repayment_schedule
       where loan_id = v_loan_id
    ) s
    where loans.id = v_loan_id;

    insert into public.notifications (user_id, type, title, message, loan_id)
    values (
      app.borrower_id,
      'application_update',
      'Loan approved',
      format('Your application %s was approved for PHP %s. Your first payment is due on %s.',
        app.application_no, to_char(v_amount, 'FM999,999,990.00'), to_char(v_first, 'Mon DD, YYYY')),
      v_loan_id
    );
    return v_loan_id;
  end if;

  insert into public.notifications (user_id, type, title, message)
  values (
    app.borrower_id,
    'application_update',
    'Application not approved',
    format('Your application %s was not approved. Reason: %s', app.application_no, p_remarks)
  );
  return null;
end
$$;

revoke execute on function public.decide_application(uuid, text, numeric, numeric, numeric, numeric, integer, numeric, text, jsonb) from public, anon;
grant execute on function public.decide_application(uuid, text, numeric, numeric, numeric, numeric, integer, numeric, text, jsonb) to authenticated, service_role;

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
  select
    (select count(*) from public.loan_applications)::bigint,
    (select count(*) from public.loan_applications where status = 'draft')::bigint,
    (select count(*) from public.loan_applications where status = 'submitted')::bigint,
    (select count(*) from public.loan_applications where status = 'under_review')::bigint,
    (select count(*) from public.loan_applications where status = 'approved')::bigint,
    (select count(*) from public.loan_applications where status = 'rejected')::bigint,
    (select count(*) from public.loan_applications where status = 'cancelled')::bigint,
    (select count(*) from public.loans)::bigint,
    (select count(*) from public.loans where status = 'active')::bigint,
    (select count(*) from public.loans where status = 'overdue')::bigint,
    (select count(*) from public.loans where status = 'fully_paid')::bigint,
    (select count(*) from public.loans where status = 'closed')::bigint,
    coalesce((select sum(principal) from public.loans), 0)::numeric,
    coalesce((select sum(total_paid) from public.loans), 0)::numeric,
    coalesce((select sum(outstanding_balance) from public.loans), 0)::numeric,
    (select count(*) from public.payments where status = 'pending')::bigint,
    coalesce((select sum(amount) from public.payments where status = 'pending'), 0)::numeric,
    (select count(*) from public.repayment_schedule)::bigint,
    (select count(*) from public.repayment_schedule
      where status <> 'paid' and balance_due > 0 and due_date < v_today)::bigint,
    coalesce((select sum(balance_due) from public.repayment_schedule
      where status <> 'paid' and balance_due > 0 and due_date < v_today), 0)::numeric,
    (select count(*) from public.repayment_schedule
      where status <> 'paid' and balance_due > 0 and due_date < v_today and v_today - due_date between 1 and 30)::bigint,
    coalesce((select sum(balance_due) from public.repayment_schedule
      where status <> 'paid' and balance_due > 0 and due_date < v_today and v_today - due_date between 1 and 30), 0)::numeric,
    (select count(*) from public.repayment_schedule
      where status <> 'paid' and balance_due > 0 and due_date < v_today and v_today - due_date between 31 and 60)::bigint,
    coalesce((select sum(balance_due) from public.repayment_schedule
      where status <> 'paid' and balance_due > 0 and due_date < v_today and v_today - due_date between 31 and 60), 0)::numeric,
    (select count(*) from public.repayment_schedule
      where status <> 'paid' and balance_due > 0 and due_date < v_today and v_today - due_date > 60)::bigint,
    coalesce((select sum(balance_due) from public.repayment_schedule
      where status <> 'paid' and balance_due > 0 and due_date < v_today and v_today - due_date > 60), 0)::numeric;
end
$$;

revoke execute on function public.get_admin_dashboard_analytics() from public, anon;
grant execute on function public.get_admin_dashboard_analytics() to authenticated, service_role;

notify pgrst, 'reload schema';
