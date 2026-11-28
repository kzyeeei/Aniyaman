import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Icon from '../../components/Icon';
import { LoanStatementModal, PaymentReceiptModal } from '../../components/ReceiptModal';
import { Badge, Card, CopyButton, DefinitionGrid, Display, EmptyState, ErrorState, PageHeader, PageLoader, ProgressBar, Stat } from '../../components/ui';
import { buttonClass } from '../../components/ui-utils';
import { useQuery } from '../../hooks/useQuery';
import { supabase } from '../../lib/supabase';
import { LOAN_STATUS_LABELS, LOAN_STATUS_TONE, OPEN_LOAN_STATUSES, SCHEDULE_STATUS_LABELS, SCHEDULE_STATUS_TONE, type Loan, type Payment, type PaymentAllocation, type ScheduleRow, type ScheduleStatus } from '../../types/domain';
import { describeDue, formatDate, isPastDue } from '../../utils/dates';
import { unwrap, unwrapMaybe } from '../../utils/errors';
import { loanPaymentAmounts, remainingBalance } from '../../utils/amortization';
import { formatPHP, percentOf, roundMoney, toDecimal } from '../../utils/money';

/** The database flags overdue installments on its schedule; also mark any past-due unpaid row here so the page is never stale. */
function displayStatus(row: ScheduleRow): ScheduleStatus {
  if (row.status !== 'paid' && toDecimal(row.balance_due).gt(0) && isPastDue(row.due_date)) return 'overdue';
  return row.status;
}

interface LoanDetailData {
  loan: Loan;
  schedule: ScheduleRow[];
  payments: Payment[];
  allocations: PaymentAllocation[];
}

