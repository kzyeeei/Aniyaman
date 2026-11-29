import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Display, Field, Modal, TextInput } from './ui';
import Icon from './Icon';
import { useCooldown } from '../hooks/useCooldown';
import { logActivity } from '../lib/activity';
import {
  PIN_LOCK_MINUTES,
  RECOVERY_CODE_LENGTH,
  RECOVERY_RESEND_SECONDS,
  getPinLockStatus,
  getResendSecondsLeft,
  requestPinResetCode,
  resetPinWithEmailOtp,
  saveSecurityPin,
  verifyCurrentPin,
  verifyPinResetCode,
  type PinLockStatus,
} from '../lib/auth';
import { getPinServiceErrorMessage } from '../utils/errors';
import { validatePin } from '../utils/validators';

/** What the modal proved before asking the page to commit the pending security changes. */
export interface SecurityCommitProof {
  /** The verified current PIN (null when the PIN was just created or reset by email code). */
  currentPin: string | null;
  /** True when the modal already created/reset the PIN, so the page must not set it again. */
  pinApplied: boolean;
}

interface SecurityPinModalProps {
  open: boolean;
  onClose: () => void;
  /** The account's current login email; the recovery code is sent here. */
  email: string;
  /** New PIN typed in the security form ('' when the PIN is not being changed). */
  newPin: string;
  /** Plain-language list of what will change, e.g. ['email address', 'password']. */
  summary: string[];
  /** Commits the changes. Return null on success (modal closes) or a message to show in the modal. */
  onVerified: (proof: SecurityCommitProof) => Promise<string | null>;
}

type Mode = 'loading' | 'error' | 'verify' | 'setup' | 'forgot' | 'code' | 'newpin';

const digits = (value: string) => value.replace(/\D/g, '').slice(0, 6);
const PIN_INPUT = 'text-center text-xl tracking-[0.35em] tabular-nums';

