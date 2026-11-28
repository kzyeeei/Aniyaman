import { useMemo, useState } from 'react';
import { Field, TextInput } from './ui';
import { cx } from './ui-utils';
import { estimateLoan, formatTermRange } from '../utils/amortization';
import { formatPHP, parseMoneyInput, sanitizeMoneyTyping } from '../utils/money';

interface Props {
  minAmount: number;
  maxAmount: number;
  /** Selectable terms for the product (see productTermOptions). */
  terms: readonly number[];
  annualRate: number;
  idPrefix: string;
}

/** Interactive estimator. Uses the shared amortization helper, so the figure matches the application form and the real schedule. */
export default function RepaymentEstimator({ minAmount, maxAmount, terms, annualRate, idPrefix }: Props) {
  const [amountText, setAmountText] = useState(String(minAmount));
  const [termIndex, setTermIndex] = useState(0);
  const term = terms[Math.min(termIndex, terms.length - 1)] ?? 0;
  const [showSchedule, setShowSchedule] = useState(false);

  const amount = parseMoneyInput(amountText);
  const amountError = !amount || amount.lte(0)
    ? 'Enter an amount in pesos.'
    : amount.lt(minAmount) || amount.gt(maxAmount)
      ? `Amount must be between ${formatPHP(minAmount)} and ${formatPHP(maxAmount)}.`
      : null;
  const estimate = useMemo(() => (amount && !amountError && term > 0 ? estimateLoan(amount, annualRate, term) : null), [amount, amountError, annualRate, term]);

  return (
    <div className="space-y-4 rounded-xl border border-line bg-canvas p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Loan amount (₱)" htmlFor={`${idPrefix}-amount`} error={amountError ?? undefined}>
          <TextInput id={`${idPrefix}-amount`} inputMode="decimal" value={amountText} onChange={(e) => setAmountText(sanitizeMoneyTyping(e.target.value))} invalid={!!amountError} />
        </Field>
        <div>
          <label htmlFor={`${idPrefix}-term`} className="mb-1 flex items-baseline justify-between text-sm font-medium text-ink">
            <span>Term</span>
            <span className="tabular-nums text-forest">{formatTermRange([term])}</span>
          </label>
          <input
            id={`${idPrefix}-term`}
            type="range"
            min={0}
            max={Math.max(terms.length - 1, 0)}
            step={1}
            value={Math.min(termIndex, Math.max(terms.length - 1, 0))}
            disabled={terms.length < 2}
            onChange={(e) => setTermIndex(Number(e.target.value))}
            className="h-11 w-full accent-forest"
          />
          <div className="flex justify-between text-xs text-ink-muted tabular-nums"><span>{terms[0]} mo</span><span>{terms[terms.length - 1]} mo</span></div>
        </div>
      </div>

      {estimate ? (
        <>
          <dl className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3">
            <div className="rounded-lg bg-surface p-3 ring-1 ring-line"><dt className="text-xs text-ink-muted">Monthly installment</dt><dd className="mt-0.5 break-words text-lg font-semibold tabular-nums text-forest">{formatPHP(estimate.installment)}</dd></div>
            <div className="rounded-lg bg-surface p-3 ring-1 ring-line"><dt className="text-xs text-ink-muted">Total interest</dt><dd className="mt-0.5 break-words font-semibold tabular-nums text-ink">{formatPHP(estimate.totalInterest)}</dd></div>
            <div className="rounded-lg bg-surface p-3 ring-1 ring-line"><dt className="text-xs text-ink-muted">Total payable</dt><dd className="mt-0.5 break-words font-semibold tabular-nums text-ink">{formatPHP(estimate.totalPayable)}</dd></div>
          </dl>
          <button type="button" onClick={() => setShowSchedule((v) => !v)} aria-expanded={showSchedule} className="inline-flex min-h-11 items-center text-sm font-semibold text-forest hover:underline">
            {showSchedule ? 'Hide' : 'Show'} month-by-month breakdown
          </button>
          {showSchedule && (
            <div className="max-h-72 overflow-auto rounded-lg border border-line bg-surface">
              <table className="min-w-full text-left text-sm tabular-nums">
                <thead className="sticky top-0 bg-canvas text-xs text-ink-muted">
                  <tr><th className="px-3 py-2 font-medium">#</th><th className="px-3 py-2 text-right font-medium">Principal</th><th className="px-3 py-2 text-right font-medium">Interest</th><th className="px-3 py-2 text-right font-medium">Payment</th><th className="px-3 py-2 text-right font-medium">Balance</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {estimate.rows.map((row) => (
                    <tr key={row.no}>
                      <td className="px-3 py-1.5">{row.no}</td>
                      <td className="px-3 py-1.5 text-right">{formatPHP(row.principal)}</td>
                      <td className="px-3 py-1.5 text-right">{formatPHP(row.interest)}</td>
                      <td className="px-3 py-1.5 text-right font-medium">{formatPHP(row.payment)}</td>
                      <td className="px-3 py-1.5 text-right">{formatPHP(row.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className={cx('text-xs text-ink-muted')}>Estimate at {annualRate}% per year on the declining balance. The approved amount, term and rate are set by the credit officer.</p>
        </>
      ) : null}
    </div>
  );
}