export default function LoanDetail() {
  const { id } = useParams<{ id: string }>();
  const [statementOpen, setStatementOpen] = useState(false);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const { data, loading, error, reload } = useQuery<LoanDetailData | null>(async (): Promise<LoanDetailData | null> => {
    if (!id) return null;
    const loan: Loan | null = unwrapMaybe(await supabase.from('loans').select('*').eq('id', id).maybeSingle());
    if (!loan) return null;
    const [scheduleResult, paymentResult] = await Promise.all([
      supabase.from('repayment_schedule').select('*').eq('loan_id', id).order('installment_no'),
      supabase.from('payments').select('*').eq('loan_id', id).eq('borrower_id', loan.borrower_id).eq('status', 'verified').order('created_at', { ascending: false }),
    ]);
    const schedule = unwrap(scheduleResult);
    const payments = unwrap(paymentResult);
    const allocations = payments.length
      ? unwrap(await supabase.from('payment_allocations').select('*').in('payment_id', payments.map((payment) => payment.id)))
      : [];
    return { loan, schedule, payments, allocations };
  }, [id]);

  if (loading) return <PageLoader />;
  if (error && !data) {
    return <ErrorState title="This loan could not be loaded" message={error} onRetry={reload} action={<Link to="/app/loans" className={buttonClass('ghost')}>Back to my loans</Link>} />;
  }
  if (!data) {
    return (
      <EmptyState title="Loan not found" action={<Link to="/app/loans" className={buttonClass('secondary')}>Back to my loans</Link>}>
        This loan may have been removed, or it does not belong to your account.
      </EmptyState>
    );
  }

  const { loan, schedule, payments, allocations } = data;
  const paymentById = new Map(payments.map((payment) => [payment.id, payment]));
  const allocationsByPayment = new Map<string, PaymentAllocation[]>();
  allocations.forEach((allocation) => {
    const items = allocationsByPayment.get(allocation.payment_id) ?? [];
    items.push(allocation);
    allocationsByPayment.set(allocation.payment_id, items);
  });
  const scheduleById = new Map(schedule.map((row) => [row.id, row]));
  const open = OPEN_LOAN_STATUSES.includes(loan.status);
  const paidCount = schedule.filter((r) => r.status === 'paid').length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={loan.loan_no}
        subtitle={`${paidCount} of ${schedule.length} installments paid`}
        actions={
          <>
            <Badge tone={LOAN_STATUS_TONE[loan.status]}>{LOAN_STATUS_LABELS[loan.status]}</Badge>
            <CopyButton value={loan.loan_no} label="loan ID" />
            <button type="button" onClick={() => setStatementOpen(true)} className={buttonClass('secondary')}><Icon name="printer" className="h-4 w-4" />Statement of account</button>
            {open && <Link to={`/app/payments/new?loanId=${loan.id}`} className={buttonClass('primary')}>Make a payment</Link>}
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Outstanding balance" value={formatPHP(remainingBalance(loan))} hint={`Principal left ${formatPHP(loan.outstanding_principal)}`} />
        <Stat label="Monthly installment" value={formatPHP(roundMoney(loan.installment_amount))} hint={open ? `Full payment ${formatPHP(loanPaymentAmounts(loan).full)}` : undefined} />
        <Stat label="Next due" value={formatDate(loan.next_due_date)} hint={open ? describeDue(loan.next_due_date) : undefined} />
        <Stat label="Total paid" value={formatPHP(loan.total_paid)} hint={`of ${formatPHP(loan.total_payable)}`} />
      </div>

      <Card>
        <ProgressBar percent={percentOf(loan.total_paid, loan.total_payable)} label="Share of loan repaid" />
        <div className="mt-5">
          <DefinitionGrid
            items={[
              { label: 'Principal', value: formatPHP(loan.principal) },
              { label: 'Interest rate', value: `${loan.annual_interest_rate}% per year` },
              { label: 'Term', value: `${loan.term_months} months` },
              { label: 'Total interest', value: formatPHP(loan.total_interest) },
              { label: 'Total payable', value: formatPHP(loan.total_payable) },
              { label: 'Disbursed', value: formatDate(loan.disbursed_on) },
              { label: 'First due date', value: formatDate(loan.first_due_date) },
              { label: 'Maturity date', value: formatDate(loan.maturity_date) },
            ]}
          />
        </div>
      </Card>

      <Card className="!p-0">
        <div className="px-5 pt-5 sm:px-6"><Display as="h2" className="text-lg">Repayment schedule</Display></div>
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-canvas text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">#</th>
                <th className="px-4 py-2.5 font-medium">Due date</th>
                <th className="px-4 py-2.5 text-right font-medium">Principal</th>
                <th className="px-4 py-2.5 text-right font-medium">Interest</th>
                <th className="px-4 py-2.5 text-right font-medium">Total due</th>
                <th className="px-4 py-2.5 text-right font-medium">Paid</th>
                <th className="px-4 py-2.5 text-right font-medium">Balance</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {schedule.map((r) => {
                const status = displayStatus(r);
                return (
                  <tr key={r.id} className={status === 'overdue' ? 'bg-red-50/60' : undefined}>
                    <td className="px-4 py-2.5">{r.installment_no}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {formatDate(r.due_date)}
                      {status !== 'paid' && <span className="block text-xs text-ink-muted">{describeDue(r.due_date)}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right">{formatPHP(r.principal_due)}</td>
                    <td className="px-4 py-2.5 text-right">{formatPHP(r.interest_due)}</td>
                    <td className="px-4 py-2.5 text-right font-medium">{formatPHP(r.total_due)}</td>
                    <td className="px-4 py-2.5 text-right">{formatPHP(r.amount_paid)}</td>
                    <td className="px-4 py-2.5 text-right">{formatPHP(r.balance_due)}</td>
                    <td className="px-4 py-2.5"><Badge tone={SCHEDULE_STATUS_TONE[status]}>{SCHEDULE_STATUS_LABELS[status]}</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <Display as="h2" className="mb-3 text-lg">Verified payment allocations</Display>
        {payments.length === 0 ? (
          <p className="text-sm text-ink-muted">Verified payments and their installment breakdowns will appear here.</p>
        ) : allocations.length === 0 ? (
          <p className="text-sm text-ink-muted">No allocation details are available for the verified payments yet.</p>
        ) : (
          <ul className="space-y-3">
            {[...allocationsByPayment.entries()].map(([paymentId, items]) => {
              const payment: Payment | undefined = paymentById.get(paymentId);
              return (
                <li key={paymentId} className="rounded-lg border border-line p-3 sm:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-all text-sm font-semibold text-ink">{payment?.payment_no ?? 'Verified payment'}</p>
                      <p className="text-xs text-ink-muted">Paid {formatDate(payment?.paid_on)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <p className="font-semibold tabular-nums">{formatPHP(payment?.amount)}</p>
                      <button type="button" onClick={() => setReceiptId(paymentId)} className={buttonClass('ghost', '!px-2 text-xs')}>Receipt</button>
                    </div>
                  </div>
                  <ul className="mt-3 space-y-2 border-t border-line pt-3">
                    {items.map((allocation) => {
                      const row = scheduleById.get(allocation.schedule_id);
                      return (
                        <li key={allocation.id} className="flex flex-wrap justify-between gap-2 text-sm">
                          <span>Installment #{row?.installment_no ?? '—'} · due {formatDate(row?.due_date)}</span>
                          <span className="text-right tabular-nums">
                            {formatPHP(allocation.amount_applied)}
                            <span className="block text-xs text-ink-muted">
                              Principal {formatPHP(allocation.principal_applied)} · interest {formatPHP(allocation.interest_applied)}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <LoanStatementModal loan={statementOpen ? loan : null} schedule={schedule} payments={payments} onClose={() => setStatementOpen(false)} />
      <PaymentReceiptModal
        data={receiptId && paymentById.get(receiptId) ? { payment: paymentById.get(receiptId)!, loan, allocations: (allocationsByPayment.get(receiptId) ?? []).map((allocation) => ({ allocation, schedule: scheduleById.get(allocation.schedule_id) })) } : null}
        onClose={() => setReceiptId(null)}
      />
    </div>
  );
}
