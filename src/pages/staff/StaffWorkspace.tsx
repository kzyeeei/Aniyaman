import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  ErrorState,
  Field,
  FilterChips,
  PageHeader,
  PageLoader,
  Select,
  Stat,
  TextInput,
  Textarea,
} from '../../components/ui';
import { cx } from '../../components/ui-utils';
import AdminDashboard from '../../components/AdminDashboard';
import AdminLoanProducts from '../../components/AdminLoanProducts';
import ActivityLogView from '../../components/ActivityLogView';
import BorrowerCreditStanding from '../../components/BorrowerCreditStanding';
import AppShell, { type ShellNavItem } from '../../components/AppShell';
import Icon from '../../components/Icon';
import { PaymentReceiptModal, type PaymentReceiptData } from '../../components/ReceiptModal';
import { MethodBadge, MethodLabel } from '../../components/PaymentMethod';
import ProfilePage from '../borrower/Profile';
import { csvStamp, downloadCsv } from '../../utils/csv';
import { useAuth } from '../../context/AuthContext';
import { useQuery } from '../../hooks/useQuery';
import { STORAGE_BUCKETS, openStoredFile, supabase } from '../../lib/supabase';
import {
  APPLICATION_STATUS_LABELS,
  APPLICATION_STATUS_TONE,
  CONTACT_CHANNEL_LABELS,
  CONTACT_OUTCOME_LABELS,
  DOCUMENT_LABELS,
  LOAN_STATUS_LABELS,
  LOAN_STATUS_TONE,
  PAYMENT_CHANNEL_LABELS,
  PAYMENT_PROVIDERS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_TONE,
  type ApplicationDocument,
  type CollectionLog,
  type ContactChannel,
  type ContactOutcome,
  type CreditEvaluation,
  type DocumentType,
  type Loan,
  type LoanApplication,
  type LoanProduct,
  type Payment,
  type PaymentAllocation,
  type PaymentChannel,
  type PromiseStatus,
  type Profile,
  type ScheduleRow,
  type UnderwritingChecklist,
} from '../../types/domain';
import { daysUntil, formatDate, formatDateTime, isPastDue, phToday } from '../../utils/dates';
import { getErrorMessage, unwrap } from '../../utils/errors';
import { formatTermRange, isPayableAmount, productTermOptions } from '../../utils/amortization';
import { formatPHP, parseMoneyInput, toDbAmount, toDecimal } from '../../utils/money';
import { hasRole } from '../../types/roles';

type WorkspaceTab = 'overview' | 'credit' | 'collections' | 'products' | 'audit' | 'profile';

interface WorkspaceData {
  applications: LoanApplication[];
  documents: ApplicationDocument[];
  evaluations: CreditEvaluation[];
  products: LoanProduct[];
  profiles: StaffBorrowerProfile[];
  loans: Loan[];
  logLoans: Pick<Loan, 'id' | 'loan_no' | 'borrower_id' | 'outstanding_balance'>[];
  historyLoans: Pick<Loan, 'id' | 'borrower_id' | 'application_id'>[];
  schedules: ScheduleRow[];
  payments: Payment[];
  allocations: PaymentAllocation[];
  logs: CollectionLog[];
  promises: CollectionLog[];
}

type StaffBorrowerProfile = Pick<Profile, 'id' | 'first_name' | 'middle_name' | 'last_name' | 'email' | 'mobile_number'>;

interface QueueApplication extends LoanApplication {
  borrower: StaffBorrowerProfile | undefined;
  product: LoanProduct | undefined;
  documents: ApplicationDocument[];
  evaluation: CreditEvaluation | undefined;
  creditHistoryReview: boolean;
}

interface PaymentForm {
  loanId: string;
  amount: string;
  channel: PaymentChannel | '';
  provider: string;
  reference: string;
  paidOn: string;
}

interface CollectionForm {
  loanId: string;
  scheduleId: string;
  channel: ContactChannel;
  outcome: ContactOutcome;
  promiseDate: string;
  promiseAmount: string;
  notes: string;
  followupDate: string;
}

const EMPTY_PAYMENT: PaymentForm = {
  loanId: '',
  amount: '',
  channel: '',
  provider: '',
  reference: '',
  paidOn: phToday(),
};

const EMPTY_COLLECTION: CollectionForm = {
  loanId: '',
  scheduleId: '',
  channel: 'phone_call',
  outcome: 'reached',
  promiseDate: '',
  promiseAmount: '',
  notes: '',
  followupDate: '',
};

