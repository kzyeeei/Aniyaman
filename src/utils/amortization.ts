import Decimal from 'decimal.js';
import type { Loan, LoanProduct, PaymentAmountOption, ScheduleRow } from '../types/domain';
import { roundMoney, toDecimal, type MoneyInput } from './money';

/*
 * Single source of truth for loan and payment figures.
 * Every screen (products estimator, application form, applications list, loan pages, payment form,
 * staff payment entry) calls these helpers instead of doing its own arithmetic, so the installment,
 * remaining balance, "1x installment" and "Full payment" numbers can never drift apart.
 * All results are Decimal values rounded to whole centavos.
 */

/** Product-approved application terms within AniYaman's 6–24 month limit. */
export function productTermOptions(product: Pick<LoanProduct, 'min_term_months' | 'max_term_months' | 'allowed_terms'>): number[] {
  const listed = (product.allowed_terms ?? []).filter((term) => Number.isInteger(term) && term > 0);
  const terms = listed.length
    ? listed
    : Array.from({ length: Math.max(0, product.max_term_months - product.min_term_months + 1) }, (_, i) => product.min_term_months + i);
  return [...new Set(terms)]
    .filter((term) => term >= 6 && term <= 24 && term >= product.min_term_months && term <= product.max_term_months)
    .sort((a, b) => a - b);
}

/** "6–24 months" for a continuous range, "6, 12, 24 months" for a list, "12 months" for one term. */
export function formatTermRange(terms: readonly number[]): string {
  if (terms.length === 0) return '—';
  const first = terms[0];
  const last = terms[terms.length - 1];
  if (terms.length === 1) return `${first} month${first === 1 ? '' : 's'}`;
  const continuous = terms.every((term, i) => i === 0 || term === terms[i - 1] + 1);
  return continuous ? `${first}–${last} months` : `${terms.join(', ')} months`;
}

/** Mirrors public.calc_installment(): equal installments on a declining balance, rounded to centavos. */
export function calcInstallment(principal: MoneyInput, annualRatePct: MoneyInput, termMonths: number): Decimal {
  const p = toDecimal(principal);
  const n = Math.max(0, Math.floor(termMonths));
  if (n <= 0) return new Decimal(0);
  const r = toDecimal(annualRatePct).div(1200);
  if (r.isZero()) return p.div(n).toDecimalPlaces(2);
  return p.times(r).div(new Decimal(1).minus(new Decimal(1).plus(r).pow(-n))).toDecimalPlaces(2);
}

export interface EstimateRow {
  no: number;
  interest: Decimal;
  principal: Decimal;
  payment: Decimal;
  balance: Decimal;
}
export interface Estimate {
  installment: Decimal;
  totalInterest: Decimal;
  totalPayable: Decimal;
  rows: EstimateRow[];
}

/** Mirrors public.build_repayment_schedule(): the last installment absorbs rounding drift. */
export function estimateLoan(principal: MoneyInput, annualRatePct: MoneyInput, termMonths: number): Estimate {
  const installment = calcInstallment(principal, annualRatePct, termMonths);
  const r = toDecimal(annualRatePct).div(1200);
  let balance = toDecimal(principal);
  let totalInterest = new Decimal(0);
  const rows: EstimateRow[] = [];
  for (let no = 1; no <= termMonths; no += 1) {
    const interest = balance.times(r).toDecimalPlaces(2);
    const prin = no === termMonths ? balance : installment.minus(interest).toDecimalPlaces(2);
    balance = balance.minus(prin);
    totalInterest = totalInterest.plus(interest);
    rows.push({ no, interest, principal: prin, payment: interest.plus(prin), balance });
  }
  return { installment, totalInterest, totalPayable: toDecimal(principal).plus(totalInterest), rows };
}

export interface AllocationPreviewRow {
  scheduleId: string;
  installmentNo: number;
  dueDate: string;
  interest: Decimal;
  principal: Decimal;
  total: Decimal;
  settles: boolean;
}

/**
 * Mirrors public.verify_payment(): oldest installment first, interest before principal.
 * This is only a preview. The database applies the real allocation when staff verify the payment.
 */
export function previewAllocation(schedule: ScheduleRow[], amount: Decimal): AllocationPreviewRow[] {
  let remaining = amount;
  const out: AllocationPreviewRow[] = [];
  const open = schedule.filter((row) => row.status !== 'paid').sort((a, b) => a.installment_no - b.installment_no);
  for (const row of open) {
    if (remaining.lte(0)) break;
    const interestLeft = toDecimal(row.interest_due).minus(toDecimal(row.interest_paid));
    const principalLeft = toDecimal(row.principal_due).minus(toDecimal(row.principal_paid));
    const interest = Decimal.min(remaining, Decimal.max(interestLeft, 0));
    remaining = remaining.minus(interest);
    const principal = Decimal.min(remaining, Decimal.max(principalLeft, 0));
    remaining = remaining.minus(principal);
    if (interest.plus(principal).gt(0)) {
      out.push({
        scheduleId: row.id,
        installmentNo: row.installment_no,
        dueDate: row.due_date,
        interest,
        principal,
        total: interest.plus(principal),
        settles: interest.gte(interestLeft) && principal.gte(principalLeft),
      });
    }
  }
  return out;
}

type BalanceFields = Pick<Loan, 'outstanding_balance'>;

/** What the borrower still owes on a loan (principal + unpaid interest). The database column is the authority. */
export function remainingBalance(loan: BalanceFields): Decimal {
  return roundMoney(loan.outstanding_balance);
}

/** Quick-select amounts for the payment form. "installment" never exceeds what is still owed. */
export function loanPaymentAmounts(loan: BalanceFields & Pick<Loan, 'installment_amount'>): Record<PaymentAmountOption, Decimal> {
  const full = remainingBalance(loan);
  return { installment: Decimal.min(roundMoney(loan.installment_amount), full), full };
}

/** The amount shown as "next payment" anywhere in the app. Same number as the 1x installment card. */
export function nextPaymentAmount(loan: BalanceFields & Pick<Loan, 'installment_amount'>): Decimal {
  return loanPaymentAmounts(loan).installment;
}

/** True when `amount` is a positive centavo amount that does not exceed the remaining balance. */
export function isPayableAmount(loan: BalanceFields, amount: Decimal | null): amount is Decimal {
  return !!amount && amount.gt(0) && amount.lte(remainingBalance(loan));
}
