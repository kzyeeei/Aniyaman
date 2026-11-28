import type { Database } from './database.types';

type PublicSchema = Database['public'];
type TableMap = PublicSchema['Tables'];
type EnumMap = PublicSchema['Enums'];

/* ---------- Row / Insert / Update types (derived from generated types) ---------- */
export type Profile = TableMap['profiles']['Row'] & { avatar_path: string | null };
export type ProfileUpdate = TableMap['profiles']['Update'] & { avatar_path?: string | null };
/** `allowed_terms` was added by a later migration and is not in the generated types yet. */
export type LoanProduct = TableMap['loan_products']['Row'] & { allowed_terms?: number[] | null };
export type LoanApplication = TableMap['loan_applications']['Row'];
export type LoanApplicationUpdate = TableMap['loan_applications']['Update'];
export type ApplicationDocument = TableMap['application_documents']['Row'];
export type PromiseStatus = 'expected' | 'pending' | 'kept' | 'broken';
export type CollectionLog = TableMap['collection_logs']['Row'] & {
  promise_to_pay_amount: number | null;
  promise_status: PromiseStatus | null;
};
export type Loan = TableMap['loans']['Row'];
export type ScheduleRow = TableMap['repayment_schedule']['Row'];
export type Payment = TableMap['payments']['Row'];
export type PaymentAllocation = TableMap['payment_allocations']['Row'];

/* ---------- Enums ---------- */
export type UserRole = EnumMap['user_role'];
export type LoanType = EnumMap['loan_type'];
export type DocumentType = EnumMap['document_type'];
export type LivelihoodType = EnumMap['livelihood_type'];
export type ApplicationStatus = EnumMap['application_status'];
export type LoanStatus = EnumMap['loan_status'];
export type ScheduleStatus = EnumMap['schedule_status'];
export type PaymentStatus = EnumMap['payment_status'];
export type PaymentChannel = EnumMap['payment_channel'];
export type ContactChannel = EnumMap['contact_channel'];
export type ContactOutcome = EnumMap['contact_outcome'];
export type CreditEvaluation = TableMap['credit_evaluations']['Row'];
export type Notification = TableMap['notifications']['Row'];
export type NotificationType = EnumMap['notification_type'];

export interface UnderwritingChecklist {
  identity_address_reviewed: boolean;
  income_documents_reviewed: boolean;
  credit_history_reviewed: boolean;
  repayment_capacity_confirmed: boolean;
  terms_and_schedule_reviewed: boolean;
}

export interface AdminDashboardAnalytics {
  applications_total: number;
  applications_draft: number;
  applications_submitted: number;
  applications_under_review: number;
  applications_approved: number;
  applications_rejected: number;
  applications_cancelled: number;
  loans_total: number;
  loans_active: number;
  loans_overdue: number;
  loans_fully_paid: number;
  loans_closed: number;
  principal_total: number;
  paid_total: number;
  outstanding_total: number;
  pending_payments: number;
  pending_payment_amount: number;
  installments_total: number;
  overdue_installments: number;
  overdue_balance: number;
  overdue_1_30_count: number;
  overdue_1_30_balance: number;
  overdue_31_60_count: number;
  overdue_31_60_balance: number;
  overdue_61_plus_count: number;
  overdue_61_plus_balance: number;
}

export interface AdminPortfolioAccount {
  loan_id: string;
  loan_no: string;
  borrower_name: string;
  loan_status: LoanStatus;
  principal: number;
  total_paid: number;
  outstanding_balance: number;
  overdue_installments: number;
  overdue_balance: number;
  next_due_date: string | null;
}

export interface AdminPortfolioMonitoring {
  portfolio_loans: number;
  principal_total: number;
  paid_total: number;
  outstanding_total: number;
  current_installments: number;
  current_balance: number;
  overdue_installments: number;
  overdue_balance: number;
  overdue_1_30_count: number;
  overdue_1_30_balance: number;
  overdue_31_60_count: number;
  overdue_31_60_balance: number;
  overdue_61_90_count: number;
  overdue_61_90_balance: number;
  overdue_91_plus_count: number;
  overdue_91_plus_balance: number;
  top_outstanding_accounts: AdminPortfolioAccount[];
  top_overdue_accounts: AdminPortfolioAccount[];
}

export type Tone = 'green' | 'amber' | 'red' | 'blue' | 'gray';

/* ---------- Labels ---------- */
export const LOAN_TYPE_LABELS: Record<LoanType, string> = {
  crop_production: 'Crop production',
  farm_equipment: 'Farm equipment',
  livestock_poultry: 'Livestock & poultry',
  agri_business_capital: 'Agri-business capital',
};