const APP_FILTERS = [
  { value: 'all', label: 'All applications' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'under_review', label: 'Under review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
] as const;
type ApplicationFilter = (typeof APP_FILTERS)[number]['value'] | 'credit_history_review';
type CollectionLoanFilter = 'all' | 'active' | 'overdue' | 'soon' | 'credit_history_review';
const PENDING_APPLICATION_STATUSES = ['submitted', 'under_review'] as const;
const EMPTY_CHECKLIST: UnderwritingChecklist = {
  identity_address_reviewed: false,
  income_documents_reviewed: false,
  credit_history_reviewed: false,
  repayment_capacity_confirmed: false,
  terms_and_schedule_reviewed: false,
};
const CHECKLIST_ITEMS: { key: keyof UnderwritingChecklist; label: string }[] = [
  { key: 'identity_address_reviewed', label: 'Reviewed the borrower identity and address documents.' },
  { key: 'income_documents_reviewed', label: 'Reviewed available income and supporting documents.' },
  { key: 'credit_history_reviewed', label: 'Reviewed the borrower’s existing credit history or first-time review status.' },
  { key: 'repayment_capacity_confirmed', label: 'Verified monthly income, expenses, obligations, and repayment capacity.' },
  { key: 'terms_and_schedule_reviewed', label: 'Reviewed the proposed principal, interest rate, term, and schedule estimate.' },
];
const CORE_DOCUMENT_TYPES: DocumentType[] = ['valid_id', 'proof_of_address', 'proof_of_income'];
const PAYMENT_FILTERS = [
  { value: 'all', label: 'All payments' },
  { value: 'pending', label: 'Awaiting verification' },
  { value: 'verified', label: 'Verified' },
  { value: 'rejected', label: 'Rejected' },
] as const;
const PROMISE_STATUS_LABELS: Record<PromiseStatus, string> = {
  expected: 'Expected',
  pending: 'Pending',
  kept: 'Kept',
  broken: 'Broken',
};
const PROMISE_STATUS_TONES: Record<PromiseStatus, 'green' | 'amber' | 'red' | 'blue'> = {
  expected: 'blue',
  pending: 'amber',
  kept: 'green',
  broken: 'red',
};

/** Rejected payments must carry a remark long enough to tell the borrower what to fix. */
const MIN_REJECTION_REMARK = 10;

function effectivePromiseStatus(log: CollectionLog): PromiseStatus {
  if (log.promise_status === 'kept' || log.promise_status === 'broken') return log.promise_status;
  if (log.promise_to_pay_date && log.promise_to_pay_date < phToday()) return 'pending';
  return log.promise_status ?? 'expected';
}

function borrowerName(profile: StaffBorrowerProfile | undefined) {
  if (!profile) return 'Borrower';
  return [profile.first_name, profile.middle_name, profile.last_name].filter(Boolean).join(' ');
}

function documentsFor(application: LoanApplication, product: LoanProduct | undefined, docs: ApplicationDocument[]) {
  const uploaded = docs.filter((doc) => doc.application_id === application.id);
  const missing = (product?.required_documents ?? []).filter((required) => !uploaded.some((doc) => doc.document_type === required));
  return { uploaded, missing };
}

function needsCreditHistoryReviewForApplication(
  application: Pick<LoanApplication, 'borrower_id' | 'id'>,
  historyLoans: Pick<Loan, 'id' | 'borrower_id' | 'application_id'>[],
) {
  return !historyLoans.some(
    (loan) => loan.borrower_id === application.borrower_id && loan.application_id !== application.id,
  );
}

function needsCreditHistoryReviewForLoan(
  loan: Pick<Loan, 'id' | 'borrower_id'>,
  historyLoans: Pick<Loan, 'id' | 'borrower_id' | 'application_id'>[],
) {
  return !historyLoans.some((historyLoan) => historyLoan.borrower_id === loan.borrower_id && historyLoan.id !== loan.id);
}

function useLoanTermsEstimate(
  applicationId: string | undefined,
  decision: 'approved' | 'rejected',
  amountInput: string,
  termInput: string,
  rateInput: string,
) {
  return useQuery(async () => {
    const principal = parseMoneyInput(amountInput);
    const term = /^\d+$/.test(termInput) ? Number(termInput) : 0;
    const rate = parseMoneyInput(rateInput);
    if (!applicationId || decision !== 'approved' || !principal || principal.lte(0) || term <= 0 || !rate) return null;

    const { data, error } = await supabase.rpc('calc_installment', {
      p_principal: toDbAmount(principal),
      p_annual_rate: rate.toNumber(),
      p_term: term,
    });
    if (error) throw error;
    if (data === null) throw new Error('The database did not return an installment estimate.');

    const installment = toDecimal(data);
    const total = installment.times(term);
    return {
      installment,
      total,
      estimatedInterest: total.gt(principal) ? total.minus(principal) : toDecimal(0),
      term,
      rate: rate.toNumber(),
    };
  }, [applicationId, decision, amountInput, termInput, rateInput]);
}

async function loadCollectionPromises(): Promise<CollectionLog[]> {
  const pageSize = 500;
  const rows: CollectionLog[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = unwrap(
      await supabase
        .from('collection_logs')
        .select('*')
        .eq('outcome', 'promised_to_pay')
        .not('promise_to_pay_date', 'is', null)
        .order('promise_to_pay_date', { ascending: false })
        .order('id')
        .range(offset, offset + pageSize - 1),
    );
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

function useStaffData() {
  const { user, role } = useAuth();
  const canEvaluate = hasRole(role, ['credit_officer', 'admin']);
  const canCollect = hasRole(role, ['collection_staff', 'admin']);
  const canAudit = role === 'admin';
  const canViewActivity = hasRole(role, ['credit_officer', 'collection_staff', 'admin']);

  const query = useQuery<WorkspaceData>(async () => {
    const [
      applicationResult,
      productsResult,
      loanResult,
      paymentResult,
      scheduleResult,
      evaluationResult,
      documentResult,
      allocationResult,
      logResult,
      promises,
    ] = await Promise.all([
      canEvaluate
        ? supabase.from('loan_applications').select('*').in('status', ['submitted', 'under_review', 'approved', 'rejected']).order('submitted_at', { ascending: false }).limit(300)
        : Promise.resolve({ data: [], error: null }),
      canEvaluate
        ? supabase.from('loan_products').select('*')
        : Promise.resolve({ data: [], error: null }),
      supabase.from('loans').select('*').in('status', ['active', 'overdue']).order('next_due_date'),
      supabase.from('payments').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('repayment_schedule').select('*').in('status', ['pending', 'partial', 'overdue']).order('due_date').limit(300),
      canEvaluate
        ? supabase.from('credit_evaluations').select('*')
        : Promise.resolve({ data: [], error: null }),
      canEvaluate
        ? supabase.from('application_documents').select('*')
        : Promise.resolve({ data: [], error: null }),
      supabase.from('payment_allocations').select('*'),
      canCollect
        ? supabase.from('collection_logs').select('*').order('contacted_at', { ascending: false }).limit(50)
        : Promise.resolve({ data: [], error: null }),
      canCollect ? loadCollectionPromises() : Promise.resolve([]),
    ]);

    const applications = unwrap(applicationResult);
    const products = unwrap(productsResult);
    const loans = unwrap(loanResult);
    const payments = unwrap(paymentResult);
    const logs = unwrap(logResult);
    const logLoanIds = [...new Set([...logs, ...promises].map((log) => log.loan_id))];
    const logLoans = logLoanIds.length
      ? unwrap(await supabase.from('loans').select('id, loan_no, borrower_id, outstanding_balance').in('id', logLoanIds))
      : [];
    const historyBorrowerIds = [...new Set([
      ...applications.map((application) => application.borrower_id),
      ...loans.map((loan) => loan.borrower_id),
    ])];
    const historyLoans = historyBorrowerIds.length
      ? unwrap(
          await supabase
            .from('loans')
            .select('id, borrower_id, application_id')
            .in('borrower_id', historyBorrowerIds),
        )
      : [];
    const profilesById = new Set([
      ...applications.map((application) => application.borrower_id),
      ...loans.map((loan) => loan.borrower_id),
      ...payments.map((payment) => payment.borrower_id),
      ...logLoans.map((loan) => loan.borrower_id),
    ]);
    const profiles = profilesById.size
      ? unwrap(
          await supabase
            .from('profiles')
            .select('id, first_name, middle_name, last_name, email, mobile_number')
            .in('id', [...profilesById]),
        )
      : [];

    return {
      applications,
      products,
      loans,
      logLoans,
      historyLoans,
      payments,
      schedules: unwrap(scheduleResult),
      profiles,
      evaluations: unwrap(evaluationResult),
      documents: unwrap(documentResult),
      allocations: unwrap(allocationResult),
      logs,
      promises,
    };
  }, [user?.id, role]);

  return { ...query, canEvaluate, canCollect, canAudit, canViewActivity };
}

function CreditEvaluationView({
  data,
  reload,
}: {
  data: WorkspaceData;
  reload: () => void;
}) {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const notificationApplicationId = searchParams.get('applicationId');
  const initialApplication = data.applications.find((application) => application.id === notificationApplicationId);
  const initialProduct = initialApplication
    ? data.products.find((product) => product.id === initialApplication.product_id)
    : undefined;
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ApplicationFilter>(() =>
    APP_FILTERS.find((filter) => filter.value === searchParams.get('applicationStatus'))?.value ?? 'all');
  const [sort, setSort] = useState<'oldest' | 'newest' | 'amount'>('oldest');
  const [selectedId, setSelectedId] = useState<string | null>(initialApplication?.id ?? null);
  const [decision, setDecision] = useState<'approved' | 'rejected'>('approved');
  const [income, setIncome] = useState(initialApplication ? String(initialApplication.monthly_income) : '');
  const [expenses, setExpenses] = useState('');
  const [obligations, setObligations] = useState(initialApplication ? String(initialApplication.declared_monthly_obligations) : '');
  const [approvedAmount, setApprovedAmount] = useState(initialApplication ? String(initialApplication.requested_amount) : '');
  const [approvedTerm, setApprovedTerm] = useState(initialApplication ? String(initialApplication.term_months) : '');
  const [approvedRate, setApprovedRate] = useState(initialProduct ? String(initialProduct.annual_interest_rate) : '');
  const [remarks, setRemarks] = useState('');
  const [checklist, setChecklist] = useState<UnderwritingChecklist>({ ...EMPTY_CHECKLIST });
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<'review' | 'decision' | null>(null);
  // Synchronous lock: a fast double click cannot start the same staff action twice before React re-renders.
  const actionLock = useRef(false);
  function beginBusy(key: 'review' | 'decision'): boolean {
    if (actionLock.current) return false;
    actionLock.current = true;
    setBusy(key);
    return true;
  }
  function endBusy() {
    actionLock.current = false;
    setBusy(null);
  }
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);

  const queue = useMemo<QueueApplication[]>(() => {
    const profiles = new Map(data.profiles.map((profile) => [profile.id, profile]));
    const products = new Map(data.products.map((product) => [product.id, product]));
    const evaluations = new Map(data.evaluations.map((evaluation) => [evaluation.application_id, evaluation]));
    return data.applications.map((application) => ({
      ...application,
      borrower: profiles.get(application.borrower_id),
      product: products.get(application.product_id),
      documents: data.documents.filter((doc) => doc.application_id === application.id),
      evaluation: evaluations.get(application.id),
      creditHistoryReview: needsCreditHistoryReviewForApplication(application, data.historyLoans),
    }));
  }, [data]);

  const visible = queue.filter((application) => {
    const term = search.trim().toLowerCase();
    const matchesSearch =
      !term ||
      [
        application.application_no,
        borrowerName(application.borrower),
        application.borrower?.email ?? '',
        application.product?.name ?? '',
      ].some((value) => value.toLowerCase().includes(term));
    const matchesStatus = statusFilter === 'all' ||
      (statusFilter === 'credit_history_review'
        ? application.creditHistoryReview
        : application.status === statusFilter);
    return matchesSearch && matchesStatus;
  }).sort((a, b) => {
    if (sort === 'amount') return b.requested_amount - a.requested_amount;
    const order = (a.submitted_at ?? '').localeCompare(b.submitted_at ?? '');
    return sort === 'newest' ? -order : order;
  });
  const selected = queue.find((application) => application.id === selectedId);
  const { missing } = selected ? documentsFor(selected, selected.product, data.documents) : { missing: [] };
  const canDecide = !!selected && (PENDING_APPLICATION_STATUSES as readonly string[]).includes(selected.status);
  const checklistComplete = Object.values(checklist).every(Boolean);
  const approvedTermOptions = selected?.product ? productTermOptions(selected.product) : [];
  const proposalEstimate = useLoanTermsEstimate(selected?.id, decision, approvedAmount, approvedTerm, approvedRate);

  function exportQueue() {
    downloadCsv(
      `aniyaman-applications-${csvStamp()}`,
      ['Application no', 'Borrower', 'Email', 'Product', 'Requested amount', 'Term (months)', 'Status', 'Credit history review', 'Documents complete', 'Submitted'],
      visible.map((a) => [a.application_no, borrowerName(a.borrower), a.borrower?.email, a.product?.name, a.requested_amount, a.term_months, APPLICATION_STATUS_LABELS[a.status], a.creditHistoryReview ? 'Yes' : 'No', a.documents_complete ? 'Yes' : 'No', a.submitted_at]),
    );
  }
  const parsedIncome = parseMoneyInput(income);
  const parsedExpenses = parseMoneyInput(expenses);
  const parsedObligations = parseMoneyInput(obligations);
  const parsedAmount = parseMoneyInput(approvedAmount);
  const term = /^\d+$/.test(approvedTerm) ? Number(approvedTerm) : null;
  const rate = approvedRate.trim() !== '' && /^\d+(\.\d{1,2})?$/.test(approvedRate) ? Number(approvedRate) : null;

  function selectApplication(application: QueueApplication) {
    if (searchParams.get('applicationId') !== application.id) {
      const next = new URLSearchParams(searchParams);
      next.set('applicationId', application.id);
      setSearchParams(next, { replace: true });
    }
    setSelectedId(application.id);
    setIncome(String(application.monthly_income));
    setExpenses('');
    setObligations(String(application.declared_monthly_obligations));
    setApprovedAmount(String(application.requested_amount));
    setApprovedTerm(String(application.term_months));
    setApprovedRate(String(application.product?.annual_interest_rate ?? ''));
    setChecklist({ ...EMPTY_CHECKLIST });
    setDecision('approved');
    setRemarks('');
    setError(null);
    setSuccess(null);
  }

  async function markUnderReview() {
    if (!selected || !user) return;
    setError(null);
    setSuccess(null);
    if (!beginBusy('review')) return;
    try {
      const result = await supabase
        .from('loan_applications')
        .update({ status: 'under_review' })
        .eq('id', selected.id)
        .eq('status', 'submitted')
        .select('id')
        .maybeSingle();
      if (result.error) {
        setError(getErrorMessage(result.error));
        return;
      }
      if (!result.data) {
        setError('This application has already changed. Refresh the queue before reviewing it.');
        reload();
        return;
      }
      setSuccess(`${selected.application_no} moved to under review.`);
      reload();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      endBusy();
    }
  }

  async function submitDecision(event: FormEvent) {
    event.preventDefault();
    if (!selected || !user) return;
    setError(null);
    setSuccess(null);

    if (!parsedIncome || !parsedExpenses || !parsedObligations) {
      setError('Enter valid non-negative monthly income, expenses, and existing obligations.');
      return;
    }
    if (decision === 'approved') {
      if (!parsedAmount || parsedAmount.lte(0) || term === null || rate === null || rate < 0) {
        setError('Enter a valid approved amount, term, and interest rate.');
        return;
      }
      if (!selected.product) {
        setError('The loan product could not be loaded. Refresh and try again.');
        return;
      }
      if (
        parsedAmount.lt(selected.product.min_amount) ||
        parsedAmount.gt(selected.product.max_amount) ||
        !approvedTermOptions.includes(term)
      ) {
        setError(
          `Approval must be within ${formatPHP(selected.product.min_amount)}–${formatPHP(selected.product.max_amount)} and use an available term: ${formatTermRange(approvedTermOptions)}.`,
        );
        return;
      }
      if (missing.length > 0) {
        setError(`Approval is blocked until required documents are present: ${missing.map((doc) => DOCUMENT_LABELS[doc]).join(', ')}.`);
        return;
      }
      if (!checklistComplete) {
        setError('Complete every manual underwriting checklist item before approval.');
        return;
      }
      if (proposalEstimate.loading || proposalEstimate.error || !proposalEstimate.data) {
        setError('Wait for a valid database installment estimate before approving this application.');
        return;
      }
    } else if (!remarks.trim()) {
      setError('A reason is required when rejecting an application.');
      return;
    }

    if (!beginBusy('decision')) return;
    try {
      const result = await supabase.rpc('decide_application', {
        p_application_id: selected.id,
        p_decision: decision,
        p_verified_monthly_income: toDbAmount(parsedIncome),
        p_monthly_expenses: toDbAmount(parsedExpenses),
        p_existing_obligations: toDbAmount(parsedObligations),
        p_approved_amount: decision === 'approved' && parsedAmount ? toDbAmount(parsedAmount) : undefined,
        p_approved_term_months: decision === 'approved' ? term ?? undefined : undefined,
        p_approved_interest_rate: decision === 'approved' ? rate ?? undefined : undefined,
        p_remarks: remarks.trim() || undefined,
        p_checklist: checklist,
      });
      if (result.error) {
        setError(getErrorMessage(result.error));
        return;
      }
      setSuccess(
        decision === 'approved'
          ? `Application approved${result.data ? '. A loan and repayment schedule have been created.' : '.'}`
          : 'Application rejected. The borrower will be notified.',
      );
      setSelectedId(null);
      reload();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      endBusy();
    }
  }

  async function openDocument(document: ApplicationDocument) {
    setOpeningDocId(document.id);
    setError(null);
    try {
      await openStoredFile(STORAGE_BUCKETS.applicationDocuments, document.storage_path);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setOpeningDocId(null);
    }
  }

  return (
    <div className="space-y-5">
      {error && <Alert tone="error">{error}</Alert>}
      {success && <Alert tone="success">{success}</Alert>}

      <FilterChips
        label="Application quick filters"
        value={statusFilter}
        options={[
          ...APP_FILTERS,
          { value: 'credit_history_review', label: 'Credit History Review' },
        ]}
        onChange={(next) => setStatusFilter(next)}
      />
      <Card>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_13rem_13rem_auto] md:items-end">
          <Field label="Search applications" htmlFor="application-search">
            <TextInput
              id="application-search"
              type="search"
              placeholder="Application, borrower or product"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </Field>
          <Field label="Application status or credit history" htmlFor="application-status-filter">
            <Select
              id="application-status-filter"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
            >
              {APP_FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>{filter.label}</option>
              ))}
              <option value="credit_history_review">Credit History Review</option>
            </Select>
          </Field>
          <Field label="Sort by" htmlFor="application-sort">
            <Select id="application-sort" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
              <option value="oldest">Oldest submitted first</option>
              <option value="newest">Newest submitted first</option>
              <option value="amount">Highest amount</option>
            </Select>
          </Field>
          <Button variant="secondary" disabled={visible.length === 0} onClick={exportQueue}><Icon name="download" className="h-4 w-4" />Export CSV</Button>
        </div>
      </Card>

      {queue.length === 0 ? (
        <EmptyState title="The credit queue is clear">Submitted applications will appear here when they are ready for review.</EmptyState>
      ) : visible.length === 0 ? (
        <EmptyState title="No applications match these filters">Try another search or status.</EmptyState>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(18rem,0.8fr)_minmax(0,1.2fr)]">
          <div className="space-y-3">
            {visible.map((application) => {
              const { missing: requiredMissing } = documentsFor(application, application.product, data.documents);
              return (
                <button
                  key={application.id}
                  type="button"
                  aria-pressed={selectedId === application.id}
                  onClick={() => selectApplication(application)}
                  className={cx(
                    'w-full rounded-xl border bg-surface p-4 text-left shadow-sm transition hover:border-crop',
                    selectedId === application.id ? 'border-green-700 ring-2 ring-green-600/20' : 'border-line',
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-1">
                        <p className="break-all text-sm font-semibold text-forest">{application.application_no}</p>
                        <CopyButton value={application.application_no} label="application ID" />
                      </div>
                      <p className="mt-1 truncate text-sm text-ink">{borrowerName(application.borrower)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={APPLICATION_STATUS_TONE[application.status]}>{APPLICATION_STATUS_LABELS[application.status]}</Badge>
                      {application.creditHistoryReview && <Badge tone="amber">Credit History Review</Badge>}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="text-ink-muted">{application.product?.name ?? 'Loan product'}</span>
                    <span className="font-semibold tabular-nums text-ink">{formatPHP(application.requested_amount)}</span>
                  </div>
                  <p className="mt-2 text-xs text-ink-muted">
                    {application.term_months} months · {requiredMissing.length ? `${requiredMissing.length} required document${requiredMissing.length === 1 ? '' : 's'} missing` : 'Required documents complete'}
                  </p>
                </button>
              );
            })}
          </div>

          {selected ? (
            <Card className="min-w-0 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="break-all text-lg font-semibold text-forest">{selected.application_no}</h2>
                  <p className="mt-1 break-words text-sm text-ink-muted">
                    {borrowerName(selected.borrower)} · {selected.borrower?.email ?? 'No email'}
                  </p>
                  {selected.borrower?.mobile_number && <p className="text-sm text-ink-muted">{selected.borrower.mobile_number}</p>}
                </div>
                {selected.status === 'submitted' && (
                  <Button variant="secondary" loading={busy === 'review'} disabled={busy !== null} onClick={() => void markUnderReview()}>
                    Move to review
                  </Button>
                )}
              </div>

              <BorrowerCreditStanding borrowerId={selected.borrower_id} />

              <dl className="grid gap-3 sm:grid-cols-2">
                <div><dt className="text-xs text-ink-muted">Product</dt><dd className="text-sm font-medium">{selected.product?.name ?? '—'}</dd></div>
                <div><dt className="text-xs text-ink-muted">Requested</dt><dd className="text-sm font-medium">{formatPHP(selected.requested_amount)} · {selected.term_months} months</dd></div>
                <div><dt className="text-xs text-ink-muted">Monthly income (declared)</dt><dd className="text-sm font-medium">{formatPHP(selected.monthly_income)}</dd></div>
                <div><dt className="text-xs text-ink-muted">Existing obligations (declared)</dt><dd className="text-sm font-medium">{formatPHP(selected.declared_monthly_obligations)}</dd></div>
                <div className="sm:col-span-2"><dt className="text-xs text-ink-muted">Purpose</dt><dd className="break-words text-sm">{selected.purpose}</dd></div>
              </dl>

              <section>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink">Supporting documents</h3>
                  <Badge tone={missing.length ? 'amber' : 'green'}>
                    {missing.length ? `${missing.length} required missing` : 'Complete'}
                  </Badge>
                </div>
                <dl className="mt-3 grid gap-2 sm:grid-cols-3">
                  {CORE_DOCUMENT_TYPES.map((type) => {
                    const count = selected.documents.filter((document) => document.document_type === type).length;
                    const required = selected.product?.required_documents.includes(type) ?? false;
                    return (
                      <div key={type} className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                        <dt className="min-w-0 text-sm">{DOCUMENT_LABELS[type]}</dt>
                        <dd className="shrink-0">
                          <Badge tone={count ? 'green' : required ? 'amber' : 'gray'}>
                            {count ? `Uploaded · ${count}` : required ? 'Required' : 'Not uploaded'}
                          </Badge>
                        </dd>
                      </div>
                    );
                  })}
                </dl>
                {selected.documents.length === 0 ? (
                  <p className="mt-2 text-sm text-ink-muted">No documents uploaded yet.</p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {selected.documents.map((document) => (
                      <li key={document.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-medium">{DOCUMENT_LABELS[document.document_type]}</p>
                          <p className="break-all text-xs text-ink-muted">{document.file_name}</p>
                        </div>
                        <Button variant="secondary" className="min-h-11" disabled={openingDocId !== null} loading={openingDocId === document.id} onClick={() => void openDocument(document)}>
                          Open
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {selected.evaluation && (
                <Alert tone="info" title={`Previous decision: ${selected.evaluation.decision}`}>
                  Saved {formatDateTime(selected.evaluation.decided_at)}. Final decisions are handled by the protected decision procedure.
                </Alert>
              )}

              {canDecide ? (
              <form onSubmit={(event) => void submitDecision(event)} className="space-y-4">
                <h3 className="text-base font-semibold text-forest">Manual Credit Evaluation &amp; Approval Checklist</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Verified monthly income (₱)"
                    htmlFor="credit-income"
                    hint="Prefilled from the borrower's declaration. Replace it with the amount verified from evidence."
                    required
                  >
                    <TextInput id="credit-income" inputMode="decimal" value={income} onChange={(event) => setIncome(event.target.value)} />
                  </Field>
                  <Field label="Verified monthly expenses (₱)" htmlFor="credit-expenses" hint="Enter the amount verified during underwriting." required>
                    <TextInput id="credit-expenses" inputMode="decimal" value={expenses} onChange={(event) => setExpenses(event.target.value)} />
                  </Field>
                  <Field label="Existing obligations (₱)" htmlFor="credit-obligations" hint="Prefilled from the borrower's declaration." required>
                    <TextInput id="credit-obligations" inputMode="decimal" value={obligations} onChange={(event) => setObligations(event.target.value)} />
                  </Field>
                  <Field label="Decision" htmlFor="credit-decision" required>
                    <Select id="credit-decision" value={decision} onChange={(event) => setDecision(event.target.value as typeof decision)}>
                      <option value="approved">Approve application</option>
                      <option value="rejected">Reject application</option>
                    </Select>
                  </Field>
                  {decision === 'approved' && (
                    <>
                      <Field
                        label="Approved amount (₱)"
                        htmlFor="approved-amount"
                        hint={selected.product ? `${formatPHP(selected.product.min_amount)}–${formatPHP(selected.product.max_amount)}` : undefined}
                        required
                      >
                        <TextInput id="approved-amount" inputMode="decimal" value={approvedAmount} onChange={(event) => setApprovedAmount(event.target.value)} />
                      </Field>
                      <Field
                        label="Approved term (months)"
                        htmlFor="approved-term"
                        hint={selected.product ? formatTermRange(approvedTermOptions) : undefined}
                        required
                      >
                        <Select id="approved-term" value={approvedTerm} onChange={(event) => setApprovedTerm(event.target.value)}>
                          <option value="">Choose a term</option>
                          {approvedTermOptions.map((termOption) => (
                            <option key={termOption} value={termOption}>{termOption} months</option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Approved annual interest rate (%)" htmlFor="approved-rate" required>
                        <TextInput id="approved-rate" inputMode="decimal" value={approvedRate} onChange={(event) => setApprovedRate(event.target.value)} />
                      </Field>
                    </>
                  )}
                  <Field
                    label={decision === 'rejected' ? 'Reason for rejection' : 'Evaluation remarks'}
                    htmlFor="credit-remarks"
                    required={decision === 'rejected'}
                    className={decision === 'rejected' ? 'sm:col-span-2' : undefined}
                  >
                    <Textarea id="credit-remarks" rows={3} value={remarks} onChange={(event) => setRemarks(event.target.value)} maxLength={2000} />
                  </Field>
                </div>
                <section className="rounded-xl border border-line bg-canvas p-3 sm:p-4">
                  <h4 className="text-sm font-semibold text-forest">Underwriting checks</h4>
                  <p className="mt-1 text-xs text-ink-muted">Confirm each review step before approving. These selections are saved with the credit evaluation.</p>
                  <div className="mt-2 grid gap-1 sm:grid-cols-2">
                    {CHECKLIST_ITEMS.map((item) => (
                      <label key={item.key} className="flex min-h-11 items-start gap-2 rounded-lg px-2 py-2 text-sm text-ink hover:bg-surface">
                        <input
                          type="checkbox"
                          checked={checklist[item.key]}
                          onChange={(event) => setChecklist((current) => ({ ...current, [item.key]: event.target.checked }))}
                          className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-forest)]"
                        />
                        <span>{item.label}</span>
                      </label>
                    ))}
                  </div>
                </section>
                {decision === 'approved' && (
                  <section className="rounded-xl border border-line bg-forest-soft p-3 sm:p-4">
                    <h4 className="text-sm font-semibold text-forest">Proposed loan and schedule</h4>
                    {proposalEstimate.loading ? (
                      <p className="mt-2 text-sm text-ink-muted" role="status">Calculating the installment with the database loan formula…</p>
                    ) : proposalEstimate.error ? (
                      <Alert tone="error" className="mt-2" title="Could not calculate the proposal">
                        {proposalEstimate.error}{' '}
                        <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={proposalEstimate.reload}>Try again</button>
                      </Alert>
                    ) : proposalEstimate.data ? (
                      <>
                        <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                          <div><dt className="text-xs text-ink-muted">Principal</dt><dd className="text-sm font-semibold tabular-nums">{formatPHP(approvedAmount)}</dd></div>
                          <div><dt className="text-xs text-ink-muted">Annual interest</dt><dd className="text-sm font-semibold tabular-nums">{proposalEstimate.data.rate}%</dd></div>
                          <div><dt className="text-xs text-ink-muted">Term</dt><dd className="text-sm font-semibold tabular-nums">{proposalEstimate.data.term} months</dd></div>
                          <div><dt className="text-xs text-ink-muted">Estimated installment</dt><dd className="text-sm font-semibold tabular-nums">{formatPHP(proposalEstimate.data.installment.toString())}</dd></div>
                          <div><dt className="text-xs text-ink-muted">Estimated interest</dt><dd className="text-sm font-semibold tabular-nums">{formatPHP(proposalEstimate.data.estimatedInterest.toString())}</dd></div>
                          <div><dt className="text-xs text-ink-muted">Estimated total payable</dt><dd className="text-sm font-semibold tabular-nums">{formatPHP(proposalEstimate.data.total.toString())}</dd></div>
                        </dl>
                        <p className="mt-2 text-xs text-ink-muted">
                          Estimate from the database installment calculation for {proposalEstimate.data.term} monthly payments. The final amortization schedule, including its rounding adjustment, is created on approval; no separate fee field is configured for this loan product.
                        </p>
                      </>
                    ) : (
                      <p className="mt-2 text-sm text-ink-muted">Enter a valid approved amount, term, and interest rate to calculate the schedule.</p>
                    )}
                  </section>
                )}
                {decision === 'approved' && missing.length > 0 && (
                  <Alert tone="warning">Approval is unavailable until these required documents are uploaded: {missing.map((doc) => DOCUMENT_LABELS[doc]).join(', ')}.</Alert>
                )}
                {decision === 'approved' && !checklistComplete && (
                  <Alert tone="warning">Complete all underwriting checks before approving.</Alert>
                )}
                <Button
                  type="submit"
                  loading={busy === 'decision'}
                  disabled={busy !== null || (decision === 'approved' && (
                    missing.length > 0 || !checklistComplete || proposalEstimate.loading ||
                    !!proposalEstimate.error || !proposalEstimate.data
                  ))}
                >
                  {decision === 'approved' ? 'Approve and create loan' : 'Reject application'}
                </Button>
              </form>
              ) : (
                <Alert tone="info" title={`This application is ${APPLICATION_STATUS_LABELS[selected.status].toLowerCase()}`}>
                  Only submitted or under-review applications can be decided. The decision above is final.
                </Alert>
              )}
            </Card>
          ) : (
            <EmptyState title="Choose an application to review">Borrower details, uploaded documents, and the evaluation form will appear here.</EmptyState>
          )}
        </div>
      )}
    </div>
  );
}

function CollectionsView({
  data,
  reload,
  canCollect,
}: {
  data: WorkspaceData;
  reload: () => void;
  canCollect: boolean;
}) {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<(typeof PAYMENT_FILTERS)[number]['value']>(() =>
    PAYMENT_FILTERS.find((filter) => filter.value === searchParams.get('paymentStatus'))?.value ?? 'all');
  const [promiseSearch, setPromiseSearch] = useState('');
  const [promiseStatusFilter, setPromiseStatusFilter] = useState<PromiseStatus | 'all'>('all');
  const [promisePage, setPromisePage] = useState(0);
  const [paymentForm, setPaymentForm] = useState<PaymentForm>(EMPTY_PAYMENT);
  const [collectionForm, setCollectionForm] = useState<CollectionForm>(EMPTY_COLLECTION);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [expandedPayment, setExpandedPayment] = useState<string | null>(() => searchParams.get('paymentId'));
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const actionLock = useRef(false);
  function beginBusy(key: string): boolean {
    if (actionLock.current) return false;
    actionLock.current = true;
    setBusy(key);
    return true;
  }
  function endBusy() {
    actionLock.current = false;
    setBusy(null);
  }
  const [openingProofId, setOpeningProofId] = useState<string | null>(null);
  const [section, setSection] = useState<'queue' | 'payments' | 'logs'>(() => {
    const requested = searchParams.get('collectionSection');
    return requested === 'queue' || requested === 'payments' || requested === 'logs'
      ? requested
      : canCollect ? 'queue' : 'payments';
  });
  const [dueFilter, setDueFilter] = useState<CollectionLoanFilter>(() => {
    const requested = searchParams.get('dueStatus');
    return requested === 'active' || requested === 'overdue' || requested === 'soon' || requested === 'credit_history_review'
      ? requested
      : 'all';
  });
  const [loanSort, setLoanSort] = useState<'due' | 'balance' | 'name'>('due');
  const [paymentSort, setPaymentSort] = useState<'newest' | 'oldest' | 'amount'>('newest');
  const [receipt, setReceipt] = useState<PaymentReceiptData | null>(null);

  const profiles = new Map(data.profiles.map((profile) => [profile.id, profile]));
  const loanMap = new Map([...data.loans, ...data.logLoans].map((loan) => [loan.id, loan]));
  const scheduleMap = new Map(data.schedules.map((schedule) => [schedule.id, schedule]));
  const schedulesByLoan = new Map<string, ScheduleRow[]>();
  data.schedules.forEach((schedule) => {
    const current = schedulesByLoan.get(schedule.loan_id) ?? [];
    current.push(schedule);
    schedulesByLoan.set(schedule.loan_id, current);
  });
  const allocationsByPayment = new Map<string, PaymentAllocation[]>();
  data.allocations.forEach((allocation) => {
    const current = allocationsByPayment.get(allocation.payment_id) ?? [];
    current.push(allocation);
    allocationsByPayment.set(allocation.payment_id, current);
  });
  const activeLoans = data.loans.filter((loan) => loan.status === 'active');
  const overdueLoans = data.loans.filter((loan) => loan.status === 'overdue');
  const pendingPayments = data.payments.filter((payment) => payment.status === 'pending');
  const visiblePayments = data.payments.filter((payment) => {
    const loan = loanMap.get(payment.loan_id);
    const person = profiles.get(payment.borrower_id);
    const term = search.trim().toLowerCase();
    const matchesSearch =
      !term ||
      [payment.payment_no, payment.reference_number, payment.provider ?? '', loan?.loan_no ?? '', borrowerName(person)]
        .some((value) => value.toLowerCase().includes(term));
    return matchesSearch && (paymentFilter === 'all' || payment.status === paymentFilter);
  }).sort((a, b) => {
    if (paymentSort === 'amount') return b.amount - a.amount;
    const order = a.created_at.localeCompare(b.created_at);
    return paymentSort === 'newest' ? -order : order;
  });
  const promises = data.promises;
  const visiblePromises = promises.filter((log) => {
    const loan = loanMap.get(log.loan_id);
    const term = promiseSearch.trim().toLowerCase();
    const matchesSearch = !term || [loan?.loan_no ?? '', borrowerName(loan ? profiles.get(loan.borrower_id) : undefined), log.notes]
      .some((value) => value.toLowerCase().includes(term));
    const matchesStatus = promiseStatusFilter === 'all' || effectivePromiseStatus(log) === promiseStatusFilter;
    return matchesSearch && matchesStatus;
  }).sort((a, b) => (a.promise_to_pay_date ?? '').localeCompare(b.promise_to_pay_date ?? ''));
  const promisePageSize = 24;
  const lastPromisePage = Math.max(0, Math.ceil(visiblePromises.length / promisePageSize) - 1);
  const currentPromisePage = Math.min(promisePage, lastPromisePage);
  const visiblePromisePage = visiblePromises.slice(
    currentPromisePage * promisePageSize,
    (currentPromisePage + 1) * promisePageSize,
  );
  const isOverdueLoan = (loan: Loan) => loan.status === 'overdue' || (!!loan.next_due_date && isPastDue(loan.next_due_date));
  const isDueSoon = (loan: Loan) => !isOverdueLoan(loan) && !!loan.next_due_date && daysUntil(loan.next_due_date) <= 7;
  const visibleLoans = data.loans
    .filter((loan) => {
      const term = search.trim().toLowerCase();
      const person = profiles.get(loan.borrower_id);
      const matchesSearch = !term || [loan.loan_no, borrowerName(person), person?.mobile_number ?? ''].some((value) => value.toLowerCase().includes(term));
      const matchesDue = dueFilter === 'all' ||
        (dueFilter === 'active'
          ? loan.status === 'active'
          : dueFilter === 'credit_history_review'
          ? needsCreditHistoryReviewForLoan(loan, data.historyLoans)
          : dueFilter === 'overdue'
            ? isOverdueLoan(loan)
            : isDueSoon(loan));
      return matchesSearch && matchesDue;
    })
    .sort((a, b) => {
      if (loanSort === 'balance') return b.outstanding_balance - a.outstanding_balance;
      if (loanSort === 'name') return borrowerName(profiles.get(a.borrower_id)).localeCompare(borrowerName(profiles.get(b.borrower_id)));
      return (a.next_due_date ?? '9999-12-31').localeCompare(b.next_due_date ?? '9999-12-31');
    });
  const dueSoonCount = data.loans.filter(isDueSoon).length;
  const overdueCount = data.loans.filter(isOverdueLoan).length;

  function focusLoanQueue(filter: CollectionLoanFilter) {
    setSection('queue');
    setSearch('');
    setDueFilter(filter);
  }

  function focusPaymentQueue() {
    setSection('payments');
    setSearch('');
    setPaymentFilter('pending');
  }

  function exportLoans() {
    downloadCsv(
      `aniyaman-loans-${csvStamp()}`,
      ['Loan no', 'Borrower', 'Mobile', 'Status', 'Credit history review', 'Outstanding balance', 'Installment', 'Next due', 'Due state'],
      visibleLoans.map((l) => {
        const person = profiles.get(l.borrower_id);
        return [l.loan_no, borrowerName(person), person?.mobile_number, LOAN_STATUS_LABELS[l.status], needsCreditHistoryReviewForLoan(l, data.historyLoans) ? 'Yes' : 'No', l.outstanding_balance, l.installment_amount, l.next_due_date, isOverdueLoan(l) ? 'Overdue' : isDueSoon(l) ? 'Due within 7 days' : 'Current'];
      }),
    );
  }
  function exportPayments() {
    downloadCsv(
      `aniyaman-payments-${csvStamp()}`,
      ['Payment no', 'Loan no', 'Borrower', 'Amount', 'Channel', 'Provider', 'Reference', 'Paid on', 'Status', 'Submitted', 'Verified', 'Rejection reason'],
      visiblePayments.map((p) => [p.payment_no, loanMap.get(p.loan_id)?.loan_no, borrowerName(profiles.get(p.borrower_id)), p.amount, PAYMENT_CHANNEL_LABELS[p.channel], p.provider, p.reference_number, p.paid_on, PAYMENT_STATUS_LABELS[p.status], p.created_at, p.verified_at, p.rejection_reason]),
    );
  }
  function exportLogs() {
    downloadCsv(
      `aniyaman-collection-logs-${csvStamp()}`,
      ['Contacted', 'Loan no', 'Borrower', 'Channel', 'Outcome', 'Promised amount', 'Promised date', 'Promise status', 'Follow-up date', 'Notes'],
      data.logs.map((log) => {
        const loan = loanMap.get(log.loan_id);
        return [log.contacted_at, loan?.loan_no, borrowerName(loan ? profiles.get(loan.borrower_id) : undefined), CONTACT_CHANNEL_LABELS[log.channel], CONTACT_OUTCOME_LABELS[log.outcome], log.promise_to_pay_amount, log.promise_to_pay_date, log.promise_to_pay_date ? PROMISE_STATUS_LABELS[effectivePromiseStatus(log)] : '', log.next_followup_date, log.notes];
      }),
    );
  }
  function exportPromises() {
    downloadCsv(
      `aniyaman-promises-${csvStamp()}`,
      ['Loan no', 'Borrower', 'Promised amount', 'Promised date', 'Status', 'Contact channel', 'Next follow-up', 'Notes'],
      visiblePromises.map((log) => {
        const loan = loanMap.get(log.loan_id);
        return [
          loan?.loan_no,
          borrowerName(loan ? profiles.get(loan.borrower_id) : undefined),
          log.promise_to_pay_amount,
          log.promise_to_pay_date,
          PROMISE_STATUS_LABELS[effectivePromiseStatus(log)],
          CONTACT_CHANNEL_LABELS[log.channel],
          log.next_followup_date,
          log.notes,
        ];
      }),
    );
  }

  async function recordPayment(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    const loan = data.loans.find((item) => item.id === paymentForm.loanId);
    const amount = parseMoneyInput(paymentForm.amount);
    if (!canCollect || !user) {
      setError('Your role cannot record a staff-entered payment.');
      return;
    }
    if (!loan || !isPayableAmount(loan, amount)) {
      setError('Choose an active loan and enter an amount no greater than its outstanding balance.');
      return;
    }
    if (!paymentForm.channel || !paymentForm.reference.trim() || paymentForm.reference.trim().length < 4 || !paymentForm.paidOn || paymentForm.paidOn > phToday()) {
      setError('Enter the payment channel, a reference of at least 4 characters, and a valid payment date.');
      return;
    }
    if (!beginBusy('record-payment')) return;
    try {
      const result = await supabase.from('payments').insert({
        loan_id: loan.id,
        borrower_id: loan.borrower_id,
        amount: toDbAmount(amount),
        channel: paymentForm.channel,
        provider: paymentForm.provider.trim() || null,
        reference_number: paymentForm.reference.trim(),
        paid_on: paymentForm.paidOn,
      });
      if (result.error) {
        setError(getErrorMessage(result.error));
        return;
      }
      setSuccess('Payment recorded and placed in the verification queue. Verify it below to apply it to the loan.');
      setPaymentForm(EMPTY_PAYMENT);
      reload();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      endBusy();
    }
  }

  async function logCollection(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    if (!canCollect || !user) {
      setError('Your role cannot add collection logs.');
      return;
    }
    const loan = data.loans.find((item) => item.id === collectionForm.loanId);
    if (!loan || !collectionForm.notes.trim()) {
      setError('Choose a loan and enter notes for the collection contact.');
      return;
    }
    const promiseAmount = parseMoneyInput(collectionForm.promiseAmount);
    const promisedSchedule = collectionForm.scheduleId ? scheduleMap.get(collectionForm.scheduleId) : undefined;
    if (collectionForm.scheduleId && (!promisedSchedule || promisedSchedule.loan_id !== loan?.id)) {
      setError('Choose an installment belonging to the selected loan.');
      return;
    }
    if (collectionForm.outcome === 'promised_to_pay') {
      if (!collectionForm.promiseDate || !promiseAmount || promiseAmount.lte(0)) {
        setError('Enter the promised amount and payment date.');
        return;
      }
      const promiseLimit = promisedSchedule?.balance_due ?? loan.outstanding_balance;
      if (promiseAmount.gt(toDecimal(promiseLimit))) {
        setError(`Promised amount cannot exceed the remaining ${promisedSchedule ? 'installment' : 'loan'} balance of ${formatPHP(promiseLimit)}.`);
        return;
      }
    }
    if (
      (collectionForm.promiseDate && collectionForm.promiseDate < phToday()) ||
      (collectionForm.followupDate && collectionForm.followupDate < phToday())
    ) {
      setError('Promise and follow-up dates cannot be in the past.');
      return;
    }
    if (!beginBusy('log-collection')) return;
    try {
      const result = await supabase.from('collection_logs').insert({
        loan_id: loan.id,
        schedule_id: collectionForm.scheduleId || null,
        staff_id: user.id,
        channel: collectionForm.channel,
        outcome: collectionForm.outcome,
        promise_to_pay_date: collectionForm.outcome === 'promised_to_pay' ? collectionForm.promiseDate : null,
        promise_to_pay_amount: collectionForm.outcome === 'promised_to_pay' && promiseAmount ? toDbAmount(promiseAmount) : null,
        promise_status: collectionForm.outcome === 'promised_to_pay'
          ? collectionForm.promiseDate > phToday() ? 'expected' : 'pending'
          : null,
        notes: collectionForm.notes.trim(),
        next_followup_date: collectionForm.followupDate || null,
      });
      if (result.error) {
        setError(getErrorMessage(result.error));
        return;
      }
      setSuccess(`Collection contact logged for ${loan.loan_no}.`);
      setCollectionForm(EMPTY_COLLECTION);
      reload();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      endBusy();
    }
  }

  async function verifyPayment(payment: Payment, approve: boolean) {
    setError(null);
    setSuccess(null);
    const reason = rejectReasons[payment.id]?.trim() ?? '';
    if (!approve && reason.length < MIN_REJECTION_REMARK) {
      setError(`Write a clear reviewer remark (at least ${MIN_REJECTION_REMARK} characters) so the borrower knows what to fix.`);
      return;
    }

    if (!beginBusy(approve ? payment.id : `reject-${payment.id}`)) return;
    try {
      const result = await supabase.rpc('verify_payment', {
        p_payment_id: payment.id,
        p_approve: approve,
        p_reason: approve ? undefined : reason,
      });
      if (result.error) {
        const message = getErrorMessage(result.error);
        setError(/already (verified|rejected)/i.test(message) ? `${payment.payment_no} was already reviewed by someone else. The list has been refreshed.` : message);
        if (/already (verified|rejected)/i.test(message)) reload();
        return;
      }
      setSuccess(approve ? `${payment.payment_no} verified and applied to the repayment schedule.` : `${payment.payment_no} rejected.`);
      setExpandedPayment(null);
      reload();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      endBusy();
    }
  }

  async function updatePromiseStatus(log: CollectionLog, promiseStatus: PromiseStatus) {
    setError(null);
    setSuccess(null);
    if (!beginBusy(`promise-${log.id}`)) return;
    try {
      const result = await supabase
        .from('collection_logs')
        .update({ promise_status: promiseStatus })
        .eq('id', log.id)
        .eq('outcome', 'promised_to_pay')
        .select('id')
        .maybeSingle();
      if (result.error) {
        setError(getErrorMessage(result.error));
        return;
      }
      if (!result.data) {
        setError('The promise status was not updated. Refresh the collection list and try again.');
        return;
      }
      setSuccess(`Promise status updated to ${PROMISE_STATUS_LABELS[promiseStatus].toLowerCase()}.`);
      reload();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      endBusy();
    }
  }

  async function openPaymentProof(payment: Payment) {
    if (!payment.proof_path) return;
    setOpeningProofId(payment.id);
    setError(null);
    try {
      await openStoredFile(STORAGE_BUCKETS.paymentProofs, payment.proof_path);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setOpeningProofId(null);
    }
  }

  return (
    <div className="space-y-6">
      {error && <Alert tone="error">{error}</Alert>}
      {success && <Alert tone="success">{success}</Alert>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Active loans"
          value={activeLoans.length}
          onClick={() => focusLoanQueue('active')}
          ariaLabel="Show active loans in the collections queue"
          ariaPressed={section === 'queue' && dueFilter === 'active'}
          wrap
        />
        <Stat
          label="Overdue"
          value={Math.max(overdueLoans.length, overdueCount)}
          tone={overdueCount || overdueLoans.length ? 'danger' : undefined}
          onClick={() => focusLoanQueue('overdue')}
          ariaLabel="Show overdue loans in the collections queue"
          ariaPressed={section === 'queue' && dueFilter === 'overdue'}
          wrap
        />
        <Stat
          label="Due within 7 days"
          value={dueSoonCount}
          onClick={() => focusLoanQueue('soon')}
          ariaLabel="Show loans due within seven days in the collections queue"
          ariaPressed={section === 'queue' && dueFilter === 'soon'}
          wrap
        />
        <Stat
          label="Payments awaiting verification"
          value={pendingPayments.length}
          onClick={focusPaymentQueue}
          ariaLabel="Show payments awaiting verification"
          ariaPressed={section === 'payments' && paymentFilter === 'pending'}
          wrap
        />
      </div>

      <div role="tablist" aria-label="Collections sections" className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1">
        {([
          ...(canCollect || section === 'queue'
            ? [{ id: 'queue' as const, label: canCollect ? 'Collections queue' : 'Active and due loans' }]
            : []),
          { id: 'payments' as const, label: `Payment verification${pendingPayments.length ? ` (${pendingPayments.length})` : ''}` },
          ...(canCollect ? [{ id: 'logs' as const, label: 'Collection logs' }] : []),
        ]).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={section === item.id}
            onClick={() => setSection(item.id)}
            className={cx('min-h-11 flex-1 whitespace-nowrap rounded-lg px-4 text-sm font-semibold transition-colors', section === item.id ? 'bg-forest text-white' : 'text-ink-muted hover:bg-forest-soft hover:text-forest')}
          >
            {item.label}
          </button>
        ))}
      </div>

      {section === 'queue' && canCollect && (
        <div className="grid gap-5 xl:grid-cols-2">
          <Card>
            <h2 className="mb-4 text-lg font-semibold text-forest">Log a collection contact</h2>
            <form onSubmit={(event) => void logCollection(event)} className="space-y-4">
              <Field label="Loan" htmlFor="collection-loan" required>
                <Select
                  id="collection-loan"
                  value={collectionForm.loanId}
                  onChange={(event) => setCollectionForm((form) => ({ ...form, loanId: event.target.value, scheduleId: '' }))}
                >
                  <option value="">Select a loan…</option>
                  {data.loans.map((loan) => (
                    <option key={loan.id} value={loan.id}>
                      {loan.loan_no} · {borrowerName(profiles.get(loan.borrower_id))} · {formatPHP(loan.outstanding_balance)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Installment (optional)" htmlFor="collection-schedule">
                <Select
                  id="collection-schedule"
                  value={collectionForm.scheduleId}
                  onChange={(event) => setCollectionForm((form) => ({ ...form, scheduleId: event.target.value }))}
                  disabled={!collectionForm.loanId}
                >
                  <option value="">Whole loan / no specific installment</option>
                  {(schedulesByLoan.get(collectionForm.loanId) ?? []).map((schedule) => (
                    <option key={schedule.id} value={schedule.id}>
                      #{schedule.installment_no} · due {formatDate(schedule.due_date)} · {formatPHP(schedule.balance_due)}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Contact channel" htmlFor="collection-channel" required>
                  <Select
                    id="collection-channel"
                    value={collectionForm.channel}
                    onChange={(event) => setCollectionForm((form) => ({ ...form, channel: event.target.value as ContactChannel }))}
                  >
                    {(Object.keys(CONTACT_CHANNEL_LABELS) as ContactChannel[]).map((channel) => (
                      <option key={channel} value={channel}>{CONTACT_CHANNEL_LABELS[channel]}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Outcome" htmlFor="collection-outcome" required>
                  <Select
                    id="collection-outcome"
                    value={collectionForm.outcome}
                    onChange={(event) => setCollectionForm((form) => ({ ...form, outcome: event.target.value as ContactOutcome }))}
                  >
                    {(Object.keys(CONTACT_OUTCOME_LABELS) as ContactOutcome[]).map((outcome) => (
                      <option key={outcome} value={outcome}>{CONTACT_OUTCOME_LABELS[outcome]}</option>
                    ))}
                  </Select>
                </Field>
                {collectionForm.outcome === 'promised_to_pay' && (
                  <>
                    <Field label="Promised amount (₱)" htmlFor="promise-amount" required>
                      <TextInput id="promise-amount" inputMode="decimal" value={collectionForm.promiseAmount} onChange={(event) => setCollectionForm((form) => ({ ...form, promiseAmount: event.target.value }))} />
                    </Field>
                    <Field label="Promised payment date" htmlFor="promise-date" required>
                      <TextInput id="promise-date" type="date" min={phToday()} value={collectionForm.promiseDate} onChange={(event) => setCollectionForm((form) => ({ ...form, promiseDate: event.target.value }))} />
                    </Field>
                  </>
                )}
                <Field label="Next follow-up date" htmlFor="followup-date">
                  <TextInput id="followup-date" type="date" min={phToday()} value={collectionForm.followupDate} onChange={(event) => setCollectionForm((form) => ({ ...form, followupDate: event.target.value }))} />
                </Field>
              </div>
              <Field
                label={collectionForm.outcome === 'promised_to_pay' ? 'Promise / follow-up notes' : 'Contact notes'}
                htmlFor="collection-notes"
                hint={collectionForm.outcome === 'promised_to_pay' ? 'Record the agreed payment details and any follow-up context.' : undefined}
                required
              >
                <Textarea id="collection-notes" rows={3} maxLength={2000} value={collectionForm.notes} onChange={(event) => setCollectionForm((form) => ({ ...form, notes: event.target.value }))} />
              </Field>
              <Button type="submit" loading={busy === 'log-collection'} disabled={busy !== null}>Save collection log</Button>
            </form>
          </Card>

          <Card>
            <h2 className="mb-4 text-lg font-semibold text-forest">Record a payment</h2>
            <form onSubmit={(event) => void recordPayment(event)} className="space-y-4">
              <Field label="Loan" htmlFor="payment-loan" required>
                <Select id="payment-loan" value={paymentForm.loanId} onChange={(event) => setPaymentForm((form) => ({ ...form, loanId: event.target.value }))}>
                  <option value="">Select a loan…</option>
                  {data.loans.map((loan) => (
                    <option key={loan.id} value={loan.id}>
                      {loan.loan_no} · {borrowerName(profiles.get(loan.borrower_id))} · balance {formatPHP(loan.outstanding_balance)}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Amount paid (₱)" htmlFor="staff-payment-amount" required>
                  <TextInput id="staff-payment-amount" inputMode="decimal" value={paymentForm.amount} onChange={(event) => setPaymentForm((form) => ({ ...form, amount: event.target.value }))} />
                </Field>
                <Field label="Date paid" htmlFor="staff-payment-date" required>
                  <TextInput id="staff-payment-date" type="date" max={phToday()} value={paymentForm.paidOn} onChange={(event) => setPaymentForm((form) => ({ ...form, paidOn: event.target.value }))} />
                </Field>
                <Field label="Payment channel" htmlFor="staff-payment-channel" required>
                  <Select id="staff-payment-channel" value={paymentForm.channel} onChange={(event) => setPaymentForm((form) => ({ ...form, channel: event.target.value as PaymentChannel | '' }))}>
                    <option value="">Select…</option>
                    {(Object.keys(PAYMENT_CHANNEL_LABELS) as PaymentChannel[]).map((channel) => (
                      <option key={channel} value={channel}>{PAYMENT_CHANNEL_LABELS[channel]}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Bank, wallet or center" htmlFor="staff-payment-provider">
                  <>
                    <TextInput id="staff-payment-provider" list="staff-provider-options" maxLength={80} value={paymentForm.provider} onChange={(event) => setPaymentForm((form) => ({ ...form, provider: event.target.value }))} />
                    <datalist id="staff-provider-options">
                      {paymentForm.channel && PAYMENT_PROVIDERS[paymentForm.channel].map((name) => <option key={name} value={name} />)}
                    </datalist>
                  </>
                </Field>
              </div>
              <Field label="Reference number" htmlFor="staff-payment-reference" required>
                <TextInput id="staff-payment-reference" maxLength={64} value={paymentForm.reference} onChange={(event) => setPaymentForm((form) => ({ ...form, reference: event.target.value }))} />
              </Field>
              <p className="text-xs text-ink-muted">New records remain pending until verified below. Payment verification applies the amount oldest-installment-first.</p>
              <Button type="submit" loading={busy === 'record-payment'} disabled={busy !== null}>Record payment</Button>
            </form>
          </Card>
        </div>
      )}

      {section === 'queue' && (
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-forest">Active and due loans</h2>
            <p className="text-sm text-ink-muted">Open loan balances and unpaid installments.</p>
          </div>
          <Button variant="secondary" disabled={visibleLoans.length === 0} onClick={exportLoans}><Icon name="download" className="h-4 w-4" />Export CSV</Button>
        </div>
        <Card>
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_13rem_13rem]">
            <Field label="Search loans" htmlFor="loan-search">
              <TextInput id="loan-search" type="search" placeholder="Loan, borrower or mobile number" value={search} onChange={(event) => setSearch(event.target.value)} />
            </Field>
            <Field label="Due status" htmlFor="loan-due-filter">
              <Select id="loan-due-filter" value={dueFilter} onChange={(event) => setDueFilter(event.target.value as typeof dueFilter)}>
                <option value="all">All open loans</option>
                <option value="active">Active</option>
                <option value="overdue">Overdue</option>
                <option value="soon">Due within 7 days</option>
                <option value="credit_history_review">Credit History Review</option>
              </Select>
            </Field>
            <Field label="Sort by" htmlFor="loan-sort">
              <Select id="loan-sort" value={loanSort} onChange={(event) => setLoanSort(event.target.value as typeof loanSort)}>
                <option value="due">Next due date</option>
                <option value="balance">Highest balance</option>
                <option value="name">Borrower name</option>
              </Select>
            </Field>
          </div>
        </Card>
        {data.loans.length === 0 ? (
          <EmptyState title="No active or overdue loans">Open loans will appear here for collection follow-up.</EmptyState>
        ) : visibleLoans.length === 0 ? (
          <EmptyState title="No loans match these filters">Try another search or due status.</EmptyState>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {visibleLoans.map((loan) => {
              const person = profiles.get(loan.borrower_id);
              const dueSchedules = schedulesByLoan.get(loan.id) ?? [];
              return (
                <Card key={loan.id} className="min-w-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-1">
                        <p className="break-all font-semibold text-forest">{loan.loan_no}</p>
                        <CopyButton value={loan.loan_no} label="loan ID" />
                      </div>
                      <p className="mt-1 break-words text-sm text-ink-muted">{borrowerName(person)}</p>
                      {person?.mobile_number && <p className="text-sm text-ink-muted">{person.mobile_number}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={LOAN_STATUS_TONE[loan.status]}>{LOAN_STATUS_LABELS[loan.status]}</Badge>
                      {needsCreditHistoryReviewForLoan(loan, data.historyLoans) && <Badge tone="amber">Credit History Review</Badge>}
                    </div>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                    <div><dt className="text-xs text-ink-muted">Outstanding</dt><dd className="font-semibold tabular-nums">{formatPHP(loan.outstanding_balance)}</dd></div>
                    <div><dt className="text-xs text-ink-muted">Next due</dt><dd>{formatDate(loan.next_due_date)}</dd></div>
                  </dl>
                  {dueSchedules.length > 0 && (
                    <div className="mt-4 space-y-2 border-t border-line pt-3">
                      <p className="text-[0.8125rem] font-medium text-ink-muted">Unpaid installments</p>
                      {dueSchedules.slice(0, 3).map((schedule) => (
                        <div key={schedule.id} className="flex flex-wrap justify-between gap-2 text-sm">
                          <span>#{schedule.installment_no} · due {formatDate(schedule.due_date)}</span>
                          <span className={cx('tabular-nums font-medium', schedule.status === 'overdue' ? 'text-red-700' : 'text-ink')}>
                            {formatPHP(schedule.balance_due)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>
      )}

      {section === 'payments' && (
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-forest">Payment verification</h2>
            <p className="text-sm text-ink-muted">Review submissions and verify or reject pending payments.</p>
          </div>
          <Button variant="secondary" disabled={visiblePayments.length === 0} onClick={exportPayments}><Icon name="download" className="h-4 w-4" />Export CSV</Button>
        </div>
        <Card>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_13rem_13rem]">
            <Field label="Search payments" htmlFor="payment-search">
              <TextInput id="payment-search" type="search" placeholder="Payment, reference, loan or borrower" value={search} onChange={(event) => setSearch(event.target.value)} />
            </Field>
            <Field label="Payment status" htmlFor="payment-status-filter">
              <Select id="payment-status-filter" value={paymentFilter} onChange={(event) => setPaymentFilter(event.target.value as typeof paymentFilter)}>
                {PAYMENT_FILTERS.map((filter) => <option key={filter.value} value={filter.value}>{filter.label}</option>)}
              </Select>
            </Field>
            <Field label="Sort by" htmlFor="payment-sort">
              <Select id="payment-sort" value={paymentSort} onChange={(event) => setPaymentSort(event.target.value as typeof paymentSort)}>
                <option value="newest">Most recent</option>
                <option value="oldest">Oldest</option>
                <option value="amount">Highest amount</option>
              </Select>
            </Field>
          </div>
        </Card>
        {data.payments.length === 0 ? (
          <EmptyState title="No payments recorded">Borrower submissions and staff-entered payments will appear here.</EmptyState>
        ) : visiblePayments.length === 0 ? (
          <EmptyState title="No payments match these filters">Try another search or status.</EmptyState>
        ) : (
          <div className="space-y-3">
            {visiblePayments.map((payment) => {
              const loan = loanMap.get(payment.loan_id);
              const person = profiles.get(payment.borrower_id);
              const allocations = allocationsByPayment.get(payment.id) ?? [];
              const expanded = expandedPayment === payment.id;
              return (
                <Card key={payment.id} className="min-w-0 !p-0 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setExpandedPayment(expanded ? null : payment.id)}
                    aria-expanded={expanded}
                    className="flex min-h-14 w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left hover:bg-canvas sm:px-5"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <MethodBadge channel={payment.channel} provider={payment.provider} size="md" />
                      <span className="min-w-0">
                        <span className="flex min-w-0 flex-wrap items-center gap-1">
                          <span className="block break-all text-sm font-semibold text-ink">{payment.payment_no}</span>
                          <CopyButton value={payment.payment_no} label="payment ID" />
                        </span>
                        <span className="mt-1 block break-words text-xs text-ink-muted">
                          {payment.provider ? `${payment.provider} · ` : ''}{borrowerName(person)} · {loan?.loan_no ?? 'Loan'} · {formatDate(payment.paid_on)}
                        </span>
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold tabular-nums">{formatPHP(payment.amount)}</span>
                      <Badge tone={PAYMENT_STATUS_TONE[payment.status]}>{PAYMENT_STATUS_LABELS[payment.status]}</Badge>
                    </span>
                  </button>
                  {expanded && (
                    <div className="space-y-4 border-t border-line bg-canvas px-4 py-4 sm:px-5">
                      <dl className="grid gap-x-5 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                        <div><dt className="text-xs text-ink-muted">Channel / provider</dt><dd><MethodLabel channel={payment.channel} provider={payment.provider} /></dd></div>
                        <div><dt className="text-xs text-ink-muted">Reference</dt><dd className="break-all">{payment.reference_number}</dd></div>
                        <div><dt className="text-xs text-ink-muted">Submitted</dt><dd>{formatDateTime(payment.created_at)}</dd></div>
                        <div><dt className="text-xs text-ink-muted">Verified</dt><dd>{formatDateTime(payment.verified_at)}</dd></div>
                      </dl>
                      <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => setReceipt({ payment, loan: loan ?? undefined, borrowerName: borrowerName(person), borrowerEmail: person?.email, borrowerMobile: person?.mobile_number, allocations: allocations.map((allocation) => ({ allocation, schedule: scheduleMap.get(allocation.schedule_id) })) })}>
                        <Icon name="download" className="h-4 w-4" />Receipt
                      </Button>
                      {payment.proof_path && (
                        <Button variant="secondary" loading={openingProofId === payment.id} disabled={openingProofId !== null} onClick={() => void openPaymentProof(payment)}>
                          View payment proof
                        </Button>
                      )}
                      </div>
                      {payment.status === 'rejected' && payment.rejection_reason && (
                        <Alert tone="error" title="Reviewer remarks shown to the borrower">{payment.rejection_reason}</Alert>
                      )}
                      {payment.status === 'pending' && (
                        <div className="space-y-3">
                          <p className="text-sm text-ink">Verify only after matching the amount and reference against the receipt.</p>
                          <Field label="Rejection reason (required to reject)" htmlFor={`reject-${payment.id}`} hint={`The borrower sees this exactly as written. Say what to fix, e.g. wrong amount, unreadable receipt or reference does not match. At least ${MIN_REJECTION_REMARK} characters.`}>
                            <Textarea
                              id={`reject-${payment.id}`}
                              rows={2}
                              maxLength={1000}
                              value={rejectReasons[payment.id] ?? ''}
                              onChange={(event) => setRejectReasons((reasons) => ({ ...reasons, [payment.id]: event.target.value }))}
                            />
                          </Field>
                          <div className="flex flex-wrap gap-2">
                            <Button loading={busy === payment.id} disabled={busy !== null} onClick={() => void verifyPayment(payment, true)}>Verify payment</Button>
                            <Button
                              variant="danger"
                              loading={busy === `reject-${payment.id}`}
                              disabled={busy !== null || (rejectReasons[payment.id] ?? '').trim().length < MIN_REJECTION_REMARK}
                              onClick={() => void verifyPayment(payment, false)}
                            >
                              Reject payment
                            </Button>
                          </div>
                        </div>
                      )}
                      {payment.status === 'verified' && (
                        <div>
                          <h3 className="mb-2 text-sm font-semibold text-ink">Payment allocations</h3>
                          {allocations.length === 0 ? (
                            <p className="text-sm text-ink-muted">No allocation rows are available for this payment.</p>
                          ) : (
                            <ul className="space-y-2">
                              {allocations.map((allocation) => {
                                const schedule = scheduleMap.get(allocation.schedule_id);
                                return (
                                  <li key={allocation.id} className="flex flex-wrap justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm">
                                    <span>Installment #{schedule?.installment_no ?? '—'} · due {formatDate(schedule?.due_date)}</span>
                                    <span className="text-right tabular-nums">
                                      {formatPHP(allocation.amount_applied)} <span className="text-xs text-ink-muted">(principal {formatPHP(allocation.principal_applied)}, interest {formatPHP(allocation.interest_applied)})</span>
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>
      )}

      {section === 'logs' && canCollect && (
        <section className="space-y-5">
          <div className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-forest">Promise-to-Pay tracker</h2>
                <p className="text-sm text-ink-muted">Monitor agreed amounts and dates. Past-due promises without a final status are shown as pending.</p>
              </div>
              <Button variant="secondary" disabled={visiblePromises.length === 0} onClick={exportPromises}>
                <Icon name="download" className="h-4 w-4" />Export promises
              </Button>
            </div>
            <Card>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_13rem]">
                <Field label="Search promises" htmlFor="promise-search">
                  <TextInput id="promise-search" type="search" placeholder="Loan, borrower or note" value={promiseSearch} onChange={(event) => { setPromiseSearch(event.target.value); setPromisePage(0); }} />
                </Field>
                <Field label="Promise status" htmlFor="promise-status-filter">
                  <Select id="promise-status-filter" value={promiseStatusFilter} onChange={(event) => { setPromiseStatusFilter(event.target.value as PromiseStatus | 'all'); setPromisePage(0); }}>
                    <option value="all">All promises</option>
                    {(Object.keys(PROMISE_STATUS_LABELS) as PromiseStatus[]).map((status) => (
                      <option key={status} value={status}>{PROMISE_STATUS_LABELS[status]}</option>
                    ))}
                  </Select>
                </Field>
              </div>
            </Card>
            {promises.length === 0 ? (
              <EmptyState title="No payment promises recorded">When a borrower promises a payment, record the amount, date and follow-up notes in the collection queue.</EmptyState>
            ) : visiblePromises.length === 0 ? (
              <EmptyState title="No promises match these filters">Try another search or status.</EmptyState>
            ) : (
              <div className="grid min-w-0 gap-3 xl:grid-cols-2">
                {visiblePromisePage.map((log) => {
                  const loan = loanMap.get(log.loan_id);
                  const person = loan ? profiles.get(loan.borrower_id) : undefined;
                  const status = effectivePromiseStatus(log);
                  return (
                    <Card key={log.id} className="min-w-0">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="break-all text-sm font-semibold text-forest">{loan?.loan_no ?? 'Loan'}</p>
                          <p className="break-words text-sm text-ink">{borrowerName(person)}</p>
                        </div>
                        <Badge tone={PROMISE_STATUS_TONES[status]}>{PROMISE_STATUS_LABELS[status]}</Badge>
                      </div>
                      <dl className="mt-3 grid grid-cols-2 gap-3">
                        <div>
                          <dt className="text-xs text-ink-muted">Promised amount</dt>
                          <dd className="text-sm font-semibold tabular-nums">{log.promise_to_pay_amount === null ? 'Not recorded' : formatPHP(log.promise_to_pay_amount)}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-ink-muted">Promised date</dt>
                          <dd className="text-sm tabular-nums">{log.promise_to_pay_date ? formatDate(log.promise_to_pay_date) : '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-ink-muted">Contact / follow-up</dt>
                          <dd className="text-sm">{CONTACT_CHANNEL_LABELS[log.channel]}{log.next_followup_date ? ` · ${formatDate(log.next_followup_date)}` : ''}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-ink-muted">Recorded</dt>
                          <dd className="text-sm">{formatDateTime(log.contacted_at)}</dd>
                        </div>
                      </dl>
                      <p className="mt-3 break-words rounded-lg bg-canvas px-3 py-2 text-sm">{log.notes}</p>
                      <Field label={`Promise status for ${loan?.loan_no ?? 'loan'}`} htmlFor={`promise-status-${log.id}`} className="mt-3">
                        <Select
                          id={`promise-status-${log.id}`}
                          value={status}
                          disabled={busy !== null}
                          onChange={(event) => void updatePromiseStatus(log, event.target.value as PromiseStatus)}
                        >
                          {(Object.keys(PROMISE_STATUS_LABELS) as PromiseStatus[]).map((option) => (
                            <option key={option} value={option}>{PROMISE_STATUS_LABELS[option]}</option>
                          ))}
                        </Select>
                      </Field>
                    </Card>
                  );
                })}
              </div>
            )}
            {visiblePromises.length > promisePageSize && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-ink-muted">
                  Showing {currentPromisePage * promisePageSize + 1}–{Math.min((currentPromisePage + 1) * promisePageSize, visiblePromises.length)} of {visiblePromises.length} promises
                </p>
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={currentPromisePage === 0} onClick={() => setPromisePage(currentPromisePage - 1)}>Previous</Button>
                  <Button variant="secondary" disabled={currentPromisePage === lastPromisePage} onClick={() => setPromisePage(currentPromisePage + 1)}>Next</Button>
                </div>
              </div>
            )}
          </div>

          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-forest">Recent collection logs</h2>
            <Button variant="secondary" disabled={data.logs.length === 0} onClick={exportLogs}><Icon name="download" className="h-4 w-4" />Export CSV</Button>
          </div>
          {data.logs.length === 0 ? (
            <EmptyState title="No collection contacts logged yet">Your collection activity will appear here.</EmptyState>
          ) : (
            <div className="space-y-2">
              {data.logs.map((log) => {
                const loan = loanMap.get(log.loan_id);
                const person = loan ? profiles.get(loan.borrower_id) : undefined;
                return (
                  <Card key={log.id} className="!p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-ink">
                          {loan?.loan_no ?? 'Loan'} · {borrowerName(person)}
                        </p>
                        <p className="mt-1 break-words text-sm text-ink">{log.notes}</p>
                      </div>
                      <Badge>{CONTACT_OUTCOME_LABELS[log.outcome]}</Badge>
                    </div>
                    <p className="mt-2 text-xs text-ink-muted">
                      {CONTACT_CHANNEL_LABELS[log.channel]} · {formatDateTime(log.contacted_at)}
                      {log.promise_to_pay_date ? ` · promised ${formatDate(log.promise_to_pay_date)}` : ''}
                      {log.next_followup_date ? ` · follow-up ${formatDate(log.next_followup_date)}` : ''}
                    </p>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      )}
      <PaymentReceiptModal data={receipt} onClose={() => setReceipt(null)} />
    </div>
  );
}

const TAB_TITLES: Record<WorkspaceTab, { title: string; subtitle: string }> = {
  overview: { title: 'Administrator dashboard', subtitle: 'Live application, loan, payment and repayment analytics from Supabase.' },
  credit: { title: 'Credit evaluation', subtitle: 'Review applications, check documents and record credit decisions.' },
  collections: { title: 'Collections & payments', subtitle: 'Follow up on open loans, verify borrower payments and log collection contacts.' },
  products: { title: 'Loan products', subtitle: 'View and manage borrower loan product offerings.' },
  audit: { title: 'Audit activity', subtitle: 'Live workspace activity for account security, profiles, agricultural lending and administration.' },
  profile: { title: 'My profile', subtitle: 'Your account details and sign-in security.' },
};

function WorkspaceStatButton({
  label,
  value,
  ariaLabel,
  onClick,
}: {
  label: string;
  value: number;
  ariaLabel: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      className="relative min-w-0 overflow-hidden rounded-2xl border border-line bg-surface p-4 pl-5 text-left shadow-card transition-all hover:-translate-y-0.5 hover:border-forest/40 hover:shadow-lift focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop sm:p-5 sm:pl-6"
    >
      <span aria-hidden="true" className="absolute inset-y-3 left-0 w-1 rounded-r-full bg-crop" />
      <span className="block truncate text-[0.8125rem] font-medium text-ink-muted">{label}</span>
      <span className="mt-1.5 block truncate text-xl font-semibold text-forest tabular-nums sm:text-2xl" style={{ fontFamily: 'var(--font-display)' }}>
        {value.toLocaleString()}
      </span>
    </button>
  );
}

export default function StaffWorkspace() {
  const { data, loading, error, reload, canEvaluate, canCollect, canAudit, canViewActivity } = useStaffData();
  const [params, setParams] = useSearchParams();

  const available = useMemo(() => {
    const list: WorkspaceTab[] = [];
    if (canAudit) list.push('overview');
    if (canEvaluate) list.push('credit');
    if (canCollect || canEvaluate) list.push('collections');
    if (canEvaluate || canCollect || canAudit) list.push('products');
    if (canViewActivity) list.push('audit');
    list.push('profile');
    return list;
  }, [canEvaluate, canCollect, canAudit, canViewActivity]);

  const requested = params.get('tab') as WorkspaceTab | null;
  const selectedTab: WorkspaceTab = requested && available.includes(requested) ? requested : available[0];
  const select = (tab: WorkspaceTab) => setParams({ tab }, { replace: true });

  const pendingApplications = data?.applications.filter((a) => (PENDING_APPLICATION_STATUSES as readonly string[]).includes(a.status)).length ?? 0;
  const openLoans = data?.loans.length ?? 0;
  const pendingPayments = data?.payments.filter((payment) => payment.status === 'pending').length ?? 0;

  const items: ShellNavItem[] = available.map((tab) => ({
    key: tab,
    label: tab === 'overview' ? 'Dashboard' : tab === 'credit' ? 'Credit evaluation' : tab === 'collections' ? 'Collections & payments' : tab === 'products' ? 'Loan products' : tab === 'audit' ? 'Audit activity' : 'Profile',
    icon: tab === 'overview' ? 'home' : tab === 'credit' ? 'clipboard' : tab === 'collections' ? 'coins' : tab === 'products' ? 'leaf' : tab === 'audit' ? 'shield' : 'user',
    active: tab === selectedTab,
    onSelect: () => select(tab),
    badge: tab === 'credit' ? pendingApplications : tab === 'collections' ? pendingPayments : undefined,
  }));

  const heading = TAB_TITLES[selectedTab];

  return (
    <AppShell items={items} workspaceLabel="Staff workspace">
      <div className="space-y-6">
        {selectedTab !== 'profile' && <PageHeader title={heading.title} subtitle={heading.subtitle} />}

        {selectedTab === 'overview' && canAudit ? (
          <AdminDashboard />
        ) : selectedTab === 'products' ? (
          <AdminLoanProducts />
        ) : selectedTab === 'profile' ? (
          <ProfilePage />
        ) : loading && !data ? (
          <PageLoader label="Loading staff workspace…" />
        ) : error && !data ? (
          <ErrorState title="Could not load the staff workspace" message={error} onRetry={reload} />
        ) : data ? (
          <>
            {error && (
              <Alert tone="warning" title="Showing the last loaded data">
                The latest refresh failed: {error}{' '}
                <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={reload}>Try again</button>
              </Alert>
            )}
            {selectedTab !== 'collections' && (
              selectedTab === 'audit' ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  {canEvaluate && (
                    <WorkspaceStatButton
                      label="Applications in queue"
                      value={pendingApplications}
                      ariaLabel="Open Credit evaluation and show submitted applications"
                      onClick={() => setParams({ tab: 'credit', applicationStatus: 'submitted' }, { replace: true })}
                    />
                  )}
                  <WorkspaceStatButton
                    label="Active or overdue loans"
                    value={openLoans}
                    ariaLabel="Open Collections and payments to view active or overdue loans"
                    onClick={() => setParams({ tab: 'collections', collectionSection: 'queue' }, { replace: true })}
                  />
                  <WorkspaceStatButton
                    label="Payments awaiting verification"
                    value={pendingPayments}
                    ariaLabel="Open Collections and payments and show payments awaiting verification"
                    onClick={() => setParams({ tab: 'collections', collectionSection: 'payments', paymentStatus: 'pending' }, { replace: true })}
                  />
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-3">
                  {canEvaluate && <Stat label="Applications in queue" value={pendingApplications} />}
                  <Stat label="Active or overdue loans" value={openLoans} />
                  <Stat label="Payments awaiting verification" value={pendingPayments} />
                </div>
              )
            )}
            {selectedTab === 'credit' && canEvaluate ? (
              <CreditEvaluationView key={params.get('applicationId') ?? 'queue'} data={data} reload={reload} />
            ) : selectedTab === 'audit' && canViewActivity ? (
              <ActivityLogView />
            ) : (
              <CollectionsView
                key={`${params.get('collectionSection') ?? ''}:${params.get('paymentStatus') ?? ''}:${params.get('paymentId') ?? ''}`}
                data={data}
                reload={reload}
                canCollect={canCollect}
              />
            )}
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
