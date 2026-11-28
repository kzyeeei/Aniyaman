import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Badge, Card, Display, EmptyState, PageLoader, Stat } from './ui';
import { useQuery } from '../hooks/useQuery';
import { supabase } from '../lib/supabase';
import {
  LOAN_STATUS_LABELS,
  LOAN_STATUS_TONE,
  type AdminDashboardAnalytics,
  type AdminPortfolioAccount,
  type AdminPortfolioMonitoring,
  type Tone,
} from '../types/domain';
import { formatDate } from '../utils/dates';
import { unwrap } from '../utils/errors';
import { formatPHP } from '../utils/money';

interface ChartItem {
  id?: string;
  label: string;
  count: number;
  amount?: number;
  tone: Tone;
}

const BAR_TONES: Record<Tone, string> = {
  green: 'bg-crop',
  amber: 'bg-gold',
  red: 'bg-danger',
  blue: 'bg-blue-600',
  gray: 'bg-ink-muted',
};

function CountChart({ title, items, total, emptyTitle, emptyText, description, selectedItem, onItemClick }: {
  title: string;
  items: ChartItem[];
  total: number;
  emptyTitle: string;
  emptyText: string;
  description?: string;
  selectedItem?: string;
  onItemClick?: (item: ChartItem) => void;
}) {
  const maxCount = items.reduce((max, item) => Math.max(max, item.count), 0);

  return (
    <Card>
      <Display as="h2" className="text-lg">{title}</Display>
      {description && <p className="mt-1 text-xs text-ink-muted">{description}</p>}
      {total === 0 && <div className="mt-3"><EmptyState title={emptyTitle}>{emptyText}</EmptyState></div>}
      <ul className="mt-4 space-y-3">
          {items.map((item) => (
            <li key={item.label} className="min-w-0">
              {onItemClick ? (
                <button
                  type="button"
                  aria-pressed={selectedItem === item.id}
                  onClick={() => onItemClick(item)}
                  className={`w-full rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop ${selectedItem === item.id ? 'bg-forest-soft ring-1 ring-crop/30' : 'hover:bg-canvas'}`}
                >
                  <div className="p-2">
                    <ChartItemLabel item={item} />
                    <ChartItemBar item={item} maxCount={maxCount} />
                  </div>
                </button>
              ) : (
                <div>
                  <ChartItemLabel item={item} />
                  <ChartItemBar item={item} maxCount={maxCount} />
                </div>
              )}
            </li>
          ))}
      </ul>
    </Card>
  );
}

function ChartItemLabel({ item }: { item: ChartItem }) {
  return (
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="text-sm text-ink">{item.label}</span>
                <span className="text-sm font-semibold tabular-nums text-ink">
                  {item.count}{item.amount === undefined ? '' : ` · ${formatPHP(item.amount)}`}
                </span>
              </div>
  );
}

function ChartItemBar({ item, maxCount }: { item: ChartItem; maxCount: number }) {
  return (
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
                <div
                  className={`h-full rounded-full ${BAR_TONES[item.tone]}`}
                  style={{ width: `${maxCount > 0 ? (item.count / maxCount) * 100 : 0}%` }}
                />
              </div>
  );
}

function applicationItems(data: AdminDashboardAnalytics): ChartItem[] {
  return [
    { label: 'Draft', count: data.applications_draft, tone: 'gray' },
    { label: 'Submitted', count: data.applications_submitted, tone: 'blue' },
    { label: 'Under review', count: data.applications_under_review, tone: 'amber' },
    { label: 'Approved', count: data.applications_approved, tone: 'green' },
    { label: 'Rejected', count: data.applications_rejected, tone: 'red' },
    { label: 'Cancelled', count: data.applications_cancelled, tone: 'gray' },
  ];
}

function loanItems(data: AdminDashboardAnalytics): ChartItem[] {
  return [
    { label: 'Active', count: data.loans_active, tone: 'green' },
    { label: 'Overdue', count: data.loans_overdue, tone: 'red' },
    { label: 'Fully paid', count: data.loans_fully_paid, tone: 'blue' },
    { label: 'Closed', count: data.loans_closed, tone: 'gray' },
  ];
}

