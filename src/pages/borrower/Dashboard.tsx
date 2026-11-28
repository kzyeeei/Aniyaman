import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Badge, Card, Display, EmptyState, ErrorState, Field, FilterBar, HintPart, PageLoader, Select, Stat, TextInput } from '../../components/ui';
import { buttonClass } from '../../components/ui-utils';
import BorrowerRepaymentChart from '../../components/BorrowerRepaymentChart';
import CreditHistory from '../../components/CreditHistory';
import { useAuth } from '../../context/AuthContext';
import { useQuery } from '../../hooks/useQuery';
import { supabase } from '../../lib/supabase';
import {
  APPLICATION_STATUS_LABELS,
  APPLICATION_STATUS_TONE,
  OPEN_LOAN_STATUSES,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_TONE,
  SCHEDULE_STATUS_LABELS,
  SCHEDULE_STATUS_TONE,
} from '../../types/domain';
import { describeDue, formatDate, isPastDue } from '../../utils/dates';
import { unwrap } from '../../utils/errors';
import { nextPaymentAmount, remainingBalance } from '../../utils/amortization';
import { formatPHP, sumMoney } from '../../utils/money';
import { getMissingProfileFields } from '../../utils/validators';

type ApplicationScope = 'all' | 'active' | 'decided';
type ApplicationSort = 'recent' | 'amount';