export const DOCUMENT_LABELS: Record<DocumentType, string> = {
  valid_id: 'ID Proof (government-issued ID)',
  proof_of_address: 'Address Proof',
  land_document: 'Land document (title, tax declaration, lease)',
  proof_of_income: 'Income Proof',
  farm_plan: 'Farm plan',
  supplier_quotation: 'Supplier quotation',
  business_permit: 'Business permit',
  barangay_certification: 'Barangay certification',
  other: 'Other supporting document',
};

export const LIVELIHOOD_LABELS: Record<LivelihoodType, string> = {
  farmer: 'Farmer',
  livestock_raiser: 'Livestock raiser',
  agri_business_owner: 'Agri-business owner',
  employed: 'Employed',
  other: 'Other',
};

/** Livelihoods that show the farm / business fields on the application form. */
export const FARM_LIVELIHOODS: readonly LivelihoodType[] = ['farmer', 'livestock_raiser', 'agri_business_owner'];

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  under_review: 'Under review',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};
export const APPLICATION_STATUS_TONE: Record<ApplicationStatus, Tone> = {
  draft: 'gray',
  submitted: 'blue',
  under_review: 'amber',
  approved: 'green',
  rejected: 'red',
  cancelled: 'gray',
};

export const LOAN_STATUS_LABELS: Record<LoanStatus, string> = {
  active: 'Active',
  overdue: 'Overdue',
  fully_paid: 'Fully paid',
  closed: 'Closed',
};
export const LOAN_STATUS_TONE: Record<LoanStatus, Tone> = {
  active: 'green',
  overdue: 'red',
  fully_paid: 'blue',
  closed: 'gray',
};
/** The two quick-select payment amounts offered on the borrower payment form. */
export type PaymentAmountOption = 'installment' | 'full';
export const PAYMENT_AMOUNT_OPTIONS: readonly { id: PaymentAmountOption; label: string; description: string }[] = [
  { id: 'installment', label: '1x monthly installment', description: 'Pay one scheduled installment' },
  { id: 'full', label: 'Full payment', description: 'Settle the full remaining balance' },
];

/** Loans that can still receive payments. */
export const OPEN_LOAN_STATUSES: readonly LoanStatus[] = ['active', 'overdue'];

export const SCHEDULE_STATUS_LABELS: Record<ScheduleStatus, string> = {
  pending: 'Upcoming',
  partial: 'Partly paid',
  paid: 'Paid',
  overdue: 'Overdue',
};
export const SCHEDULE_STATUS_TONE: Record<ScheduleStatus, Tone> = {
  pending: 'gray',
  partial: 'amber',
  paid: 'green',
  overdue: 'red',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: 'Awaiting verification',
  verified: 'Verified',
  rejected: 'Rejected',
};
export const PAYMENT_STATUS_TONE: Record<PaymentStatus, Tone> = {
  pending: 'amber',
  verified: 'green',
  rejected: 'red',
};

export const PAYMENT_CHANNEL_LABELS: Record<PaymentChannel, string> = {
  online_banking: 'Online banking',
  e_wallet: 'E-wallet',
  payment_center: 'Payment center',
};

/** Suggested providers per channel (stored as free text in payments.provider). */
export const PAYMENT_PROVIDERS: Record<PaymentChannel, readonly string[]> = {
  online_banking: ['BDO', 'BPI', 'Landbank', 'Metrobank', 'UnionBank'],
  e_wallet: ['GCash', 'Maya', 'QRPh'],
  payment_center: ['Bayad Center', 'Cebuana Lhuillier', 'Palawan Express', '7-Eleven (CLiQQ)'],
};

export const CONTACT_CHANNEL_LABELS: Record<ContactChannel, string> = {
  phone_call: 'Phone call',
  sms: 'SMS',
  email: 'Email',
  in_person: 'In person',
  messenger: 'Messenger',
};

export const CONTACT_OUTCOME_LABELS: Record<ContactOutcome, string> = {
  reached: 'Reached',
  no_answer: 'No answer',
  promised_to_pay: 'Promised to pay',
  refused: 'Refused',
  wrong_number: 'Wrong number',
  paid: 'Paid',
};

export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  payment_reminder: 'Payment reminder',
  overdue_alert: 'Overdue alert',
  application_update: 'Application update',
  payment_update: 'Payment update',
  loan_product_update: 'New loan product',
  general: 'General',
};
