-- Keep borrower applications and resulting loans within the public 6–24 month term window.
create or replace function public.enforce_application_term_window()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowed_terms integer[];
  v_min_term_months integer;
  v_max_term_months integer;
begin
  if tg_op = 'UPDATE' then
    if new.product_id is not distinct from old.product_id
      and new.term_months is not distinct from old.term_months
      and not (old.status = 'draft' and new.status = 'submitted') then
      return new;
    end if;
  end if;

  select allowed_terms, min_term_months, max_term_months
    into v_allowed_terms, v_min_term_months, v_max_term_months
    from public.loan_products
   where id = new.product_id;

  if not found then
    raise exception 'The selected loan product is unavailable';
  end if;

  if new.term_months < 6
    or new.term_months > 24
    or new.term_months < v_min_term_months
    or new.term_months > v_max_term_months
    or not coalesce(new.term_months = any(v_allowed_terms), false) then
    raise exception 'Term must be an available product term between 6 and 24 months';
  end if;

  return new;
end
$$;

drop trigger if exists loan_applications_term_window on public.loan_applications;
create trigger loan_applications_term_window
  before insert or update on public.loan_applications
  for each row execute function public.enforce_application_term_window();

create or replace function public.enforce_loan_term_window()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowed_terms integer[];
  v_min_term_months integer;
  v_max_term_months integer;
begin
  select lp.allowed_terms, lp.min_term_months, lp.max_term_months
    into v_allowed_terms, v_min_term_months, v_max_term_months
    from public.loan_applications app
    join public.loan_products lp on lp.id = app.product_id
   where app.id = new.application_id;

  if not found then
    raise exception 'The loan application or product is unavailable';
  end if;

  if new.term_months < 6
    or new.term_months > 24
    or new.term_months < v_min_term_months
    or new.term_months > v_max_term_months
    or not coalesce(new.term_months = any(v_allowed_terms), false) then
    raise exception 'Loan term must be an available product term between 6 and 24 months';
  end if;

  return new;
end
$$;

drop trigger if exists loans_term_window on public.loans;
create trigger loans_term_window
  before insert on public.loans
  for each row execute function public.enforce_loan_term_window();
