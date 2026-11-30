import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import AuthLayout from '../../components/AuthLayout';
import Icon from '../../components/Icon';
import { PasswordChecklist, RecoveryStepper } from '../../components/RecoverySteps';
import { Alert, Button, Field, PageLoader, TextInput } from '../../components/ui';
import { buttonClass } from '../../components/ui-utils';
import { useAuth } from '../../context/AuthContext';
import { useCooldown } from '../../hooks/useCooldown';
import {
  RECOVERY_CODE_LENGTH,
  RECOVERY_RESEND_SECONDS,
  clearRecoveryState,
  getResendSecondsLeft,
  readRecoveryPending,
  requestPasswordRecoveryCode,
  setRecoveredPassword,
  verifyRecoveryCode,
} from '../../lib/auth';
import { logActivity } from '../../lib/activity';
import { supabase } from '../../lib/supabase';
import { getErrorMessage } from '../../utils/errors';
import { validatePassword } from '../../utils/validators';

type LocationState = { email?: string; notice?: string } | null;
type Busy = 'verify' | 'send' | 'save' | 'leave' | null;

const formatClock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * Steps 2 and 3 of the forgot-password flow (step 1 is /forgot-password):
 *   2. enter the 6-digit code from the email  →  3. choose a new password  →  back to /signin.
 * The same page also handles people who tap the link in the email instead of typing the code
 * (AuthContext flags that session as a pending recovery), and survives a refresh on either step.
 */