function maskEmail(email: string): string {
  const [name = '', domain = ''] = email.split('@');
  if (!domain) return email;
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(1, Math.min(name.length - 2, 6)))}@${domain}`;
}

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function SecurityPinModal(props: SecurityPinModalProps) {
  return (
    <Modal open={props.open} onClose={props.onClose} title="Verify Security PIN" className="max-w-md">
      <Body {...props} />
    </Modal>
  );
}

function Body({ onClose, email, newPin, summary, onVerified }: SecurityPinModalProps) {
  const [mode, setMode] = useState<Mode>('loading');
  const [status, setStatus] = useState<PinLockStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const busy = useRef(false);
  const [pin, setPin] = useState('');
  const [code, setCode] = useState('');
  const [created, setCreated] = useState({ next: '', confirm: '' });
  const { remaining: lockLeft, start: startLock } = useCooldown(0);
  const { remaining: resendLeft, start: startResend } = useCooldown(getResendSecondsLeft(email));
  const locked = lockLeft > 0;

  const loadStatus = useCallback(
    () =>
      getPinLockStatus().then(
        (next) => {
          setStatus(next);
          startLock(next.lockedSeconds);
          setError(null);
          setMode((current) => (current === 'loading' || current === 'error' ? (next.hasPin ? 'verify' : 'setup') : current));
        },
        (failure: unknown) => {
          setError(getPinServiceErrorMessage(failure));
          setMode((current) => (current === 'loading' ? 'error' : current));
        },
      ),
    [startLock],
  );

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // When a lock runs out, re-read the server so the attempt counter is accurate again.
  useEffect(() => {
    if (status && status.lockedSeconds > 0 && lockLeft === 0) void loadStatus();
  }, [lockLeft, status, loadStatus]);

  async function run(task: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setError(null);
    try {
      await task();
    } catch (failure) {
      setError(getPinServiceErrorMessage(failure));
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  /** Hands the verified proof to the page; stays open with a message if the commit reports a problem. */
  async function commit(proof: SecurityCommitProof) {
    const failure = await onVerified(proof);
    if (failure) setError(failure);
    else onClose();
  }

  function handleVerify(event: FormEvent) {
    event.preventDefault();
    if (locked) return;
    const invalid = validatePin(pin, 'Security PIN');
    if (invalid) {
      setError(invalid);
      return;
    }
    void run(async () => {
      const candidate = pin;
      const result = await verifyCurrentPin(candidate);
      setPin('');
      if (result.status === 'ok') {
        logActivity('PIN verified', 'security', 'Six-digit PIN verified before an account security change.');
        await commit({ currentPin: candidate, pinApplied: false });
      } else if (result.status === 'locked') {
        startLock(result.lockedSeconds);
        setStatus((current) => (current ? { ...current, lockedSeconds: result.lockedSeconds, attemptsLeft: 0 } : current));
      } else {
        setStatus((current) => (current ? { ...current, attemptsLeft: result.attemptsLeft } : current));
        setError(
          result.attemptsLeft === null
            ? 'Incorrect PIN. Too many wrong attempts will temporarily lock verification.'
            : `Incorrect PIN. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? 'attempt' : 'attempts'} left before a ${PIN_LOCK_MINUTES}-minute lock.`,
        );
      }
    });
  }

  function handleSetup(event: FormEvent) {
    event.preventDefault();
    const chosen = newPin || created.next;
    const invalid = validatePin(chosen, 'PIN');
    if (invalid) {
      setError(invalid);
      return;
    }
    if (!newPin && created.next !== created.confirm) {
      setError('The PIN confirmation does not match.');
      return;
    }
    void run(async () => {
      const ok = await saveSecurityPin(chosen, null);
      if (!ok) {
        setError('We could not save your PIN. Please try again.');
        return;
      }
      logActivity('PIN created', 'security', 'Six-digit Security PIN was created.');
      setCreated({ next: '', confirm: '' });
      await commit({ currentPin: null, pinApplied: true });
    });
  }

  function sendCode() {
    void run(async () => {
      setInfo(null);
      const result = await requestPinResetCode(email);
      if (result.status === 'error') {
        setError(result.message);
        return;
      }
      if (result.status === 'sent') {
        startResend(RECOVERY_RESEND_SECONDS);
        setInfo(`We sent a ${RECOVERY_CODE_LENGTH}-digit code to ${maskEmail(email)}. Check your inbox and spam folder.`);
      } else {
        startResend(result.retryAfter);
        setInfo('A code was sent moments ago. Enter the newest one below, or wait to resend.');
      }
      setCode('');
      setMode('code');
    });
  }

  async function applyReset(chosen: string) {
    const ok = await resetPinWithEmailOtp(chosen);
    if (!ok) {
      setError('We could not confirm your email code. Request a new code and try again.');
      setMode('forgot');
      return;
    }
    logActivity('PIN reset by email code', 'security', 'Security PIN was reset using a 6-digit email code.');
    setCreated({ next: '', confirm: '' });
    await commit({ currentPin: null, pinApplied: true });
  }

  function handleCode(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const failure = await verifyPinResetCode(email, code);
      if (failure) {
        setError(failure);
        return;
      }
      setCode('');
      setInfo(null);
      if (newPin) await applyReset(newPin);
      else setMode('newpin');
    });
  }

  function handleNewPin(event: FormEvent) {
    event.preventDefault();
    const invalid = validatePin(created.next, 'PIN');
    if (invalid) {
      setError(invalid);
      return;
    }
    if (created.next !== created.confirm) {
      setError('The PIN confirmation does not match.');
      return;
    }
    void run(() => applyReset(created.next));
  }

  function backToPin() {
    setError(null);
    setInfo(null);
    setCode('');
    setMode(status?.hasPin === false ? 'setup' : 'verify');
  }

  const title =
    mode === 'setup' ? 'Create your Security PIN'
    : mode === 'forgot' || mode === 'code' || mode === 'newpin' ? 'Reset PIN via email'
    : 'Verify Security PIN';

  return (
    <div className="min-w-0">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Display as="h2" className="text-xl">{title}</Display>
          {summary.length > 0 && (
            <p className="mt-1 text-sm text-ink-muted">Confirm it&apos;s you to update your {summary.join(', ').replace(/, ([^,]*)$/, ' and $1')}.</p>
          )}
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-forest-soft hover:text-forest">
          <Icon name="x" className="h-5 w-5" />
        </button>
      </div>

      {info && <Alert tone="info" className="mb-4">{info}</Alert>}
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      {mode === 'loading' && <p className="py-6 text-center text-sm text-ink-muted" role="status">Checking PIN security…</p>}

      {mode === 'error' && (
        <Button type="button" variant="secondary" className="w-full" onClick={() => { setMode('loading'); void loadStatus(); }}>Try again</Button>
      )}

      {mode === 'verify' && (
        <form onSubmit={handleVerify} noValidate className="space-y-4">
          {locked && (
            <Alert tone="warning" title="PIN temporarily locked">
              Too many incorrect attempts. Try again in <span className="font-semibold tabular-nums">{formatCountdown(lockLeft)}</span>, or reset your PIN with an email code.
            </Alert>
          )}
          <Field label="CURRENT 6-DIGIT PIN" htmlFor="securityVerifyPin" required hint={!locked && status?.attemptsLeft != null && status.attemptsLeft < 5 ? `${status.attemptsLeft} ${status.attemptsLeft === 1 ? 'attempt' : 'attempts'} left` : undefined}>
            <TextInput id="securityVerifyPin" autoFocus type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="off" maxLength={6} disabled={locked || working} value={pin} onChange={(event) => { setPin(digits(event.target.value)); if (error) setError(null); }} className={PIN_INPUT} />
          </Field>
          <Button type="submit" className="w-full" loading={working} disabled={locked}>Verify &amp; save changes</Button>
          <button type="button" disabled={working} onClick={() => { setError(null); setMode('forgot'); }} className="inline-flex min-h-11 w-full items-center justify-center text-sm font-semibold text-forest underline underline-offset-2 hover:text-forest-dark disabled:opacity-60">
            Forgot PIN? Reset via email OTP
          </button>
        </form>
      )}

      {mode === 'setup' && (
        <form onSubmit={handleSetup} noValidate className="space-y-4">
          <p className="text-sm text-ink-muted">
            {newPin
              ? 'You have no Security PIN yet. The new PIN you entered will be created first, then your changes are saved.'
              : 'You have no Security PIN yet. Create a 6-digit PIN to protect these changes and your payments.'}
          </p>
          {!newPin && (
            <>
              <Field label="NEW 6-DIGIT PIN" htmlFor="securitySetupPin" required>
                <TextInput id="securitySetupPin" autoFocus type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} value={created.next} onChange={(event) => setCreated((c) => ({ ...c, next: digits(event.target.value) }))} className={PIN_INPUT} />
              </Field>
              <Field label="CONFIRM 6-DIGIT PIN" htmlFor="securitySetupConfirm" required>
                <TextInput id="securitySetupConfirm" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} value={created.confirm} onChange={(event) => setCreated((c) => ({ ...c, confirm: digits(event.target.value) }))} className={PIN_INPUT} />
              </Field>
            </>
          )}
          <Button type="submit" className="w-full" loading={working}>Create PIN &amp; save changes</Button>
        </form>
      )}

      {mode === 'forgot' && (
        <div className="space-y-4">
          <p className="text-sm text-ink-muted">
            We&apos;ll email a {RECOVERY_CODE_LENGTH}-digit code to <span className="font-semibold text-ink">{maskEmail(email)}</span>. Entering it proves it&apos;s you, so you can set a new PIN without the old one.
          </p>
          <Button type="button" className="w-full" loading={working} disabled={resendLeft > 0} onClick={sendCode}>
            {resendLeft > 0 ? `Resend available in ${resendLeft}s` : 'Send code'}
          </Button>
          <Button type="button" variant="secondary" className="w-full" disabled={working} onClick={backToPin}>Back</Button>
        </div>
      )}

      {mode === 'code' && (
        <form onSubmit={handleCode} noValidate className="space-y-4">
          <Field label={`${RECOVERY_CODE_LENGTH}-DIGIT EMAIL CODE`} htmlFor="securityEmailCode" required>
            <TextInput id="securityEmailCode" autoFocus inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={RECOVERY_CODE_LENGTH} disabled={working} value={code} onChange={(event) => { setCode(digits(event.target.value)); if (error) setError(null); }} className={PIN_INPUT} />
          </Field>
          <Button type="submit" className="w-full" loading={working}>{newPin ? 'Verify code & save changes' : 'Verify code'}</Button>
          <Button type="button" variant="secondary" className="w-full" disabled={working || resendLeft > 0} onClick={sendCode}>
            {resendLeft > 0 ? `Resend code in ${resendLeft}s` : 'Resend code'}
          </Button>
          <button type="button" disabled={working} onClick={backToPin} className="inline-flex min-h-11 w-full items-center justify-center text-sm font-semibold text-forest underline underline-offset-2 disabled:opacity-60">Back to PIN entry</button>
        </form>
      )}

      {mode === 'newpin' && (
        <form onSubmit={handleNewPin} noValidate className="space-y-4">
          <p className="text-sm text-ink-muted">Email verified. Choose your new 6-digit PIN.</p>
          <Field label="NEW 6-DIGIT PIN" htmlFor="securityResetPin" required>
            <TextInput id="securityResetPin" autoFocus type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} value={created.next} onChange={(event) => setCreated((c) => ({ ...c, next: digits(event.target.value) }))} className={PIN_INPUT} />
          </Field>
          <Field label="CONFIRM 6-DIGIT PIN" htmlFor="securityResetConfirm" required>
            <TextInput id="securityResetConfirm" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} value={created.confirm} onChange={(event) => setCreated((c) => ({ ...c, confirm: digits(event.target.value) }))} className={PIN_INPUT} />
          </Field>
          <Button type="submit" className="w-full" loading={working}>Save new PIN &amp; changes</Button>
        </form>
      )}
    </div>
  );
}

