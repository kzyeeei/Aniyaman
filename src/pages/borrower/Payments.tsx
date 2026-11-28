import { useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, PageHeader, PageLoader, Select, Stat, TextInput, FilterBar } from '../../components/ui';
import { buttonClass, cx } from '../../components/ui-utils';
import Icon from '../../components/Icon';
import { MethodBadge, MethodLabel } from '../../components/PaymentMethod';
import { PaymentReceiptModal, type PaymentReceiptData } from '../../components/ReceiptModal';
import { useAuth } from '../../context/AuthContext';
import { useQuery } from '../../hooks/useQuery';
import { STORAGE_BUCKETS, openStoredFile, supabase } from '../../lib/supabase';
import {
  PAYMENT_CHANNEL_LABELS, PAYMENT_STATUS_LABELS, PAYMENT_STATUS_TONE, type Payment, type PaymentAllocation, type PaymentStatus, type ScheduleRow,
} from '../../types/domain';
import { formatDate, formatDateTime } from '../../utils/dates';
import { getErrorMessage, unwrap } from '../../utils/errors';
import { formatPHP, sumMoney } from '../../utils/money';

type Filter = 'all' | PaymentStatus;
type SortOrder = 'newest' | 'oldest' | 'amount';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Awaiting verification' },
  { value: 'verified', label: 'Verified' },
  { value: 'rejected', label: 'Rejected' },
];

interface AllocationRow {
  allocation: PaymentAllocation;
  schedule: ScheduleRow | undefined;
}

