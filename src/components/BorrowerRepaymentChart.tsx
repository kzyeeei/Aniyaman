import { Link } from 'react-router-dom';
import { Card, Display, EmptyState, ProgressBar, Stat } from './ui';
import type { Loan, ScheduleRow } from '../types/domain';
import { remainingBalance } from '../utils/amortization';
import { isPastDue } from '../utils/dates';
import { formatPHP, percentOf, sumMoney } from '../utils/money';

export default function BorrowerRepaymentChart({ loans, unpaidSchedule }: { loans: Loan[]; unpaidSchedule: ScheduleRow[] }) {
  const principal = sumMoney(loans.map((loan) => loan.principal));
  const paid = sumMoney(loans.map((loan) => loan.total_paid));
  const remaining = sumMoney(loans.map((loan) => remainingBalance(loan)));
  const progress = percentOf(paid, paid.plus(remaining));
  const overdueRows = unpaidSchedule.filter((row) => row.status === 'overdue' || isPastDue(row.due_date));
  const overdueBalance = sumMoney(overdueRows.map((row) => row.balance_due));

  return (
    <Card>
      <Link to="/app/loans" aria-label="View my loans and repayment schedules" className="group block min-w-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div>
          <Display as="h2" className="text-lg group-hover:underline">Repayment progress</Display>
          <p className="mt-1 break-words text-sm text-ink-muted">Based on your recorded loans and repayment schedules.</p>
        </div>
        <p className="min-w-0 max-w-full break-words text-sm font-semibold tabular-nums text-ink">{overdueRows.length} past-due installment{overdueRows.length === 1 ? '' : 's'}</p>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="Total principal" value={formatPHP(principal)} wrap />
        <Stat label="Total repaid" value={formatPHP(paid)} wrap />
        <Stat label="Remaining balance" value={formatPHP(remaining)} wrap />
      </div>

      {loans.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="No loan progress to chart">Your recorded totals are ₱0.00. Repayment progress will appear after a loan is issued.</EmptyState>
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm">
            <span className="min-w-0 break-words text-ink-muted">Paid toward total recorded balances</span>
            <span className="font-semibold tabular-nums text-forest">{progress}%</span>
          </div>
          <ProgressBar percent={progress} label={`Total repayment progress: ${progress}%`} />
          <div className="flex min-w-0 flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-ink-muted">
            <span className="min-w-0 break-words tabular-nums">Repaid {formatPHP(paid)}</span>
            <span className="min-w-0 break-words tabular-nums">Remaining {formatPHP(remaining)}</span>
          </div>
        </div>
      )}

      <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-sm">
        <span className="text-ink-muted">Past-due balance</span>
        <span className="font-semibold tabular-nums text-ink">{formatPHP(overdueBalance)}</span>
      </div>
      </Link>
    </Card>
  );
}
