import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Alert, Badge, Card, EmptyState, ErrorState, Field, PageHeader, PageLoader, ProgressBar, Select, TextInput, FilterBar } from '../../components/ui';
import { buttonClass } from '../../components/ui-utils';
import Icon from '../../components/Icon';
import CreditHistory from '../../components/CreditHistory';
import { LoanStatementModal } from '../../components/ReceiptModal';
import { useAuth } from '../../context/AuthContext';
import { useQuery } from '../../hooks/useQuery';
import { supabase } from '../../lib/supabase';
import { LOAN_STATUS_LABELS, LOAN_STATUS_TONE, OPEN_LOAN_STATUSES, type Loan } from '../../types/domain';
import { describeDue, formatDate, isPastDue } from '../../utils/dates';
import { unwrap } from '../../utils/errors';
import { nextPaymentAmount, remainingBalance } from '../../utils/amortization';
import { formatPHP, percentOf, sumMoney } from '../../utils/money';

type LoanFilter = 'all' | 'open' | 'overdue' | 'closed';
type LoanSort = 'recent' | 'due' | 'balance';

export default function Loans() {
  const { user } = useAuth();
  const uid = user?.id;
  const location = useLocation();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'loans' | 'history'>(() =>
    new URLSearchParams(location.search).get('tab') === 'history' ? 'history' : 'loans',
  );
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<LoanFilter>('all');
  const [sort, setSort] = useState<LoanSort>('recent');
  const [statementLoan, setStatementLoan] = useState<Loan | null>(null);
  const [expandedSchedules, setExpandedSchedules] = useState<Set<string>>(() => new Set());
  const { data, loading, error, reload } = useQuery(async () => {
    if (!uid) return { loans: [], schedule: [] };
    const loans = unwrap(await supabase.from('loans').select('*').eq('borrower_id', uid).order('created_at', { ascending: false }));
    const loanIds = loans.map((loan) => loan.id);
    const schedule = loanIds.length
      ? unwrap(await supabase.from('repayment_schedule').select('*').in('loan_id', loanIds).order('installment_no'))
      : [];
    return { loans, schedule };
  }, [uid]);
  const loans = data?.loans ?? [];
  const statementQ = useQuery(async () => {
    if (!statementLoan) return { schedule: [], payments: [] };
    const [schedule, payments] = await Promise.all([
      supabase.from('repayment_schedule').select('*').eq('loan_id', statementLoan.id).order('installment_no'),
      supabase.from('payments').select('*').eq('loan_id', statementLoan.id).eq('status', 'verified').order('created_at', { ascending: false }),
    ]);
    return { schedule: unwrap(schedule), payments: unwrap(payments) };
  }, [statementLoan?.id]);
  const visible = (() => {
    const term = search.trim().toLowerCase();
    return loans
      .filter((loan) => {
        const matchesSearch = !term || loan.loan_no.toLowerCase().includes(term);
        const matchesFilter =
          filter === 'all' ||
          (filter === 'open' && OPEN_LOAN_STATUSES.includes(loan.status)) ||
          (filter === 'overdue' && loan.status === 'overdue') ||
          (filter === 'closed' && !OPEN_LOAN_STATUSES.includes(loan.status));
        return matchesSearch && matchesFilter;
      })
      .sort((a, b) => {
        if (sort === 'balance') return b.outstanding_balance - a.outstanding_balance;
        if (sort === 'due') return (a.next_due_date ?? '9999-12-31').localeCompare(b.next_due_date ?? '9999-12-31');
        return b.created_at.localeCompare(a.created_at);
      });
  })();

  function selectTab(tab: 'loans' | 'history') {
    setActiveTab(tab);
    navigate(`${location.pathname}${tab === 'history' ? '?tab=history' : ''}`, { replace: true });
  }

  return (
    <div>
      <PageHeader title="My loans" subtitle="Balances and due dates for every approved loan." />
      {activeTab === 'loans' && error && data && (
        <Alert tone="warning" className="mb-4" title="Showing the last loaded loan information">
          {error}{' '}
          <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={reload}>Try again</button>
        </Alert>
      )}
      <div className="mb-5 flex flex-wrap gap-2 border-b border-line" role="tablist" aria-label="Loan views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'loans'}
          aria-controls="loan-view-panel"
          id="loans-tab"
          onClick={() => selectTab('loans')}
          className={`min-h-11 rounded-t-lg border-b-2 px-4 text-sm font-semibold ${activeTab === 'loans' ? 'border-forest text-forest' : 'border-transparent text-ink-muted hover:text-ink'}`}
        >
          My loans
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          aria-controls="loan-view-panel"
          id="credit-history-tab"
          onClick={() => selectTab('history')}
          className={`min-h-11 rounded-t-lg border-b-2 px-4 text-sm font-semibold ${activeTab === 'history' ? 'border-forest text-forest' : 'border-transparent text-ink-muted hover:text-ink'}`}
        >
          Credit history
        </button>
      </div>
      {activeTab === 'history' ? (
        <div id="loan-view-panel" role="tabpanel" aria-labelledby="credit-history-tab" tabIndex={0}>
          {uid ? <CreditHistory borrowerId={uid} /> : <Alert tone="error">Please sign in again to view your credit history.</Alert>}
        </div>
      ) : (
      <div id="loan-view-panel" role="tabpanel" aria-labelledby="loans-tab" tabIndex={0}>
      {loading && !data ? <PageLoader /> : error && !data ? <ErrorState title="Your loans could not be loaded" message={error} onRetry={reload} /> : <>
      {loans.length === 0 ? (
        <EmptyState title="No loans yet" action={<Link to="/app/applications" className={buttonClass('primary')}>View my applications</Link>}>
          Once an application is approved, your loan and repayment schedule appear here.
        </EmptyState>
      ) : (
        <>
          <FilterBar className="mb-5">
              <Field label="Search loans" htmlFor="loan-search">
                <TextInput id="loan-search" type="search" placeholder="Loan number" value={search} onChange={(event) => setSearch(event.target.value)} />
              </Field>
              <Field label="Status" htmlFor="loan-filter">
                <Select id="loan-filter" value={filter} onChange={(event) => setFilter(event.target.value as LoanFilter)}>
                  <option value="all">All loans</option>
                  <option value="open">Active and overdue</option>
                  <option value="overdue">Overdue</option>
                  <option value="closed">Paid and closed</option>
                </Select>
              </Field>
              <Field label="Sort by" htmlFor="loan-sort">
                <Select id="loan-sort" value={sort} onChange={(event) => setSort(event.target.value as LoanSort)}>
                  <option value="recent">Most recent</option>
                  <option value="due">Next due date</option>
                  <option value="balance">Highest balance</option>
                </Select>
              </Field>
          </FilterBar>
          {visible.length === 0 ? (
            <EmptyState title="No loans match these filters" action={<button type="button" className={buttonClass('secondary')} onClick={() => { setSearch(''); setFilter('all'); setSort('recent'); }}>Reset filters</button>}>
              Try a different search or status.
            </EmptyState>
          ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {visible.map((l) => {
            const open = OPEN_LOAN_STATUSES.includes(l.status);
            const scheduleRows = (data?.schedule ?? []).filter((row) => row.loan_id === l.id);
            const scheduleExpanded = expandedSchedules.has(l.id);
            return (
              <Card key={l.id}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <Link to={`/app/loans/${l.id}`} className="inline-flex min-h-11 items-center text-lg font-semibold text-forest hover:underline">{l.loan_no}</Link>
                    <p className="text-xs text-ink-muted">Principal {formatPHP(l.principal)} · {l.term_months} months · {l.annual_interest_rate}% p.a.</p>
                  </div>
                  <Badge tone={LOAN_STATUS_TONE[l.status]}>{LOAN_STATUS_LABELS[l.status]}</Badge>
                </div>
                <p className="mt-4 text-xs text-ink-muted">Outstanding balance</p>
                <p className="text-2xl font-semibold tabular-nums text-forest">{formatPHP(remainingBalance(l))}</p>
                <div className="mt-3">
                  <ProgressBar percent={percentOf(l.total_paid, l.total_payable)} label="Share of loan repaid" />
                  <p className="mt-1 text-xs text-ink-muted">{formatPHP(l.total_paid)} paid of {formatPHP(l.total_payable)}</p>
                </div>
                {open && (() => {
                  const overdueRows = scheduleRows.filter((r) => r.status !== 'paid' && (r.status === 'overdue' || isPastDue(r.due_date)));
                  if (overdueRows.length === 0) return null;
                  return (
                    <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                      Overdue: <strong className="tabular-nums">{formatPHP(sumMoney(overdueRows.map((r) => r.balance_due)))}</strong> across {overdueRows.length} installment{overdueRows.length === 1 ? '' : 's'}.
                    </p>
                  );
                })()}
                {open && l.next_due_date && (
                  <p className="mt-3 break-words rounded-lg border border-forest/10 bg-forest-soft px-3 py-2 text-sm text-forest">
                    Next installment <strong className="tabular-nums">{formatPHP(nextPaymentAmount(l))}</strong> on <strong>{formatDate(l.next_due_date)}</strong> · {describeDue(l.next_due_date)}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {open && <Link to={`/app/payments/new?loanId=${encodeURIComponent(l.id)}&amount=installment`} className={buttonClass('primary')}>Pay installment</Link>}
                  <Link to={`/app/loans/${l.id}`} className={buttonClass('secondary')}>View details</Link>
                  <button type="button" onClick={() => setStatementLoan(l)} className={buttonClass('ghost')}>
                    <Icon name="printer" className="h-4 w-4" />View statement
                  </button>
                </div>
                <div className="mt-3 border-t border-line pt-2">
                  <button
                    type="button"
                    aria-expanded={scheduleExpanded}
                    aria-controls={`loan-schedule-${l.id}`}
                    onClick={() => setExpandedSchedules((current) => {
                      const next = new Set(current);
                      if (next.has(l.id)) next.delete(l.id);
                      else next.add(l.id);
                      return next;
                    })}
                    className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-sm font-semibold text-forest"
                  >
                    <span>{scheduleExpanded ? 'Hide schedule' : 'Show schedule'} ({scheduleRows.length})</span>
                    <Icon name="chevron" className={`h-4 w-4 shrink-0 transition-transform ${scheduleExpanded ? '-rotate-90' : 'rotate-90'}`} />
                  </button>
                  {scheduleExpanded && <div id={`loan-schedule-${l.id}`} className="min-w-0 pt-2">
                  {scheduleRows.length === 0 ? (
                    <p className="py-2 text-sm text-ink-muted">No installment schedule is available yet.</p>
                  ) : (
                    <ol className="space-y-2 py-2">
                      {scheduleRows.map((row) => {
                        const pastDue = row.status !== 'paid' && (row.status === 'overdue' || isPastDue(row.due_date));
                        const statusLabel = row.status === 'paid' ? 'Paid' : row.status === 'partial' ? 'Partially paid' : pastDue ? 'Past due' : 'Upcoming';
                        return (
                          <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 rounded-lg bg-paper px-3 py-2 text-sm">
                            <div>
                              <p className="font-medium text-ink">Installment {row.installment_no} · {formatDate(row.due_date)}</p>
                              <p className={pastDue ? 'text-danger' : 'text-ink-muted'}>{statusLabel}</p>
                            </div>
                            <div className="text-right tabular-nums">
                              <p className="font-semibold">{formatPHP(row.total_due ?? row.principal_due + row.interest_due)}</p>
                              <p className="text-xs text-ink-muted">Balance {formatPHP(row.balance_due)}</p>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                  </div>}
                </div>
              </Card>
            );
          })}
        </div>
          )}
        </>)}
        </>}
        </div>
      )}
      <LoanStatementModal
        loan={statementLoan}
        schedule={statementQ.data?.schedule ?? []}
        payments={statementQ.data?.payments ?? []}
        loading={statementQ.loading}
        error={statementQ.error}
        onRetry={statementQ.reload}
        onClose={() => setStatementLoan(null)}
      />
    </div>
  );
}
