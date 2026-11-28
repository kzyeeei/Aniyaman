import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Card, EmptyState, ErrorState, Field, Modal, PageHeader, PageLoader, Select, TextInput } from '../../components/ui';
import { buttonClass, cx } from '../../components/ui-utils';
import { ChannelPicker, ProviderPicker } from '../../components/PaymentMethod';
import SecurityPinKeypad from '../../components/SecurityPinKeypad';
import { PaymentReceiptModal, type PaymentReceiptData } from '../../components/ReceiptModal';
import { refreshNotifications } from '../../lib/notifications';
import { logActivity } from '../../lib/activity';
import { useAuth } from '../../context/AuthContext';
import { useQuery } from '../../hooks/useQuery';
import { STORAGE_BUCKETS, sanitizeFileName, supabase } from '../../lib/supabase';
import { OPEN_LOAN_STATUSES, PAYMENT_AMOUNT_OPTIONS, type PaymentAmountOption, type PaymentChannel } from '../../types/domain';
import { isPayableAmount, loanPaymentAmounts, previewAllocation, remainingBalance } from '../../utils/amortization';
import { formatDate, phToday } from '../../utils/dates';
import { DbError, getErrorMessage, getPinServiceErrorMessage, isDuplicateError, unwrap } from '../../utils/errors';
import { formatPHP, parseMoneyInput, sanitizeMoneyTyping, toDbAmount } from '../../utils/money';
import { PROOF_FILE_RULES, collectErrors, fileAccept, hasErrors, validateFile, validateReference, type FieldErrors } from '../../utils/validators';

type Key = 'loanId' | 'amount' | 'channel' | 'provider' | 'reference' | 'paidOn' | 'proof' | 'pin';
const OTHER = '__other__';

