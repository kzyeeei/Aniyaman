import { Alert, Badge, Card, EmptyState } from './ui';
import { useQuery } from '../hooks/useQuery';
import { supabase } from '../lib/supabase';
import {
  LOAN_STATUS_LABELS,
  LOAN_STATUS_TONE,
  type Loan,
  type PaymentAllocation,
  type ScheduleRow,
} from '../types/domain';
import { formatDate, isPastDue } from '../utils/dates';
import { unwrap } from '../utils/errors';
import { formatPHP, sumMoney } from '../utils/money';

interface CreditStandingData {
  loans: Loan[];
  schedule: ScheduleRow[];
  paidOnBySchedule: Record<string, string>;
}

function useBorrowerCreditStanding(borrowerId: string) {
  return useQuery(async (): Promise<CreditStandingData> => {
    const loans = unwrap(await supabase
      .from('loans')
      .select('*')
      .eq('borrower_id', borrowerId)
      .order('created_at', { ascending: false }));
    if (loans.length === 0) return { loans, schedule: [], paidOnBySchedule: {} };

    const schedule = unwrap(await supabase
      .from('repayment_schedule')
      .select('*')
      .in('loan_id', loans.map((loan) => loan.id))
      .order('due_date'));
    if (schedule.length === 0) return { loans, schedule, paidOnBySchedule: {} };

    const allocations: Pick<PaymentAllocation, 'payment_id' | 'schedule_id'>[] = unwrap(await supabase
      .from('payment_allocations')
      .select('payment_id, schedule_id')
      .in('schedule_id', schedule.map((row) => row.id)));
    const paymentIds = [...new Set(allocations.map((allocation) => allocation.payment_id))];
    const payments = paymentIds.length
      ? unwrap(await supabase.from('payments').select('id, paid_on').in('id', paymentIds).eq('status', 'verified'))
      : [];
    const paidOnByPayment = new Map(payments.map((payment) => [payment.id, payment.paid_on]));
    const paidOnBySchedule: Record<string, string> = {};
    for (const allocation of allocations) {
      const paidOn = paidOnByPayment.get(allocation.payment_id);
      if (paidOn && (!paidOnBySchedule[allocation.schedule_id] || paidOn > paidOnBySchedule[allocation.schedule_id])) {
        paidOnBySchedule[allocation.schedule_id] = paidOn;
      }
    }

    return { loans, schedule, paidOnBySchedule };
  }, [borrowerId]);
}

export default function BorrowerCreditStanding({ borrowerId }: { borrowerId: string }) {
  const { data, loading, error } = useBorrowerCreditStanding(borrowerId);

  if (loading) return <Card><p className="text-sm text-ink-muted" role="status">Loading borrower credit history…</p></Card>;
  if (error) return <Alert tone="error" title="Credit history unavailable">{error}</Alert>;
  if (!data) return <Alert tone="error">Credit history is not available.</Alert>;

  if (data.loans.length === 0) {
    return (
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-forest">Borrower credit standing</h3>
          <Badge tone="amber">Credit History Review</Badge>
        </div>
        <p className="mt-2 text-sm text-ink-muted">No prior platform loans or repayment records are on file. Review the initial credit profile and eligibility before approval.</p>
      </Card>
    );
  }

  const borrowed = sumMoney(data.loans.map((loan) => loan.principal));
  const paid = sumMoney(data.loans.map((loan) => loan.total_paid));
  const remaining = sumMoney(data.loans.map((loan) => loan.outstanding_balance));
  const onTimeCount = data.schedule.filter((row) => {
    const paidOn = data.paidOnBySchedule[row.id];
    return row.status === 'paid' && paidOn !== undefined && paidOn <= row.due_date;
  }).length;
  const lateCount = data.schedule.filter((row) => {
    const paidOn = data.paidOnBySchedule[row.id];
    return (row.status === 'paid' && paidOn !== undefined && paidOn > row.due_date) ||
      (row.status !== 'paid' && (row.status === 'overdue' || isPastDue(row.due_date)));
  }).length;
  const schedulesByLoan = new Map<string, ScheduleRow[]>();
  data.schedule.forEach((row) => {
    const rows = schedulesByLoan.get(row.loan_id) ?? [];
    rows.push(row);
    schedulesByLoan.set(row.loan_id, rows);
  });

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-forest">Borrower credit standing</h3>
        <Badge tone="green">Existing credit history</Badge>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div><p className="text-xs text-ink-muted">Loans</p><p className="text-sm font-semibold tabular-nums">{data.loans.length}</p></div>
        <div><p className="text-xs text-ink-muted">Total borrowed</p><p className="text-sm font-semibold tabular-nums">{formatPHP(borrowed)}</p></div>
        <div><p className="text-xs text-ink-muted">Total repaid</p><p className="text-sm font-semibold tabular-nums">{formatPHP(paid)}</p></div>
        <div><p className="text-xs text-ink-muted">Remaining</p><p className="text-sm font-semibold tabular-nums">{formatPHP(remaining)}</p></div>
      </div>
      <p className="mt-2 text-sm text-ink-muted">Installments: {onTimeCount} paid on time · {lateCount} late or overdue.</p>
      <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto">
        {data.loans.map((loan) => {
          const schedule = schedulesByLoan.get(loan.id) ?? [];
          const paidCount = schedule.filter((row) => row.status === 'paid').length;
          const lateCountForLoan = schedule.filter((row) => {
            const paidOn = data.paidOnBySchedule[row.id];
            return (row.status === 'paid' && paidOn !== undefined && paidOn > row.due_date) ||
              (row.status !== 'paid' && (row.status === 'overdue' || isPastDue(row.due_date)));
          }).length;
          return (
            <li key={loan.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
              <div className="min-w-0">
                <p className="break-all text-sm font-medium">{loan.loan_no}</p>
                <p className="text-xs tabular-nums text-ink-muted">
                  Principal {formatPHP(loan.principal)} · Paid {formatPHP(loan.total_paid)} · Remaining {formatPHP(loan.outstanding_balance)}
                </p>
                <p className="text-xs text-ink-muted">
                  {schedule.length ? `${paidCount} of ${schedule.length} installments paid · ${lateCountForLoan} late or overdue` : 'No repayment schedule records'}
                  {loan.disbursed_on ? ` · Disbursed ${formatDate(loan.disbursed_on)}` : ''}
                </p>
              </div>
              <Badge tone={LOAN_STATUS_TONE[loan.status]}>{LOAN_STATUS_LABELS[loan.status]}</Badge>
            </li>
          );
        })}
      </ul>
      {data.schedule.length === 0 && <div className="mt-3"><EmptyState title="No repayment schedule rows">The borrower has loan records, but no repayment schedule entries are available.</EmptyState></div>}
    </Card>
  );
}