function agingItems(data: AdminPortfolioMonitoring): ChartItem[] {
  return [
    { id: 'current', label: 'Current / not yet due', count: data.current_installments, amount: data.current_balance, tone: 'blue' },
    { id: '1-30', label: '1–30 days overdue', count: data.overdue_1_30_count, amount: data.overdue_1_30_balance, tone: 'amber' },
    { id: '31-60', label: '31–60 days overdue', count: data.overdue_31_60_count, amount: data.overdue_31_60_balance, tone: 'red' },
    { id: '61-90', label: '61–90 days overdue', count: data.overdue_61_90_count, amount: data.overdue_61_90_balance, tone: 'red' },
    { id: '91-plus', label: '91+ days overdue', count: data.overdue_91_plus_count, amount: data.overdue_91_plus_balance, tone: 'red' },
  ];
}

function TopAccounts({ title, description, accounts, amountKey, emptyText }: {
  title: string;
  description: string;
  accounts: AdminPortfolioAccount[];
  amountKey: 'outstanding_balance' | 'overdue_balance';
  emptyText: string;
}) {
  return (
    <Card>
      <Display as="h2" className="text-lg">{title}</Display>
      <p className="mt-1 text-xs text-ink-muted">{description}</p>
      {accounts.length === 0 ? (
        <div className="mt-3"><EmptyState title="No matching loan accounts">{emptyText}</EmptyState></div>
      ) : (
        <ol className="mt-3 space-y-2">
          {accounts.map((account, index) => (
            <li key={account.loan_id} className="flex min-w-0 flex-wrap items-start justify-between gap-3 rounded-lg bg-canvas px-3 py-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold tabular-nums text-ink-muted">#{index + 1}</span>
                  <span className="break-all text-sm font-semibold text-forest">{account.loan_no}</span>
                  <Badge tone={LOAN_STATUS_TONE[account.loan_status]}>{LOAN_STATUS_LABELS[account.loan_status]}</Badge>
                </div>
                <p className="mt-1 break-words text-sm text-ink">{account.borrower_name}</p>
                <p className="mt-1 text-xs tabular-nums text-ink-muted">
                  Principal {formatPHP(account.principal)} · Repaid {formatPHP(account.total_paid)}
                </p>
                <p className="text-xs text-ink-muted">
                  {account.overdue_installments} overdue installment{account.overdue_installments === 1 ? '' : 's'}
                  {account.next_due_date ? ` · Next due ${formatDate(account.next_due_date)}` : ''}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-xs text-ink-muted">{amountKey === 'overdue_balance' ? 'Past due' : 'Remaining'}</p>
                <p className="text-sm font-semibold tabular-nums text-ink">{formatPHP(account[amountKey])}</p>
                {amountKey === 'overdue_balance' && (
                  <p className="text-xs tabular-nums text-ink-muted">Remaining {formatPHP(account.outstanding_balance)}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export default function AdminDashboard() {
  const [selectedAging, setSelectedAging] = useState<ChartItem | null>(null);
  const [, setSearchParams] = useSearchParams();
  const openCollectionQueue = (dueStatus: 'all' | 'overdue') => {
    setSearchParams({ tab: 'collections', collectionSection: 'queue', dueStatus }, { replace: true });
  };
  const query = useQuery(
    async () => {
      const [analyticsResult, portfolioResult] = await Promise.all([
        supabase.rpc('get_admin_dashboard_analytics'),
        supabase.rpc('get_admin_portfolio_monitoring'),
      ]);
      const analytics = unwrap(analyticsResult)[0];
      const portfolio = unwrap(portfolioResult)[0];
      if (!analytics || !portfolio) throw new Error('The database returned an incomplete administrator summary.');
      return { analytics, portfolio };
    },
    [],
  );

  if (query.loading) return <PageLoader label="Loading administrator analytics…" />;
  if (query.error) return <Alert tone="error" title="Administrator analytics unavailable">{query.error}</Alert>;
  const data = query.data;
  if (!data) return <Alert tone="error" title="Administrator analytics unavailable">The database returned no analytics summary.</Alert>;
  const { analytics, portfolio } = data;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Stat label="Applications" value={analytics.applications_total} hint="All application statuses" />
        <Stat label="Loans" value={analytics.loans_total} hint="All loan statuses" />
        <Stat label="Total principal" value={formatPHP(analytics.principal_total)} hint="Original principal across all loans" />
        <Stat label="Total repaid" value={formatPHP(analytics.paid_total)} hint="Payments applied to loans" />
        <Stat label="Outstanding loan balance" value={formatPHP(analytics.outstanding_total)} hint="Remaining principal and scheduled interest" />
        <Stat label="Payments awaiting verification" value={analytics.pending_payments} hint={`${formatPHP(analytics.pending_payment_amount)} submitted, not yet applied`} />
      </div>

      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <CountChart
          title="Applications by status"
          items={applicationItems(analytics)}
          total={analytics.applications_total}
          emptyTitle="No applications yet"
          emptyText="Application counts are zero because no application records were returned."
        />
        <CountChart
          title="Loans by status"
          items={loanItems(analytics)}
          total={analytics.loans_total}
          emptyTitle="No loans yet"
          emptyText="Loan counts and balances are zero because no loan records were returned."
        />
        <CountChart
          title={`Installment aging · ${portfolio.overdue_installments} past due`}
          items={agingItems(portfolio)}
          total={portfolio.overdue_installments}
          emptyTitle="No past-due installments"
          emptyText={`There are no unpaid installments past their due date. Past-due balance: ${formatPHP(portfolio.overdue_balance)}.`}
          description={selectedAging
            ? `Selected: ${selectedAging.label} · ${selectedAging.count} installment${selectedAging.count === 1 ? '' : 's'} · ${formatPHP(selectedAging.amount ?? 0)}`
            : 'Select a bucket to inspect it. Each count is an unpaid schedule row.'}
          selectedItem={selectedAging?.id}
          onItemClick={(item) => setSelectedAging(item)}
        />
        <Card>
          <Display as="h2" className="text-lg">Repayment schedule</Display>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat
              label="Installments"
              value={analytics.installments_total}
              hint="All scheduled repayment rows"
              onClick={() => openCollectionQueue('all')}
              ariaLabel="Open Collections and payments to view loan accounts and repayment schedules"
              wrap
            />
            <Stat
              label="Past-due installments"
              value={portfolio.overdue_installments}
              onClick={() => openCollectionQueue('overdue')}
              ariaLabel="Open Collections and payments showing overdue loans"
              wrap
            />
            <Stat
              label="Past-due balance"
              value={formatPHP(portfolio.overdue_balance)}
              hint="Unpaid principal and interest"
              onClick={() => openCollectionQueue('overdue')}
              ariaLabel="Open Collections and payments showing overdue loans and balances"
              wrap
            />
          </div>
          {analytics.installments_total === 0 && (
            <p className="mt-3 text-sm text-ink-muted">No repayment schedule records are available; totals above are ₱0.00.</p>
          )}
        </Card>
      </div>

      <section className="space-y-4" aria-label="Portfolio monitoring">
        <div>
          <Display as="h2" className="text-xl">Portfolio monitoring</Display>
          <p className="mt-1 text-sm text-ink-muted">Live totals and account rankings from loan and repayment records.</p>
        </div>
        <Card>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat
              label="Loan accounts"
              value={portfolio.portfolio_loans}
              onClick={() => openCollectionQueue('all')}
              ariaLabel="Open Collections and payments to view loan accounts"
              wrap
            />
            <Stat
              label="Principal issued"
              value={formatPHP(portfolio.principal_total)}
              onClick={() => openCollectionQueue('all')}
              ariaLabel="Open Collections and payments to view loans and principal balances"
              wrap
            />
            <Stat
              label="Total repaid"
              value={formatPHP(portfolio.paid_total)}
              onClick={() => openCollectionQueue('all')}
              ariaLabel="Open Collections and payments to view loan accounts and repayments"
              wrap
            />
            <Stat
              label="Outstanding balance"
              value={formatPHP(portfolio.outstanding_total)}
              hint="Includes remaining interest"
              onClick={() => openCollectionQueue('all')}
              ariaLabel="Open Collections and payments to view outstanding loan balances"
              wrap
            />
          </div>
        </Card>
        <div className="grid min-w-0 gap-4 xl:grid-cols-2">
          <TopAccounts
            title="Top outstanding balances"
            description="Top 10 loan accounts by remaining loan balance."
            accounts={portfolio.top_outstanding_accounts}
            amountKey="outstanding_balance"
            emptyText={`No loan has a positive outstanding balance. Portfolio balance: ${formatPHP(portfolio.outstanding_total)}.`}
          />
          <TopAccounts
            title="Top overdue accounts"
            description="Top 10 loan accounts by unpaid installments past their due dates."
            accounts={portfolio.top_overdue_accounts}
            amountKey="overdue_balance"
            emptyText={`No accounts have a past-due installment. Past-due balance: ${formatPHP(portfolio.overdue_balance)}.`}
          />
        </div>
      </section>
    </div>
  );
}