export default function Dashboard() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const uid = user?.id;
  const [activitySearch, setActivitySearch] = useState('');
  const [applicationScope, setApplicationScope] = useState<ApplicationScope>('all');
  const [applicationSort, setApplicationSort] = useState<ApplicationSort>('recent');

  const { data, loading, error, reload } = useQuery(async () => {
    if (!uid) return null;
    const [loanResult, apps, payments] = await Promise.all([
      supabase.from('loans').select('*').eq('borrower_id', uid).order('created_at', { ascending: false }),
      supabase.from('loan_applications').select('*').eq('borrower_id', uid).order('created_at', { ascending: false }),
      supabase.from('payments').select('*').eq('borrower_id', uid).order('created_at', { ascending: false }),
    ]);
    const loans = unwrap(loanResult);
    const loanIds = loans.map((loan) => loan.id);
    const schedule = loanIds.length
      ? unwrap(await supabase
          .from('repayment_schedule')
          .select('*')
          .in('loan_id', loanIds)
          .neq('status', 'paid')
          .order('due_date'))
      : [];
    return { loans, apps: unwrap(apps), payments: unwrap(payments), schedule };
  }, [uid]);
  const apps = data?.apps ?? [];
  const payments = data?.payments ?? [];
  const visibleApps = (() => {
    const term = activitySearch.trim().toLowerCase();
    return apps
      .filter((application) => {
        const matchesSearch = !term || `${application.application_no} ${application.purpose}`.toLowerCase().includes(term);
        const active = ['draft', 'submitted', 'under_review'].includes(application.status);
        const matchesScope = applicationScope === 'all' || (applicationScope === 'active' ? active : !active);
        return matchesSearch && matchesScope;
      })
      .sort((a, b) => applicationSort === 'amount' ? b.requested_amount - a.requested_amount : b.created_at.localeCompare(a.created_at));
  })();
  const visiblePayments = (() => {
    const term = activitySearch.trim().toLowerCase();
    return payments.filter((payment) => !term || `${payment.payment_no} ${payment.reference_number}`.toLowerCase().includes(term));
  })();

  if (loading && !data) return <PageLoader />;
  if (error && !data) return <ErrorState title="Your dashboard could not be loaded" message={error} onRetry={reload} />;

  const loans = data?.loans ?? [];

  const openLoans = loans.filter((l) => OPEN_LOAN_STATUSES.includes(l.status));
  const overdueLoans = loans.filter((l) => l.status === 'overdue');
  const firstOverdueLoan = overdueLoans[0];
  const outstanding = sumMoney(openLoans.map((l) => remainingBalance(l)));
  const nextLoan = openLoans
    .filter((l) => l.next_due_date)
    .sort((a, b) => (a.next_due_date as string).localeCompare(b.next_due_date as string))[0];
  const pendingPayments = payments.filter((p) => p.status === 'pending');
  const inProgressApps = apps.filter((a) => ['draft', 'submitted', 'under_review'].includes(a.status));
  const missingProfile = getMissingProfileFields(profile);
  const loanNoById = new Map(loans.map((l) => [l.id, l.loan_no]));
  const openLoanIds = new Set(openLoans.map((l) => l.id));
  const upcoming = (data?.schedule ?? []).filter((r) => openLoanIds.has(r.loan_id)).slice(0, 5);
  const overdueAmount = sumMoney((data?.schedule ?? []).filter((r) => openLoanIds.has(r.loan_id) && (r.status === 'overdue' || isPastDue(r.due_date))).map((r) => r.balance_due));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Display className="text-xl sm:text-2xl">Hello, {profile?.first_name || 'there'}</Display>
        <nav aria-label="Quick actions" className="flex flex-wrap gap-2">
          <Link to="/app/products" className={buttonClass('primary')}>Apply for a loan</Link>
          {openLoans.length > 0 && <Link to="/app/payments/new" className={buttonClass('secondary')}>Submit a payment</Link>}
          <Link to="/app/applications" className={buttonClass('secondary')}>Applications</Link>
          <Link to="/app/loans" className={buttonClass('secondary')}>My loans</Link>
        </nav>
      </div>

      {error && data && (
        <Alert tone="warning" title="Showing your last loaded dashboard">
          {error}{' '}
          <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={reload}>Try again</button>
        </Alert>
      )}
      {missingProfile.length > 0 && (
        <Alert tone="warning" title="Finish your profile to apply for a loan">
          Missing: {missingProfile.join(', ')}.{' '}
          <Link to="/app/profile" className="inline-flex min-h-11 items-center font-semibold underline">
            Complete profile
          </Link>
        </Alert>
      )}
      {overdueLoans.length > 0 && (
        <Alert tone="error" title="You have an overdue loan">
          <p>Please submit a payment as soon as you can.</p>
          <Link
            to={`/app/payments/new?loanId=${encodeURIComponent(firstOverdueLoan.id)}&amount=installment`}
            className={buttonClass('primary', 'mt-3')}
          >
            Pay now
          </Link>
        </Alert>
      )}

      <div className="grid gap-4 min-[480px]:grid-cols-2 lg:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Total outstanding"
          value={formatPHP(outstanding)}
          hint={<HintPart>{openLoans.length} open loan{openLoans.length === 1 ? '' : 's'}</HintPart>}
          onClick={() => navigate('/app/loans')}
          ariaLabel="View my loans and total outstanding balance"
          wrap
        />
        <Stat
          label="Next due date"
          value={nextLoan ? formatDate(nextLoan.next_due_date) : '—'}
          hint={nextLoan ? <><HintPart>{describeDue(nextLoan.next_due_date)}</HintPart><HintPart>· {formatPHP(nextPaymentAmount(nextLoan))}</HintPart></> : <HintPart>Nothing due</HintPart>}
          tone={nextLoan && overdueLoans.some((l) => l.id === nextLoan.id) ? 'danger' : undefined}
          onClick={() => navigate('/app/loans')}
          ariaLabel="View my loans and upcoming due dates"
          wrap
        />
        <Stat
          label="Awaiting verification"
          value={formatPHP(sumMoney(pendingPayments.map((p) => p.amount)))}
          hint={<HintPart>{pendingPayments.length ? `${pendingPayments.length} payment${pendingPayments.length === 1 ? '' : 's'}` : 'None pending'}</HintPart>}
          onClick={() => navigate('/app/payments?status=pending')}
          ariaLabel="View payments awaiting verification"
          wrap
        />
        <Stat
          label="Applications in progress"
          value={inProgressApps.length}
          hint={<HintPart>{apps.length} in total</HintPart>}
          onClick={() => navigate('/app/applications')}
          ariaLabel="View my loan applications in progress"
          wrap
        />
      </div>

      {uid && <CreditHistory borrowerId={uid} compact />}
      {data && <BorrowerRepaymentChart loans={loans} unpaidSchedule={data.schedule} />}

      {upcoming.length > 0 && (
        <Card>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <Display as="h2" className="text-lg">Upcoming installments</Display>
            {overdueAmount.gt(0) && <Badge tone="red">Overdue {formatPHP(overdueAmount)}</Badge>}
          </div>
          <ul className="divide-y divide-line">
            {upcoming.map((r) => {
              const status = r.status !== 'paid' && isPastDue(r.due_date) ? 'overdue' : r.status;
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{loanNoById.get(r.loan_id) ?? 'Loan'} · installment #{r.installment_no}</p>
                    <p className="text-xs text-ink-muted tabular-nums">{formatDate(r.due_date)} · {describeDue(r.due_date)}</p>
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="whitespace-nowrap font-semibold tabular-nums">{formatPHP(r.balance_due)}</span>
                    <Badge tone={SCHEDULE_STATUS_TONE[status]}>{SCHEDULE_STATUS_LABELS[status]}</Badge>
                    <Link to={`/app/payments/new?loanId=${r.loan_id}&amount=installment`} className={buttonClass('secondary', 'min-h-11 !px-3')}>
                      Pay
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {apps.length + payments.length > 0 && (
        <FilterBar>
          <Field label="Search recent activity" htmlFor="dashboard-search">
            <TextInput id="dashboard-search" type="search" placeholder="Application or payment number" value={activitySearch} onChange={(event) => setActivitySearch(event.target.value)} />
          </Field>
          <Field label="Application status" htmlFor="dashboard-application-filter">
            <Select id="dashboard-application-filter" value={applicationScope} onChange={(event) => setApplicationScope(event.target.value as ApplicationScope)}>
              <option value="all">All applications</option>
              <option value="active">In progress</option>
              <option value="decided">Decided or cancelled</option>
            </Select>
          </Field>
          <Field label="Sort applications" htmlFor="dashboard-application-sort">
            <Select id="dashboard-application-sort" value={applicationSort} onChange={(event) => setApplicationSort(event.target.value as ApplicationSort)}>
              <option value="recent">Most recent</option>
              <option value="amount">Highest amount</option>
            </Select>
          </Field>
        </FilterBar>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <Display as="h2" className="text-lg">Recent applications</Display>
            <Link to="/app/applications" className="inline-flex min-h-11 items-center text-sm font-semibold text-forest hover:underline">View all</Link>
          </div>
          {apps.length === 0 ? (
            <EmptyState title="No applications yet" action={<Link to="/app/products" className={buttonClass('primary')}>Browse loan products</Link>}>
              Pick a loan product to start your first application.
            </EmptyState>
          ) : visibleApps.length === 0 ? (
            <EmptyState title="No applications match these filters" />
          ) : (
            <ul className="divide-y divide-line">
              {visibleApps.slice(0, 4).map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2.5">
                  <Link to={`/app/applications/${a.id}`} className="flex min-h-11 min-w-0 flex-col justify-center">
                    <p className="truncate text-sm font-medium text-ink">{a.application_no}</p>
                    <p className="text-xs text-ink-muted">{formatPHP(a.requested_amount)} · {a.term_months} months</p>
                  </Link>
                  <Badge tone={APPLICATION_STATUS_TONE[a.status]}>{APPLICATION_STATUS_LABELS[a.status]}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <div className="mb-3 flex items-center justify-between">
            <Display as="h2" className="text-lg">Recent payments</Display>
            <Link to="/app/payments" className="inline-flex min-h-11 items-center text-sm font-semibold text-forest hover:underline">View all</Link>
          </div>
          {payments.length === 0 ? (
            <EmptyState title="No payments yet">Payments you submit will show up here with their status.</EmptyState>
          ) : visiblePayments.length === 0 ? (
            <EmptyState title="No payments match this search" />
          ) : (
            <ul className="divide-y divide-line">
              {visiblePayments.slice(0, 4).map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{formatPHP(p.amount)}</p>
                    <p className="text-xs text-ink-muted">{p.payment_no} · {formatDate(p.paid_on)}</p>
                  </div>
                  <Badge tone={PAYMENT_STATUS_TONE[p.status]}>{PAYMENT_STATUS_LABELS[p.status]}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
