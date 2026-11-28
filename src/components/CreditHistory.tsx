import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Card, Display, EmptyState, ErrorState, Field, PageLoader, Select, TextInput } from './ui';
import { buttonClass } from './ui-utils';
import { useQuery } from '../hooks/useQuery';
import { supabase } from '../lib/supabase';
import {
  OPEN_LOAN_STATUSES,
  type Loan,
  type Payment,
  type ScheduleRow,
} from '../types/domain';
import { formatDate, isPastDue } from '../utils/dates';
import { unwrap } from '../utils/errors';
import { formatPHP, sumMoney } from '../utils/money';

type HistoryStatus = 'paid_on_time' | 'late_overdue' | 'partial' | 'pending_verification' | 'rejected';
type HistoryFilter = 'all' | HistoryStatus;

interface CreditHistoryData {
  loans: Loan[];
  schedule: ScheduleRow[];
  payments: Payment[];
  loanNumbers: Record<string, string>;
  paidOnBySchedule: Record<string, string>;
  initialReview: boolean;
}

interface HistoryEntry {
  id: string;
  status: HistoryStatus;
  label?: string;
  date: string;
  title: string;
  loanNo: string;
  amount: number;
  detail?: string;
  note?: string;
  loanId?: string;
}

const HISTORY_FILTERS: { value: HistoryFilter; label: string }[] = [
  { value: 'all', label: 'All activity' },
  { value: 'paid_on_time', label: 'Paid on time' },
  { value: 'late_overdue', label: 'Late / Overdue' },
  { value: 'partial', label: 'Partially paid' },
  { value: 'pending_verification', label: 'Pending verification' },
  { value: 'rejected', label: 'Rejected' },
];

const STATUS_PRESENTATION: Record<HistoryStatus, { label: string; text: string; dot: string }> = {
  paid_on_time: { label: 'Paid on time', text: 'text-forest', dot: 'bg-crop' },
  late_overdue: { label: 'Late / Overdue', text: 'text-danger', dot: 'bg-danger' },
  partial: { label: 'Partially paid', text: 'text-ink-muted', dot: 'bg-line-strong' },
  pending_verification: { label: 'Pending verification', text: 'text-gold-ink', dot: 'bg-gold' },
  rejected: { label: 'Rejected', text: 'text-danger', dot: 'bg-danger' },
};

const manilaDateParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function paidDateInManila(value: string): string {
  const parts = Object.fromEntries(manilaDateParts.formatToParts(new Date(value)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function paidOn(row: ScheduleRow, data: CreditHistoryData): string | null {
  return data.paidOnBySchedule[row.id] ?? (row.paid_at ? paidDateInManila(row.paid_at) : null);
}

function useCreditHistory(borrowerId: string) {
  return useQuery(async (): Promise<CreditHistoryData> => {
    const [loanResult, applicationResult, paymentResult] = await Promise.all([
      supabase.from('loans').select('*').eq('borrower_id', borrowerId).order('created_at', { ascending: false }),
      supabase.from('loan_applications').select('status').eq('borrower_id', borrowerId),
      supabase.from('payments').select('*').eq('borrower_id', borrowerId).order('created_at', { ascending: false }),
    ]);
    const loans = unwrap(loanResult);
    const payments = unwrap(paymentResult);
    const applicationStatuses = unwrap(applicationResult);
    const initialReview = applicationStatuses.some((application) => ['submitted', 'under_review'].includes(application.status));
    const loanNumbers = Object.fromEntries(loans.map((loan) => [loan.id, loan.loan_no]));
    if (loans.length === 0) {
      return { loans, schedule: [], payments, loanNumbers, paidOnBySchedule: {}, initialReview };
    }

    const loanIds = loans.map((loan) => loan.id);
    const schedule = unwrap(await supabase.from('repayment_schedule').select('*').in('loan_id', loanIds).order('due_date'));
    const scheduleIds = schedule.map((row) => row.id);
    const allocations = scheduleIds.length
      ? unwrap(await supabase.from('payment_allocations').select('payment_id, schedule_id').in('schedule_id', scheduleIds))
      : [];
    const verifiedPaymentDates = new Map(
      payments.filter((payment) => payment.status === 'verified').map((payment) => [payment.id, payment.paid_on]),
    );
    const paidOnBySchedule: Record<string, string> = {};
    allocations.forEach((allocation) => {
      const date = verifiedPaymentDates.get(allocation.payment_id);
      if (date && (!paidOnBySchedule[allocation.schedule_id] || date > paidOnBySchedule[allocation.schedule_id])) {
        paidOnBySchedule[allocation.schedule_id] = date;
      }
    });
    return { loans, schedule, payments, loanNumbers, paidOnBySchedule, initialReview };
  }, [borrowerId]);
}

function HistoryMetric({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-surface px-3 py-2.5">
      <p className="text-xs text-ink-muted">{label}</p>
      <p className="mt-1 break-words text-base font-semibold tabular-nums text-forest sm:text-lg">{value}</p>
      {hint && <p className="mt-0.5 break-words text-xs text-ink-muted">{hint}</p>}
    </div>
  );
}

function buildHistoryEntries(data: CreditHistoryData): HistoryEntry[] {
  const entries: HistoryEntry[] = [];

  data.schedule.forEach((row) => {
    const loanNo = data.loanNumbers[row.loan_id] ?? 'Loan';
    const paidDate = paidOn(row, data);
    const base = {
      id: `schedule-${row.id}`,
      date: paidDate ?? row.due_date,
      title: `Installment ${row.installment_no}`,
      loanNo,
      amount: row.total_due ?? row.principal_due + row.interest_due,
      detail: `Paid ${formatPHP(row.amount_paid ?? 0)} · Remaining ${formatPHP(row.balance_due ?? 0)}`,
      loanId: row.loan_id,
    };

    if (row.status === 'paid') {
      const paidLate = !!paidDate && paidDate > row.due_date;
      entries.push({
        ...base,
        status: paidLate ? 'late_overdue' : 'paid_on_time',
        label: paidLate ? 'Paid late' : undefined,
        detail: `Paid ${formatPHP(row.amount_paid ?? 0)} · Due ${formatDate(row.due_date)}`,
      });
    } else if (row.status === 'partial') {
      entries.push({
        ...base,
        status: 'partial',
        detail: `${isPastDue(row.due_date) ? 'Overdue · ' : ''}Due ${formatDate(row.due_date)} · Remaining ${formatPHP(row.balance_due ?? 0)}`,
      });
    } else if (row.status === 'overdue' || isPastDue(row.due_date)) {
      entries.push({ ...base, status: 'late_overdue', detail: `Due ${formatDate(row.due_date)} · Remaining ${formatPHP(row.balance_due ?? 0)}` });
    }
  });

  data.payments.forEach((payment) => {
    if (payment.status !== 'pending' && payment.status !== 'rejected') return;
    entries.push({
      id: `payment-${payment.id}`,
      status: payment.status === 'pending' ? 'pending_verification' : 'rejected',
      date: payment.paid_on || paidDateInManila(payment.created_at),
      title: `Payment ${payment.payment_no}`,
      loanNo: data.loanNumbers[payment.loan_id] ?? 'Loan',
      amount: payment.amount,
      detail: `Reference ${payment.reference_number}`,
      note: payment.status === 'rejected' ? payment.rejection_reason?.trim() || 'The reviewer did not leave a reason.' : undefined,
      loanId: payment.loan_id,
    });
  });

  return entries.sort((a, b) => b.date.localeCompare(a.date));
}

export default function CreditHistory({ borrowerId, compact = false }: { borrowerId: string; compact?: boolean }) {
  const { data, loading, error, reload } = useCreditHistory(borrowerId);
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [search, setSearch] = useState('');

  if (loading && !data) {
    return compact ? (
      <Card>
        <Display as="h2" className="text-lg">Credit history</Display>
        <p className="mt-2 text-sm text-ink-muted">Loading your repayment record…</p>
      </Card>
    ) : <PageLoader label="Loading credit history…" />;
  }
  if (error && !data) return <ErrorState compact={compact} title="Credit history unavailable" message={error} onRetry={reload} />;
  if (!data) return <ErrorState compact={compact} title="Credit history unavailable" message="Your repayment record could not be loaded." onRetry={reload} />;

  const entries = buildHistoryEntries(data);
  const visibleEntries = entries.filter((entry) => {
    const term = search.trim().toLowerCase();
    return (filter === 'all' || entry.status === filter) &&
      (!term || `${entry.title} ${entry.loanNo} ${entry.detail ?? ''} ${entry.note ?? ''}`.toLowerCase().includes(term));
  });
  const onTimeCount = data.schedule.filter((row) => {
    const datePaid = paidOn(row, data);
    return row.status === 'paid' && datePaid !== null && datePaid <= row.due_date;
  }).length;
  const lateCount = data.schedule.filter((row) => {
    const datePaid = paidOn(row, data);
    return (row.status === 'paid' && datePaid !== null && datePaid > row.due_date) ||
      (row.status !== 'paid' && (row.status === 'overdue' || isPastDue(row.due_date)));
  }).length;
  const activeCount = data.loans.filter((loan) => OPEN_LOAN_STATUSES.includes(loan.status)).length;
  const completedCount = data.loans.length - activeCount;
  const totalRepaid = sumMoney(data.loans.map((loan) => loan.total_paid));
  const pendingCount = data.payments.filter((payment) => payment.status === 'pending').length;
  const latestRepayment = data.schedule
    .filter((row) => row.status === 'paid')
    .sort((a, b) => (paidOn(b, data) ?? '').localeCompare(paidOn(a, data) ?? ''))[0];
  const latestRepaymentDate = latestRepayment ? paidOn(latestRepayment, data) : null;
  const standingTitle = data.loans.length === 0
    ? data.initialReview ? 'Your first application is under review' : 'Your credit record is just getting started'
    : data.schedule.length === 0 ? 'No installments recorded yet'
    : lateCount > 0 ? 'Some installments need attention' : 'Your repayments are on track';
  const standingDescription = data.loans.length === 0
    ? 'Your repayment history will appear here after your first loan is approved. An application under review is not yet a loan.'
    : data.schedule.length === 0
    ? 'Installment and repayment details will appear here when available.'
    : lateCount > 0
    ? `You have paid ${onTimeCount} installment${onTimeCount === 1 ? '' : 's'} on time; ${lateCount} installment${lateCount === 1 ? '' : 's'} are late or overdue. Paying overdue amounts helps bring your schedule up to date.`
    : `You have ${onTimeCount} on-time installment${onTimeCount === 1 ? '' : 's'} and no late or overdue installments. Consistent on-time repayments help demonstrate reliable repayment behavior.`;
  const summaryMetrics = (
    <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4">
      <HistoryMetric label="On-time installments" value={onTimeCount} />
      <HistoryMetric label="Total repaid" value={formatPHP(totalRepaid)} />
      <HistoryMetric label="Active / completed loans" value={`${activeCount} / ${completedCount}`} hint="Active / completed" />
      <HistoryMetric
        label="Latest repayment"
        value={latestRepaymentDate ? formatDate(latestRepaymentDate) : '—'}
        hint={latestRepayment ? `${data.loanNumbers[latestRepayment.loan_id] ?? 'Loan'} · Installment ${latestRepayment.installment_no}` : 'No verified repayment yet'}
      />
    </div>
  );

  if (compact) {
    return (
      <Card className="min-w-0">
        {error && <Alert tone="warning" className="mb-3">Showing your last loaded repayment record. <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={reload}>Try again</button></Alert>}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <Display as="h2" className="text-lg">Credit history</Display>
            <p className={`mt-1 text-sm font-semibold ${lateCount > 0 ? 'text-danger' : 'text-forest'}`}>{standingTitle}</p>
            <p className="mt-1 break-words text-sm text-ink-muted">{standingDescription}</p>
          </div>
          <Link to="/app/loans?tab=history" className={buttonClass('secondary')}>View repayment history</Link>
        </div>
        <div className="mt-4">{summaryMetrics}</div>
      </Card>
    );
  }

  return (
    <div className="min-w-0 space-y-4 overflow-x-hidden">
      {error && (
        <Alert tone="warning" title="Showing your last loaded repayment record">
          {error}{' '}
          <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={reload}>Try again</button>
        </Alert>
      )}

      <Card className="min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <Display as="h2" className="text-xl">Your repayment standing</Display>
            <p className={`mt-2 font-semibold ${lateCount > 0 ? 'text-danger' : 'text-forest'}`}>{standingTitle}</p>
            <p className="mt-1 max-w-3xl break-words text-sm text-ink-muted">{standingDescription}</p>
            {pendingCount > 0 && (
              <p className="mt-2 break-words text-sm text-ink-muted">
                {pendingCount} payment{pendingCount === 1 ? ' is' : 's are'} waiting for staff verification. These do not count as repaid until confirmed.
              </p>
            )}
          </div>
          {data.loans.length === 0 && (
            <Link to={data.initialReview ? '/app/applications' : '/app/products'} className={buttonClass('primary')}>
              {data.initialReview ? 'View my applications' : 'Apply for a loan'}
            </Link>
          )}
        </div>
        <div className="mt-4">{summaryMetrics}</div>
      </Card>

      <section aria-label="Repayment status explanations" className="grid min-w-0 gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {([
          ['paid_on_time', 'Verified by the due date.'],
          ['late_overdue', 'The due date passed before the installment was fully paid.'],
          ['partial', 'Some of the installment is paid; a balance remains.'],
          ['pending_verification', 'Staff are checking the receipt; it is not counted as repaid yet.'],
          ['rejected', 'The payment was not accepted. Read the reviewer note and correct it before resubmitting.'],
        ] as const).map(([status, explanation]) => (
          <div key={status} className="min-w-0 rounded-xl border border-line bg-surface px-3 py-2.5">
            <p className={`text-sm font-semibold ${STATUS_PRESENTATION[status].text}`}>{STATUS_PRESENTATION[status].label}</p>
            <p className="mt-1 break-words text-xs text-ink-muted">{explanation}</p>
          </div>
        ))}
      </section>

      <Card className="min-w-0 !p-4 sm:!p-5">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <Display as="h3" className="text-lg">Repayment history</Display>
            <p className="mt-1 text-sm text-ink-muted">Installment results and submitted payments, newest first.</p>
          </div>
          <Link to="/app/payments" className={buttonClass('secondary')}>All payments &amp; receipts</Link>
        </div>

        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Field label="Search repayment history" htmlFor="credit-history-search">
            <TextInput id="credit-history-search" type="search" placeholder="Loan, payment or reference" value={search} onChange={(event) => setSearch(event.target.value)} />
          </Field>
          <Field label="Filter by status" htmlFor="credit-history-filter">
            <Select id="credit-history-filter" value={filter} onChange={(event) => setFilter(event.target.value as HistoryFilter)}>
              {HISTORY_FILTERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          </Field>
        </div>

        {entries.length === 0 ? (
          <EmptyState
            title="No repayment activity yet"
            action={data.loans.length > 0
              ? <Link to="/app/loans" className={buttonClass('secondary')}>View my loans</Link>
              : <Link to="/app/products" className={buttonClass('primary')}>Apply for a loan</Link>}
          >
            Verified installments and submitted payments will appear here.
          </EmptyState>
        ) : visibleEntries.length === 0 ? (
          <EmptyState title="No repayment entries match this filter" action={<button type="button" className={buttonClass('secondary')} onClick={() => { setSearch(''); setFilter('all'); }}>Reset filters</button>}>
            Choose another status or search term.
          </EmptyState>
        ) : (
          <ol className="mt-4 min-w-0 space-y-2">
            {visibleEntries.map((entry) => {
              const status = STATUS_PRESENTATION[entry.status];
              return (
                <li key={entry.id} className="min-w-0 rounded-xl border border-line bg-surface p-3 sm:p-4">
                  <div className="flex min-w-0 flex-col gap-2 min-[480px]:flex-row min-[480px]:items-start min-[480px]:justify-between">
                    <div className="flex min-w-0 gap-2.5">
                      <span aria-hidden="true" className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${status.dot}`} />
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-ink">{entry.title}</p>
                        <p className="mt-0.5 break-words text-xs text-ink-muted">
                          {entry.loanNo} · {formatDate(entry.date)}
                        </p>
                        {entry.detail && <p className="mt-1 break-all text-xs text-ink-muted">{entry.detail}</p>}
                      </div>
                    </div>
                    <div className="min-w-0 pl-5 min-[480px]:pl-0 min-[480px]:text-right">
                      <p className="break-all text-base font-semibold tabular-nums text-forest">{formatPHP(entry.amount)}</p>
                      <p className={`text-xs font-semibold ${status.text}`}>{entry.label ?? status.label}</p>
                    </div>
                  </div>
                  {entry.note && (
                    <p className="mt-2 break-words rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                      Reviewer note: {entry.note}
                    </p>
                  )}
                  {entry.status === 'rejected' && entry.loanId && (
                    <Link to={`/app/payments/new?loanId=${encodeURIComponent(entry.loanId)}`} className={buttonClass('secondary', 'mt-3')}>
                      Correct and resubmit payment
                    </Link>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </Card>
    </div>
  );
}