function PaymentDetails({ payment, onReceipt }: { payment: Payment; onReceipt: (rows: AllocationRow[]) => void }) {
  const [error, setError] = useState<string | null>(null);
  const allocQ = useQuery(async (): Promise<AllocationRow[]> => {
    if (payment.status !== 'verified') return [];
    const allocations = unwrap(await supabase.from('payment_allocations').select('*').eq('payment_id', payment.id));
    if (allocations.length === 0) return [];
    const schedule = unwrap(await supabase.from('repayment_schedule').select('*').in('id', allocations.map((a) => a.schedule_id)));
    return allocations
      .map((allocation) => ({ allocation, schedule: schedule.find((s) => s.id === allocation.schedule_id) }))
      .sort((a, b) => (a.schedule?.installment_no ?? 0) - (b.schedule?.installment_no ?? 0));
  }, [payment.id, payment.status]);

  async function viewProof() {
    if (!payment.proof_path) return;
    try {
      await openStoredFile(STORAGE_BUCKETS.paymentProofs, payment.proof_path);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  return (
    <div className="space-y-3 bg-canvas px-4 py-4 text-sm">
      {error && <Alert tone="error">{error}</Alert>}
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-3">
        <div><dt className="text-xs text-ink-muted">Channel</dt><dd><MethodLabel channel={payment.channel} provider={payment.provider} /></dd></div>
        <div><dt className="text-xs text-ink-muted">Reference number</dt><dd className="break-all">{payment.reference_number}</dd></div>
        <div><dt className="text-xs text-ink-muted">Submitted</dt><dd>{formatDateTime(payment.created_at)}</dd></div>
        {payment.verified_at && payment.status !== 'pending' && (
          <div><dt className="text-xs text-ink-muted">{payment.status === 'rejected' ? 'Reviewed' : 'Verified'}</dt><dd>{formatDateTime(payment.verified_at)}</dd></div>
        )}
      </dl>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {payment.proof_path && (
          <button type="button" onClick={() => void viewProof()} className="inline-flex min-h-11 items-center font-semibold text-forest hover:underline">View proof of payment</button>
        )}
        <button
          type="button"
          disabled={allocQ.loading || !!allocQ.error}
          onClick={() => onReceipt(allocQ.data ?? [])}
          className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-forest hover:underline disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Icon name="download" className="h-4 w-4" />{allocQ.loading ? 'Loading receipt details…' : 'View / download receipt'}
        </button>
        {allocQ.error && (
          <Button variant="ghost" className="!px-2 text-sm" onClick={allocQ.reload}>
            Retry loading receipt details
          </Button>
        )}
      </div>
      {payment.status === 'pending' && <p className="text-ink-muted">Our staff will check this payment against your receipt. Your balance updates once it is verified.</p>}
      {payment.status === 'rejected' && (
        <Alert tone="error" title="Payment not accepted — here is what to fix">
          <p className="font-medium">Reviewer remarks:</p>
          <p className="mt-0.5 whitespace-pre-wrap break-words">{payment.rejection_reason?.trim() || 'The reviewer did not leave remarks. Please check your receipt, amount and reference number, or contact us for help.'}</p>
          <p className="mt-2">Your balance was not changed. Fix the details above and submit the payment again — a rejected reference number can be reused.</p>
          <Link to={`/app/payments/new?loanId=${payment.loan_id}`} className={buttonClass('secondary', 'mt-3')}>Submit a corrected payment</Link>
        </Alert>
      )}
      {payment.status === 'verified' && (
        <div>
          <p className="mb-1 font-medium text-ink">How this payment was applied</p>
          {allocQ.loading && <p className="text-ink-muted">Loading…</p>}
          {allocQ.error && <Alert tone="error" title="Allocation details could not be loaded">{allocQ.error}</Alert>}
          {allocQ.data && allocQ.data.length === 0 && !allocQ.loading && <p className="text-ink-muted">No allocation details yet.</p>}
          {allocQ.data && allocQ.data.length > 0 && (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left tabular-nums">
                <thead className="text-xs text-ink-muted">
                  <tr><th className="py-1 pr-4 font-medium">Installment</th><th className="py-1 pr-4 font-medium">Due date</th><th className="py-1 pr-4 text-right font-medium">Principal</th><th className="py-1 pr-4 text-right font-medium">Interest</th><th className="py-1 text-right font-medium">Total</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {allocQ.data.map(({ allocation: a, schedule: s }) => (
                    <tr key={a.id}>
                      <td className="py-1 pr-4">#{s?.installment_no ?? '—'}</td>
                      <td className="py-1 pr-4">{formatDate(s?.due_date)}</td>
                      <td className="py-1 pr-4 text-right">{formatPHP(a.principal_applied)}</td>
                      <td className="py-1 pr-4 text-right">{formatPHP(a.interest_applied)}</td>
                      <td className="py-1 text-right font-medium">{formatPHP(a.amount_applied)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function Payments() {
  const { user } = useAuth();
  const uid = user?.id;
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const submitted = (location.state as { submitted?: string } | null)?.submitted;
  const [filter, setFilter] = useState<Filter>(() =>
    FILTERS.find((item) => item.value === searchParams.get('status'))?.value ?? 'all');
  const [sort, setSort] = useState<SortOrder>('newest');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<PaymentReceiptData | null>(null);

  const { data, loading, error, reload } = useQuery(async () => {
    if (!uid) return { payments: [], loans: [] };
    const [payments, loans] = await Promise.all([
      supabase.from('payments').select('*').eq('borrower_id', uid).order('created_at', { ascending: false }),
      supabase.from('loans').select('*').eq('borrower_id', uid),
    ]);
    return { payments: unwrap(payments), loans: unwrap(loans) };
  }, [uid]);
  const payments = useMemo(() => data?.payments ?? [], [data?.payments]);
  const notificationPaymentId = searchParams.get('payment');
  const loanNo = new Map((data?.loans ?? []).map((l) => [l.id, l.loan_no]));
  const visible = (() => {
    const term = search.trim().toLowerCase();
    return payments
      .filter((payment) => {
        const matchesSearch = !term || `${payment.payment_no} ${payment.reference_number} ${loanNo.get(payment.loan_id) ?? ''} ${PAYMENT_CHANNEL_LABELS[payment.channel]} ${payment.provider ?? ''}`.toLowerCase().includes(term);
        return matchesSearch && (filter === 'all' || payment.status === filter);
      })
      .sort((a, b) => {
        if (sort === 'amount') return b.amount - a.amount;
        const order = a.created_at.localeCompare(b.created_at);
        return sort === 'newest' ? -order : order;
      });
  })();

  if (loading && !data) return <PageLoader />;
  if (error && !data) return <ErrorState title="Your payments could not be loaded" message={error} onRetry={reload} />;

  const rejectedCount = payments.filter((p) => p.status === 'rejected').length;
  const verifiedTotal = sumMoney(payments.filter((p) => p.status === 'verified').map((p) => p.amount));
  const pendingTotal = sumMoney(payments.filter((p) => p.status === 'pending').map((p) => p.amount));

  function togglePayment(paymentId: string) {
    if (notificationPaymentId) {
      const next = new URLSearchParams(searchParams);
      next.delete('payment');
      setSearchParams(next, { replace: true });
    }
    setOpenId((current) => (notificationPaymentId ?? current) === paymentId ? null : paymentId);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments"
        subtitle="Every payment you have submitted and where it stands."
        actions={<Link to="/app/payments/new" className={buttonClass('primary')}>Submit a payment</Link>}
      />
      {error && data && (
        <Alert tone="warning" title="Showing your last loaded payments">
          {error}{' '}
          <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={reload}>Try again</button>
        </Alert>
      )}
      {submitted && <Alert tone="success" title="Payment submitted">Reference {submitted} is awaiting verification by our staff.</Alert>}
      {rejectedCount > 0 && filter !== 'rejected' && (
        <Alert tone="error" title={`${rejectedCount} payment${rejectedCount === 1 ? ' was' : 's were'} not accepted`}>
          Open a rejected payment to read the reviewer's remarks and see what to fix.{' '}
          <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={() => setFilter('rejected')}>Show rejected payments</button>
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          label="Verified payments"
          value={formatPHP(verifiedTotal)}
          onClick={() => setFilter('verified')}
          ariaLabel="Show verified payments"
          ariaPressed={filter === 'verified'}
          wrap
        />
        <Stat
          label="Awaiting verification"
          value={formatPHP(pendingTotal)}
          onClick={() => setFilter('pending')}
          ariaLabel="Show payments awaiting verification"
          ariaPressed={filter === 'pending'}
          wrap
        />
        <Stat
          label="Payments submitted"
          value={payments.length}
          onClick={() => setFilter('all')}
          ariaLabel="Show all submitted payments"
          ariaPressed={filter === 'all'}
          wrap
        />
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter payments by status">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setFilter(f.value)}
            aria-pressed={filter === f.value}
            className={cx('min-h-11 rounded-full border px-3 text-sm font-medium transition', filter === f.value ? 'border-forest bg-forest text-white' : 'border-line bg-surface text-ink hover:bg-canvas')}
          >
            {f.label}
          </button>
        ))}
      </div>
      <FilterBar columns={2}>
          <Field label="Search payments" htmlFor="payments-search">
            <TextInput id="payments-search" type="search" placeholder="Payment or reference number" value={search} onChange={(event) => setSearch(event.target.value)} />
          </Field>
          <Field label="Sort by" htmlFor="payments-sort">
            <Select id="payments-sort" value={sort} onChange={(event) => setSort(event.target.value as SortOrder)}>
              <option value="newest">Most recent</option>
              <option value="oldest">Oldest</option>
              <option value="amount">Highest amount</option>
            </Select>
          </Field>
      </FilterBar>

      {payments.length === 0 ? (
        <EmptyState title="No payments yet" action={<Link to="/app/payments/new" className={buttonClass('primary')}>Submit a payment</Link>}>
          After you pay through your bank, e-wallet or a payment center, record it here with the receipt.
        </EmptyState>
      ) : visible.length === 0 ? (
        <EmptyState title="No payments match this filter" action={<button type="button" className={buttonClass('secondary')} onClick={() => { setSearch(''); setFilter('all'); setSort('newest'); }}>Reset filters</button>} />
      ) : (
        <Card className="!p-0 overflow-hidden">
          <ul className="divide-y divide-line">
            {visible.map((p) => {
              const open = notificationPaymentId ? notificationPaymentId === p.id : openId === p.id;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => togglePayment(p.id)}
                    aria-expanded={open}
                    className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left hover:bg-canvas"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <MethodBadge channel={p.channel} provider={p.provider} size="md" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold tabular-nums text-ink">{formatPHP(p.amount)}</p>
                        <p className="break-words text-xs text-ink-muted">{p.payment_no} · {PAYMENT_CHANNEL_LABELS[p.channel]}{p.provider ? ` · ${p.provider}` : ''} · {loanNo.get(p.loan_id) ?? 'Loan'} · paid {formatDate(p.paid_on)}</p>
                        {p.status === 'rejected' && (
                          <p className="mt-1 line-clamp-2 break-words text-xs font-medium text-red-700">Reviewer remarks: {p.rejection_reason?.trim() || 'No remarks left — open for help.'}</p>
                        )}
                      </div>
                    </div>
                    <Badge tone={PAYMENT_STATUS_TONE[p.status]}>{PAYMENT_STATUS_LABELS[p.status]}</Badge>
                  </button>
                  {open && (
                    <PaymentDetails
                      payment={p}
                      onReceipt={(rows) => setReceipt({ payment: p, loan: (data?.loans ?? []).find((l) => l.id === p.loan_id), allocations: rows })}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <PaymentReceiptModal data={receipt} onClose={() => setReceipt(null)} />
    </div>
  );
}