export default function ResetPassword() {
  const location = useLocation();
  const navigate = useNavigate();
  const { session, loading, signOut } = useAuth();
  const locState = location.state as LocationState;
  const pending = readRecoveryPending();
  const hasPending = !!pending;

  // Only show the full-page loader for the first session check, never while a step is being used.
  const [ready, setReady] = useState(false);
  if (!loading && !ready) setReady(true);

  const [verified, setVerified] = useState(false);
  const email = locState?.email ?? pending?.email ?? session?.user.email ?? '';
  const inPasswordStep = verified || (!!session && !!pending);

  const [message, setMessage] = useState<string | null>(locState?.notice ?? null);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const verifyingRef = useRef(false);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const { remaining: cooldown, start: startCooldown } = useCooldown(email ? getResendSecondsLeft(email) : 0);

  // A leftover "pending" flag with no session behind it is stale: forget it.
  useEffect(() => {
    if (ready && !loading && !session && !verified && hasPending) clearRecoveryState();
  }, [ready, loading, session, verified, hasPending]);

  const params = new URLSearchParams(window.location.hash.replace(/^#/, '') || window.location.search);
  const linkError = params.get('error_description') ?? params.get('error');

  if (!ready) return <PageLoader label="Loading…" />;

  if (linkError && !inPasswordStep) {
    return (
      <AuthLayout title="Reset link problem">
        <Alert tone="error">
          {/otp_expired|expired/i.test(`${params.get('error_code') ?? ''} ${linkError}`)
            ? 'This reset link has expired or was already used.'
            : linkError.replace(/\+/g, ' ')}
        </Alert>
        <p className="mt-4 text-sm text-ink-muted">Request a new code and use the newest email we send you.</p>
        <Link to="/forgot-password" replace className={buttonClass('primary', 'mt-4 w-full')}>
          Request a new code
        </Link>
      </AuthLayout>
    );
  }

  // Opened /reset-password directly without a code request or a recovery session: start at step 1.
  if (!email && !inPasswordStep) return <Navigate to="/forgot-password" replace />;

  /* ---------- Step 2: verify the code ---------- */
  async function verifyCode(value: string) {
    if (verifyingRef.current) return;
    if (value.length !== RECOVERY_CODE_LENGTH) {
      setError(`Enter the ${RECOVERY_CODE_LENGTH}-digit code from your email.`);
      return;
    }
    verifyingRef.current = true;
    setBusy('verify');
    setError(null);
    const failure = await verifyRecoveryCode(email, value);
    verifyingRef.current = false;
    setBusy(null);
    if (failure) {
      setError(failure);
      setCode('');
      codeInputRef.current?.focus();
      return;
    }
    setVerified(true);
    setMessage('Code verified. Now choose a new password.');
  }

  async function resendCode() {
    if (busy || cooldown > 0) return;
    setBusy('send');
    setError(null);
    const result = await requestPasswordRecoveryCode(email);
    setBusy(null);
    if (result.status === 'error') {
      setError(result.message);
      return;
    }
    startCooldown(result.status === 'cooldown' ? result.retryAfter : RECOVERY_RESEND_SECONDS);
    setCode('');
    setMessage(
      result.status === 'cooldown'
        ? 'A code was sent a moment ago. Use the newest email in your inbox.'
        : 'A new code is on its way. Use the newest email, since older codes may stop working.',
    );
    codeInputRef.current?.focus();
  }

  /* ---------- Step 3: save the new password ---------- */
  async function savePassword() {
    const nextPasswordError = validatePassword(password);
    const nextConfirmError = password === confirmPassword ? null : 'Passwords do not match.';
    setPasswordError(nextPasswordError);
    setConfirmError(nextConfirmError);
    setError(null);
    if (nextPasswordError || nextConfirmError) return;

    setBusy('save');
    try {
      const result = await setRecoveredPassword(password);
      if (result.status === 'expired') {
        setError('Your reset session expired. Request a new code and try again.');
        setSessionExpired(true);
        return;
      }
      if (result.status === 'error') {
        setError(result.message);
        setSessionExpired(false);
        return;
      }
      setSessionExpired(false);
      logActivity('Password changed', 'security', 'Account password was reset with an email code.');
      // Password is changed. Sign out everywhere; if the network hiccups, still clear this device.
      try {
        await signOut();
      } catch {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
      }
      clearRecoveryState();
      setPassword('');
      setConfirmPassword('');
      navigate('/signin', {
        replace: true,
        state: {
          email,
          noticeTitle: 'Password updated',
          notice: 'Your password has been reset. Sign in with your new password.',
        },
      });
    } catch (saveError) {
      setError(getErrorMessage(saveError));
    } finally {
      setBusy(null);
    }
  }

  async function leaveFlow(to: string, state?: unknown, keepResendTimer = false) {
    setBusy('leave');
    if (inPasswordStep) await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    clearRecoveryState(keepResendTimer);
    navigate(to, { replace: true, state });
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (inPasswordStep) void savePassword();
    else void verifyCode(code);
  }

  const disabled = busy !== null;

  /* ---------- Step 3 view ---------- */
  if (inPasswordStep) {
    return (
      <AuthLayout title="Choose a new password" subtitle="Pick a password you have not used before. You will sign in with it right after.">
        <RecoveryStepper current={3} />
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {message && !error && <Alert tone="success">{message}</Alert>}
          {error && (
            <Alert tone="error">
              {error}
              {sessionExpired && (
                <button
                  type="button"
                  onClick={() => void leaveFlow('/forgot-password', { email })}
                  className="mt-2 inline-flex min-h-11 items-center font-semibold underline"
                >
                  Request a new code
                </button>
              )}
            </Alert>
          )}
          {/* Lets password managers attach the new password to the right account. */}
          <input type="email" name="username" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />

          <Field label="New password" htmlFor="new-password" error={passwordError ?? undefined} required>
            <div className="relative">
              <TextInput
                id="new-password"
                className="pr-12"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                autoFocus
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setPasswordError(null);
                  setConfirmError(null);
                }}
                disabled={disabled}
                invalid={!!passwordError}
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide new password' : 'Show new password'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((value) => !value)}
                className="absolute inset-y-0 right-0 inline-flex min-h-11 w-11 items-center justify-center rounded-r-xl text-ink-muted hover:text-forest"
              >
                <Icon name={showPassword ? 'eyeOff' : 'eye'} className="h-5 w-5" />
              </button>
            </div>
          </Field>

          <Field label="Confirm new password" htmlFor="confirm-new-password" error={confirmError ?? undefined} required>
            <div className="relative">
              <TextInput
                id="confirm-new-password"
                className="pr-12"
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  setConfirmError(null);
                }}
                disabled={disabled}
                invalid={!!confirmError}
              />
              <button
                type="button"
                aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                aria-pressed={showConfirm}
                onClick={() => setShowConfirm((value) => !value)}
                className="absolute inset-y-0 right-0 inline-flex min-h-11 w-11 items-center justify-center rounded-r-xl text-ink-muted hover:text-forest"
              >
                <Icon name={showConfirm ? 'eyeOff' : 'eye'} className="h-5 w-5" />
              </button>
            </div>
          </Field>

          <PasswordChecklist password={password} confirm={confirmPassword} />

          <Button type="submit" loading={busy === 'save'} disabled={disabled} className="w-full">
            Update password
          </Button>
          <Button variant="ghost" loading={busy === 'leave'} disabled={disabled} className="w-full" onClick={() => void leaveFlow('/signin')}>
            Cancel and back to sign in
          </Button>
        </form>
      </AuthLayout>
    );
  }

  /* ---------- Step 2 view ---------- */
  return (
    <AuthLayout title="Enter your code" subtitle="Type the 6-digit code from the AniYaman password reset email.">
      <RecoveryStepper current={2} />
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {message && !error && <Alert tone="info">{message}</Alert>}
        {error && <Alert tone="error">{error}</Alert>}

        <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm text-ink-muted">
          <p className="min-w-0 break-all">
            Code sent to <span className="font-semibold text-ink">{email}</span>
          </p>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void leaveFlow('/forgot-password', { email }, true)}
            className="inline-flex min-h-11 items-center font-semibold text-forest hover:underline disabled:opacity-60"
          >
            Change email
          </button>
        </div>

        <Field label="6-digit code" htmlFor="reset-code" hint="Didn’t get it? Check Spam or Promotions, and make sure the address above is correct.">
          <TextInput
            id="reset-code"
            ref={codeInputRef}
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="one-time-code"
            autoFocus
            maxLength={RECOVERY_CODE_LENGTH}
            placeholder={'•'.repeat(RECOVERY_CODE_LENGTH)}
            value={code}
            readOnly={busy === 'verify'}
            onChange={(event) => {
              const digits = event.target.value.replace(/\D/g, '').slice(0, RECOVERY_CODE_LENGTH);
              setCode(digits);
              setError(null);
              if (digits.length === RECOVERY_CODE_LENGTH) void verifyCode(digits);
            }}
            className="pl-[0.5em] text-center text-2xl! font-semibold tracking-[0.5em] sm:text-2xl!"
          />
        </Field>

        <Button type="submit" loading={busy === 'verify'} disabled={disabled} className="w-full">
          Verify code
        </Button>
        <Button variant="secondary" loading={busy === 'send'} disabled={disabled || cooldown > 0} className="w-full" onClick={() => void resendCode()}>
          {cooldown > 0 ? `Resend code in ${formatClock(cooldown)}` : 'Resend code'}
        </Button>
        <Button variant="ghost" loading={busy === 'leave'} disabled={disabled} className="w-full" onClick={() => void leaveFlow('/signin')}>
          Back to sign in
        </Button>
      </form>
    </AuthLayout>
  );
}