async function copyToClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Continue to the document-copy fallback when clipboard permissions are unavailable.
  }

  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  try {
    document.body.appendChild(textarea);
    textarea.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

/** Turns Supabase/RPC rejections into messages that tell the borrower what to fix. */
function describePaymentRejection(err: unknown): { message: string; field?: Key } {
  if (isDuplicateError(err)) {
    return {
      field: 'reference',
      message: 'This reference number was already submitted for that payment channel. If you just sent this payment, open Payments to check whether it is already listed before trying again. If this is a different payment, use the reference from its own receipt.',
    };
  }
  const raw = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : '';
  if (/payment details are invalid/i.test(raw)) {
    return { message: 'Some payment details were not accepted. Check that the amount is above zero, the reference number has at least 4 characters, and the payment date is not in the future.' };
  }
  if (/proof must be uploaded|proof path is invalid/i.test(raw)) {
    return { field: 'proof', message: 'Your receipt did not upload correctly. Choose the file again and resubmit.' };
  }
  if (/loan is not available for payment/i.test(raw)) {
    return { field: 'loanId', message: 'This loan is no longer open for payments. Go back to My loans to check its status.' };
  }
  if (/borrower access required/i.test(raw)) {
    return { message: 'Only borrower accounts can submit payments. Please sign in with your borrower account.' };
  }
  return { message: getPinServiceErrorMessage(err) };
}

export default function PaymentNew() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const requestedAmountOption = params.get('amount');
  const initialAmountOption: PaymentAmountOption | null =
    requestedAmountOption === 'installment' || requestedAmountOption === 'full' ? requestedAmountOption : null;
  const uid = user?.id;

  const loansQ = useQuery(async () => {
    if (!uid) return [];
    const loans = unwrap(await supabase.from('loans').select('*').eq('borrower_id', uid).order('created_at', { ascending: false }));
    return loans.filter((l) => OPEN_LOAN_STATUSES.includes(l.status));
  }, [uid]);
  const pinStatus = useQuery(async () => {
    if (!uid) return false;
    const { data, error } = await supabase.rpc('get_borrower_pin_status');
    if (error) throw error;
    return data;
  }, [uid]);

  const [loanId, setLoanId] = useState(params.get('loanId') ?? '');
  const [amount, setAmount] = useState('');
  const [amountTouched, setAmountTouched] = useState(false);
  const [selectedPaymentOption, setSelectedPaymentOption] = useState<PaymentAmountOption | null>(initialAmountOption);
  const [channel, setChannel] = useState<PaymentChannel | ''>('');
  const [provider, setProvider] = useState('');
  const [qrImageUnavailable, setQrImageUnavailable] = useState(false);
  const [otherProvider, setOtherProvider] = useState('');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(phToday());
  const [proof, setProof] = useState<File | null>(null);
  const [pin, setPin] = useState('');
  const [pinPromptOpen, setPinPromptOpen] = useState(false);
  const [pinErrorRevision, setPinErrorRevision] = useState(0);
  const [fileKey, setFileKey] = useState(0);
  const [copyState, setCopyState] = useState<'copied' | 'failed' | null>(null);
  const [errors, setErrors] = useState<FieldErrors<Key>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedReceipt, setSubmittedReceipt] = useState<PaymentReceiptData | null>(null);
  // Synchronous lock: state updates are async, so two rapid PIN completions could both pass a state check.
  const submitLock = useRef(false);

  useEffect(() => {
    if (!submitting) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [submitting]);

  const loans = loansQ.data ?? [];
  const selectedId = loanId || (loans.length === 1 ? loans[0].id : '');
  const loan = loans.find((l) => l.id === selectedId);
  const quickAmounts = useMemo(() => loan ? loanPaymentAmounts(loan) : null, [loan]);
  const amountValue = amountTouched
    ? amount
    : amount || (selectedPaymentOption && quickAmounts ? quickAmounts[selectedPaymentOption].toFixed(2) : '');
  const paymentOptions = quickAmounts
    ? PAYMENT_AMOUNT_OPTIONS.map((option) => ({ ...option, amount: quickAmounts[option.id] }))
    : [];
  const providerName = provider === OTHER ? otherProvider.trim() : provider;
  const qrPhImageUrl = import.meta.env.VITE_QRPH_QR_IMAGE_URL?.trim() || null;
  const receivingDetails: {
    bankName?: string;
    accountName: string;
    accountNumber: string;
    accountNameLabel: string;
    accountNumberLabel: string;
  } | null = channel === 'online_banking'
    ? {
        bankName: import.meta.env.VITE_PAYMENT_BANK_NAME?.trim() || '',
        accountName: import.meta.env.VITE_PAYMENT_BANK_ACCOUNT_NAME?.trim() || '',
        accountNumber: import.meta.env.VITE_PAYMENT_BANK_ACCOUNT_NUMBER?.trim() || '',
        accountNameLabel: 'Account name',
        accountNumberLabel: 'Account number',
      }
    : channel === 'e_wallet' && providerName === 'GCash'
      ? {
          accountName: import.meta.env.VITE_GCASH_ACCOUNT_NAME?.trim() || '',
          accountNumber: import.meta.env.VITE_GCASH_ACCOUNT_NUMBER?.trim() || '',
          accountNameLabel: 'GCash recipient',
          accountNumberLabel: 'GCash mobile number',
        }
      : channel === 'e_wallet' && providerName === 'Maya'
        ? {
            accountName: import.meta.env.VITE_MAYA_ACCOUNT_NAME?.trim() || '',
            accountNumber: import.meta.env.VITE_MAYA_ACCOUNT_NUMBER?.trim() || '',
            accountNameLabel: 'Maya recipient',
            accountNumberLabel: 'Maya mobile number',
          }
        : null;

  const scheduleQ = useQuery(async () => {
    if (!selectedId) return [];
    return unwrap(await supabase.from('repayment_schedule').select('*').eq('loan_id', selectedId).neq('status', 'paid').order('installment_no'));
  }, [selectedId]);
  const typedAmount = parseMoneyInput(amountValue);
  const preview = loan && isPayableAmount(loan, typedAmount) ? previewAllocation(scheduleQ.data ?? [], typedAmount) : [];

  function handleLoanChange(nextLoanId: string) {
    setLoanId(nextLoanId);
    const nextLoan = loans.find((item) => item.id === nextLoanId);
    if (selectedPaymentOption && nextLoan) {
      setAmount(loanPaymentAmounts(nextLoan)[selectedPaymentOption].toFixed(2));
    }
  }

  function handleAmountChange(rawAmount: string) {
    const nextAmount = sanitizeMoneyTyping(rawAmount);
    setAmountTouched(true);
    setAmount(nextAmount);
    const enteredAmount = parseMoneyInput(nextAmount);
    const matchingOption = quickAmounts && enteredAmount
      ? PAYMENT_AMOUNT_OPTIONS.find((option) => quickAmounts[option.id].eq(enteredAmount))
      : undefined;
    setSelectedPaymentOption(matchingOption?.id ?? null);
    if (errors.amount) setErrors((current) => ({ ...current, amount: undefined }));
  }

  function choosePaymentOption(option: PaymentAmountOption) {
    if (!quickAmounts) return;
    setSelectedPaymentOption(option);
    setAmountTouched(true);
    setAmount(quickAmounts[option].toFixed(2));
    if (errors.amount) setErrors((current) => ({ ...current, amount: undefined }));
  }

  function validatePaymentForm(): FieldErrors<Key> {
    const amountDec = parseMoneyInput(amountValue);
    return collectErrors<Key>({
      loanId: loan ? null : 'Choose the loan you are paying.',
      amount: !amountDec || amountDec.lte(0)
        ? 'Enter the amount you paid in pesos.'
        : loan && !isPayableAmount(loan, amountDec)
          ? `Amount cannot exceed the remaining balance of ${formatPHP(remainingBalance(loan))}.`
          : null,
      channel: channel ? null : 'Choose how you paid.',
      provider: providerName ? null : 'Choose or enter the bank, wallet or payment center.',
      reference: validateReference(reference),
      paidOn: !paidOn ? 'Enter the payment date.' : paidOn > phToday() ? 'Payment date cannot be in the future.' : null,
      proof: validateFile(proof, PROOF_FILE_RULES),
      pin: null,
    });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || submitLock.current || pinPromptOpen) return;
    setFormError(null);
    if (pinStatus.loading) {
      setFormError('Please wait while we check your payment PIN settings.');
      return;
    }
    if (pinStatus.error) {
      setFormError(getPinServiceErrorMessage(pinStatus.error));
      return;
    }
    if (!pinStatus.data) {
      setFormError('Set up a six-digit payment PIN in your Profile before submitting a payment.');
      return;
    }
    const found = validatePaymentForm();
    setErrors(found);
    if (hasErrors(found) || !user || !loan || !parseMoneyInput(amountValue) || !channel || !proof) return;

    setPin('');
    setErrors((current) => ({ ...current, pin: undefined }));
    setPinPromptOpen(true);
  }

  async function handlePinConfirm(candidate: string) {
    if (submitLock.current) return;
    setFormError(null);
    if (!/^\d{6}$/.test(candidate)) {
      setErrors((current) => ({ ...current, pin: 'Enter your six-digit payment PIN.' }));
      return;
    }

    const found = validatePaymentForm();
    if (hasErrors(found)) {
      setErrors(found);
      setPinPromptOpen(false);
      setPin('');
      return;
    }
    if (!user || !loan || !channel || !proof) return;
    const amountDec = parseMoneyInput(amountValue);
    if (!amountDec) return;

    submitLock.current = true;
    setSubmitting(true);
    const path = `${user.id}/${loan.id}/${crypto.randomUUID()}-${sanitizeFileName(proof.name)}`;
    let uploaded = false;
    try {
      const up = await supabase.storage.from(STORAGE_BUCKETS.paymentProofs).upload(path, proof, { contentType: proof.type, upsert: false });
      if (up.error) throw up.error;
      uploaded = true;

      const { data, error } = await supabase.rpc('submit_payment_with_pin', {
        p_loan_id: loan.id,
        p_amount: toDbAmount(amountDec),
        p_channel: channel,
        p_provider: providerName,
        p_reference_number: reference.trim(),
        p_proof_path: path,
        p_paid_on: paidOn,
        p_pin: candidate,
      });
      if (error) throw new DbError(error.message, error.code);
      const response = data?.[0];
      if (response?.failure === 'pin_invalid') {
        const cleanup = await supabase.storage.from(STORAGE_BUCKETS.paymentProofs).remove([path]);
        uploaded = false;
        setErrors((current) => ({ ...current, pin: 'PIN is incorrect or temporarily locked. Try again later.' }));
        setPin('');
        setPinErrorRevision((revision) => revision + 1);
        if (cleanup.error) setFormError(`PIN is incorrect or temporarily locked. The uploaded receipt could not be removed: ${getErrorMessage(cleanup.error)}`);
        submitLock.current = false;
        setSubmitting(false);
        return;
      }
      if (!response?.payment_no) throw new Error('The payment was not recorded. Please try again.');
      logActivity('Payment PIN verified', 'security', 'Six-digit payment PIN verified for a payment submission.');
      logActivity(
        'Payment submitted',
        'loans_payments',
        `${response.payment_no} submitted for ${loan.loan_no} · ${formatPHP(amountDec)} via ${providerName}.`,
      );
      refreshNotifications();
      // Show the official e-receipt right away; fall back to the Payments list if it cannot be loaded.
      const created = await supabase.from('payments').select('*').eq('payment_no', response.payment_no).eq('borrower_id', user.id).maybeSingle();
      if (created.data) {
        setPinPromptOpen(false);
        setPin('');
        setSubmittedReceipt({ payment: created.data, loan, allocations: [] });
        submitLock.current = false;
        setSubmitting(false);
        return;
      }
      navigate('/app/payments', { replace: true, state: { submitted: response.payment_no } });
    } catch (err) {
      if (uploaded) await supabase.storage.from(STORAGE_BUCKETS.paymentProofs).remove([path]);
      const rejection = describePaymentRejection(err);
      if (rejection.field) {
        const field = rejection.field;
        setErrors({ [field]: field === 'reference' ? 'Already submitted. Check Payments or use a different reference.' : rejection.message });
        setFormError(rejection.message);
        setPinPromptOpen(false);
        setPin('');
        window.setTimeout(() => document.getElementById(field)?.focus(), 0);
      } else {
        setFormError(rejection.message);
        setPin('');
        setPinErrorRevision((revision) => revision + 1);
      }
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  function closePinPrompt() {
    if (submitting) return;
    setPinPromptOpen(false);
    setPin('');
    setErrors((current) => ({ ...current, pin: undefined }));
  }

  if (loansQ.loading) return <PageLoader />;
  if (loansQ.error && !loansQ.data) return <ErrorState title="Your loans could not be loaded" message={loansQ.error} onRetry={loansQ.reload} action={<Link to="/app/loans" className={buttonClass('ghost')}>Back to my loans</Link>} />;
  if (loans.length === 0) {
    return (
      <div>
        <PageHeader title="Submit a payment" />
        <EmptyState title="You have no open loans to pay" action={<Link to="/app/loans" className={buttonClass('secondary')}>View my loans</Link>}>
          Payments can be submitted for active or overdue loans.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="space-y-6 overflow-x-hidden">
      <PageHeader title="Submit a payment" subtitle="Pay through your bank, e-wallet or a payment center first, then record it here with your receipt. Your balance updates after we verify it." />
      {!pinStatus.loading && !pinStatus.error && !pinStatus.data && (
        <Alert tone="warning" title="Set up your payment PIN first">
          Visit <Link to="/app/profile" className="inline-flex min-h-11 items-center font-semibold underline">Profile</Link> to create a six-digit PIN. It is required to submit payments securely.
        </Alert>
      )}
      {pinStatus.error && (
        <Alert tone="error" title="Payment PIN settings unavailable">
          {getPinServiceErrorMessage(pinStatus.error)}{' '}
          <button type="button" disabled={pinStatus.loading} className="inline-flex min-h-11 items-center font-semibold underline disabled:opacity-60" onClick={pinStatus.reload}>
            {pinStatus.loading ? 'Checking…' : 'Try again'}
          </button>
        </Alert>
      )}
      <Card>
        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          {formError && !pinPromptOpen && <Alert tone="error">{formError}</Alert>}

          <Field label="Loan" htmlFor="loanId" error={errors.loanId} required>
            <Select id="loanId" value={selectedId} onChange={(e) => handleLoanChange(e.target.value)} invalid={!!errors.loanId}>
              <option value="">Select a loan…</option>
              {loans.map((l) => <option key={l.id} value={l.id}>{l.loan_no} · balance {formatPHP(remainingBalance(l))}</option>)}
            </Select>
          </Field>

          {loan && (
            <div className="rounded-xl border border-forest/10 bg-forest-soft px-4 py-3 text-sm text-forest">
            <p className="tabular-nums">Installment {formatPHP(quickAmounts?.installment)}
            {loan.next_due_date ? <> due {formatDate(loan.next_due_date)}</> : null} · remaining balance {formatPHP(quickAmounts?.full)}</p>
            <Link to={`/app/loans/${loan.id}`} className="mt-1 inline-flex min-h-11 items-center font-semibold underline">
              View statement of account
            </Link>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Amount paid (₱)" htmlFor="amount" error={errors.amount} required>
                <TextInput id="amount" inputMode="decimal" value={amountValue} onChange={(e) => handleAmountChange(e.target.value)} invalid={!!errors.amount} />
              </Field>
              {loan && (
                <div className="mt-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-muted">Choose payment amount</p>
                  <div className="mt-2 grid auto-rows-fr grid-cols-2 items-stretch gap-3" role="group" aria-label="Choose payment amount">
                    {paymentOptions.map(({ id, label, description, amount: optionAmount }) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={selectedPaymentOption === id}
                        onClick={() => choosePaymentOption(id)}
                        className={cx(
                          'select-tile flex h-full min-h-[8rem] w-full flex-col rounded-xl p-3 pr-9 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop sm:p-4',
                        )}
                      >
                        <span className="block text-sm font-semibold text-ink">{label}</span>
                        <span className="mt-1 block min-h-8 text-xs leading-snug text-ink-muted">{description}</span>
                        <span className="peso mt-auto block break-words pt-3 text-lg font-semibold tabular-nums text-forest">
                          {formatPHP(optionAmount)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <ChannelPicker
              value={channel}
              onChange={(c) => {
                setChannel(c);
                setProvider('');
                setOtherProvider('');
                setCopyState(null);
              }}
              error={errors.channel}
            />
            <ProviderPicker
              channel={channel}
              value={provider}
              otherValue={OTHER}
              onChange={(value) => {
                setProvider(value);
                setOtherProvider('');
                setCopyState(null);
              }}
              error={errors.provider}
            />
            {provider === OTHER && (
              <Field label="Name of provider" htmlFor="otherProvider" className="sm:col-span-2" required>
                <TextInput id="otherProvider" value={otherProvider} onChange={(e) => setOtherProvider(e.target.value)} maxLength={60} />
              </Field>
            )}
            {channel && provider && (
              <div className="terrace-light sm:col-span-2 min-w-0 rounded-xl border border-line bg-paper p-4">
                <h3 className="text-sm font-semibold text-forest">Payment Guide</h3>
                <p className="mt-1 text-sm font-medium text-ink">
                  {channel === 'online_banking'
                    ? `Pay by ${providerName === OTHER ? otherProvider.trim() || 'online banking' : providerName}`
                    : channel === 'e_wallet'
                      ? providerName === 'QRPh' ? 'Pay with QRPh' : `Pay with ${providerName === OTHER ? otherProvider.trim() || 'your selected wallet' : providerName}`
                      : `Pay at ${providerName === OTHER ? otherProvider.trim() || 'a payment center' : providerName}`}
                </p>
                <p className="mt-1 text-sm text-ink-muted">
                  Send the payment first using the official recipient details below. Confirm the recipient and amount in your bank, wallet, or payment-center flow before completing payment.
                </p>

                {(channel === 'online_banking' || (channel === 'e_wallet' && (providerName === 'GCash' || providerName === 'Maya'))) && (
                  receivingDetails?.accountNumber ? (
                    <dl className="mt-3 grid min-w-0 gap-2 rounded-lg border border-line bg-surface p-3 text-sm sm:grid-cols-2">
                      {receivingDetails.bankName && <div className="min-w-0"><dt className="text-xs text-ink-muted">Receiving bank</dt><dd className="break-words font-medium text-ink">{receivingDetails.bankName}</dd></div>}
                      {receivingDetails.accountName && <div className="min-w-0"><dt className="text-xs text-ink-muted">{receivingDetails.accountNameLabel}</dt><dd className="break-words font-medium text-ink">{receivingDetails.accountName}</dd></div>}
                      <div className="min-w-0 sm:col-span-2">
                        <dt className="text-xs text-ink-muted">{receivingDetails.accountNumberLabel}</dt>
                        <dd className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
                          <span className="min-w-0 break-all font-mono font-semibold tabular-nums text-ink">{receivingDetails.accountNumber}</span>
                          <Button type="button" variant="secondary" className="!px-3 !py-1 text-xs" onClick={() => void copyToClipboard(receivingDetails.accountNumber).then((copied) => setCopyState(copied ? 'copied' : 'failed'))}>
                            {copyState === 'copied' ? 'Copied' : 'Copy account number'}
                          </Button>
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="mt-3 rounded-lg bg-gold-soft px-3 py-2 text-sm text-gold-ink" role="status">
                      AniYaman {channel === 'online_banking' ? 'receiving-bank' : `${providerName} receiving`} details are not configured here. Contact your branch for official account details before sending money.
                    </p>
                  )
                )}

                {channel === 'e_wallet' && providerName === 'QRPh' && (
                  qrImageUnavailable || !qrPhImageUrl ? (
                    <p className="mt-3 rounded-lg bg-gold-soft px-3 py-2 text-sm text-gold-ink" role="status">
                      {qrImageUnavailable
                        ? 'The configured QR image could not be loaded. Ask your branch for the official QRPh code before paying.'
                        : 'No merchant QR is configured here. Ask your branch for the official QRPh code before paying.'}
                    </p>
                  ) : (
                    <img
                      src={qrPhImageUrl}
                      alt="Official AniYaman QRPh payment code"
                      referrerPolicy="no-referrer"
                      onError={() => setQrImageUnavailable(true)}
                      className="mx-auto mt-3 max-h-72 w-auto max-w-full rounded-lg border border-line bg-white p-2"
                    />
                  )
                )}

                {channel === 'e_wallet' && providerName !== 'GCash' && providerName !== 'Maya' && providerName !== 'QRPh' && (
                  <p className="mt-3 rounded-lg bg-gold-soft px-3 py-2 text-sm text-gold-ink" role="status">
                    Confirm the official recipient details with your branch before sending money through {providerName === OTHER ? otherProvider.trim() || 'this wallet' : providerName}.
                  </p>
                )}

                {channel === 'payment_center' && (
                  <p className="mt-3 rounded-lg bg-gold-soft px-3 py-2 text-sm text-gold-ink">
                    Use an authorized center and confirm its current payment instructions and any fees with your branch before paying.
                  </p>
                )}

                {copyState && (
                  <p className="mt-2 text-xs text-ink-muted" role="status" aria-live="polite">
                    {copyState === 'copied' ? 'Account number copied.' : 'Copy was blocked. You can select and copy the account number manually.'}
                  </p>
                )}
                <p className="mt-3 border-t border-line pt-3 text-sm text-ink-muted">
                  After paying, enter the exact reference number shown on your confirmation and attach clear proof of payment below. Staff will verify the receipt before the payment is applied.
                </p>
              </div>
            )}
            <Field label="Reference number" htmlFor="reference" error={errors.reference} hint="Found on your receipt or confirmation message." required>
              <TextInput id="reference" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} invalid={!!errors.reference} />
            </Field>
            <Field label="Date paid" htmlFor="paidOn" error={errors.paidOn} required>
              <TextInput id="paidOn" type="date" max={phToday()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} invalid={!!errors.paidOn} />
            </Field>
            <Field label="Proof of payment" htmlFor="proof" error={errors.proof} hint={PROOF_FILE_RULES.description} className="sm:col-span-2" required>
              <input
                key={fileKey}
                id="proof"
                type="file"
                accept={fileAccept(PROOF_FILE_RULES)}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setProof(f);
                  if (f && validateFile(f, PROOF_FILE_RULES)) setFileKey((k) => k + 1);
                }}
                className="block w-full rounded-lg border border-line bg-surface text-sm file:mr-3 file:border-0 file:bg-forest file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white"
              />
            </Field>
          </div>

          {scheduleQ.error && (
            <Alert tone="warning" title="Installment preview unavailable">
              {scheduleQ.error} You can still submit your payment.{' '}
              <button type="button" disabled={scheduleQ.loading} className="inline-flex min-h-11 items-center font-semibold underline disabled:opacity-60" onClick={scheduleQ.reload}>{scheduleQ.loading ? 'Loading…' : 'Try again'}</button>
            </Alert>
          )}
          {preview.length > 0 && (
            <div className="rounded-xl border border-line bg-canvas p-4" aria-live="polite">
              <p className="text-sm font-semibold text-ink">Where this payment would go</p>
              <p className="mb-2 text-xs text-ink-muted">Applied to the oldest unpaid installment first, interest before principal. This is a preview; the final breakdown is recorded when staff verify the payment.</p>
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm tabular-nums">
                  <thead className="text-xs text-ink-muted">
                    <tr><th className="py-1 pr-4 font-medium">Installment</th><th className="py-1 pr-4 font-medium">Due</th><th className="py-1 pr-4 text-right font-medium">Interest</th><th className="py-1 pr-4 text-right font-medium">Principal</th><th className="py-1 text-right font-medium">Total</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {preview.map((row) => (
                      <tr key={row.scheduleId}>
                        <td className="py-1 pr-4">#{row.installmentNo}{row.settles ? ' · settled' : ' · partial'}</td>
                        <td className="py-1 pr-4 whitespace-nowrap">{formatDate(row.dueDate)}</td>
                        <td className="py-1 pr-4 text-right">{formatPHP(row.interest)}</td>
                        <td className="py-1 pr-4 text-right">{formatPHP(row.principal)}</td>
                        <td className="py-1 text-right font-medium">{formatPHP(row.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={submitting} disabled={submitting || pinPromptOpen || pinStatus.loading || !pinStatus.data || !!pinStatus.error}>{submitting ? 'Submitting…' : 'Submit payment'}</Button>
            {submitting ? (
              <span className={buttonClass('secondary', 'pointer-events-none opacity-60')} aria-disabled="true">Cancel</span>
            ) : (
              <Link to="/app/payments" className={buttonClass('secondary')}>Cancel</Link>
            )}
          </div>
        </form>
      </Card>
      <Modal
        open={pinPromptOpen}
        onClose={closePinPrompt}
        title="Verify Payment PIN"
        centered
        className="max-w-md p-5 sm:p-8"
      >
        {formError && <Alert tone="error" className="mb-4">{formError}</Alert>}
        <SecurityPinKeypad
          title="Verify Payment PIN"
          description="Enter your six-digit Security PIN to securely finalize this payment submission."
          pin={pin}
          disabled={submitting}
          errorRevision={pinErrorRevision}
          onPinChange={(value) => {
            setPin(value);
            if (errors.pin) setErrors((current) => ({ ...current, pin: undefined }));
          }}
          onComplete={(value) => { void handlePinConfirm(value); }}
        />
        <Button type="button" variant="secondary" className="mt-5 w-full" disabled={submitting} onClick={closePinPrompt}>
          Back to payment details
        </Button>
      </Modal>
      <PaymentReceiptModal
        data={submittedReceipt}
        onClose={() => {
          const paymentNo = submittedReceipt?.payment.payment_no;
          setSubmittedReceipt(null);
          navigate('/app/payments', { replace: true, state: { submitted: paymentNo } });
        }}
      />
    </div>
  );
}
