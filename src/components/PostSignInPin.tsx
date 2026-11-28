import { useEffect, useRef, useState, type FormEvent } from 'react';
import AuthLayout from './AuthLayout';
import { Alert, Button, Field, TextInput } from './ui';
import SecurityPinKeypad from './SecurityPinKeypad';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { logActivity } from '../lib/activity';
import { getPinServiceErrorMessage } from '../utils/errors';

export default function PostSignInPin() {
  const { signOut, markPinVerified } = useAuth();
  const [hasPin, setHasPin] = useState<boolean | null>(null);
  const [pin, setPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pinErrorRevision, setPinErrorRevision] = useState(0);
  const [statusTick, setStatusTick] = useState(0);
  // Synchronous lock so a double tap or repeated keypad completion cannot send two PIN requests.
  const busy = useRef(false);

  useEffect(() => {
    let cancelled = false;
    async function check() {
      setChecking(true);
      setError(null);
      try {
        const { data, error: statusError } = await supabase.rpc('get_borrower_pin_status');
        if (cancelled) return;
        if (statusError) throw statusError;
        setHasPin(!!data);
      } catch (statusError) {
        if (!cancelled) setError(getPinServiceErrorMessage(statusError));
      } finally {
        if (!cancelled) setChecking(false);
      }
    }
    void check();
    return () => {
      cancelled = true;
    };
  }, [statusTick]);

  async function handleVerify(candidate: string) {
    if (busy.current) return;
    setError(null);
    if (!/^\d{6}$/.test(candidate)) {
      setError('Enter exactly six digits.');
      return;
    }
    busy.current = true;
    setSubmitting(true);
    try {
      const { data, error: verifyError } = await supabase.rpc('verify_borrower_pin', { p_pin: candidate });
      if (verifyError) throw verifyError;
      if (!data) {
        setError('PIN is incorrect or temporarily locked. Try again later.');
        setPin('');
        setPinErrorRevision((revision) => revision + 1);
        return;
      }
      setPin('');
      logActivity('PIN verified', 'security', 'Six-digit sign-in PIN verified successfully.');
      markPinVerified();
    } catch (verifyError) {
      setError(getPinServiceErrorMessage(verifyError));
      setPin('');
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    setError(null);
    if (!/^\d{6}$/.test(newPin)) {
      setError('Enter exactly six digits for your new PIN.');
      return;
    }
    if (newPin !== confirmPin) {
      setError('The PIN confirmation does not match.');
      return;
    }
    busy.current = true;
    setSubmitting(true);
    try {
      const { data, error: setErrorResult } = await supabase.rpc('set_borrower_pin', {
        p_new_pin: newPin,
        p_current_pin: null,
      });
      if (setErrorResult) throw setErrorResult;
      if (!data) {
        setError('We could not save your PIN. Please try again.');
        return;
      }
      setNewPin('');
      setConfirmPin('');
      markPinVerified();
    } catch (setErrorResult) {
      setError(getPinServiceErrorMessage(setErrorResult));
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title={hasPin ? 'Enter 6-digit Security PIN' : 'Create your PIN'}
      subtitle={hasPin ? undefined : 'Set a private 6-digit PIN before entering the AniYaman workspace.'}
      showHeader={!hasPin}
    >
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      {checking ? (
        <p className="text-sm text-ink-muted" role="status">Checking PIN security…</p>
      ) : hasPin === null ? (
        <div className="space-y-3">
          <Button type="button" className="w-full" onClick={() => setStatusTick((tick) => tick + 1)}>Try again</Button>
          <Button type="button" variant="secondary" className="w-full" onClick={() => void signOut()}>Sign out</Button>
        </div>
      ) : hasPin ? (
        <div className="space-y-5">
          <SecurityPinKeypad
            title="Enter 6-digit Security PIN"
            description="Verify your identity to continue to your AniYaman workspace."
            pin={pin}
            disabled={submitting}
            errorRevision={pinErrorRevision}
            onPinChange={(value) => {
              setPin(value);
              if (error) setError(null);
            }}
            onComplete={(value) => { void handleVerify(value); }}
          />
          <Button type="button" variant="secondary" className="w-full" disabled={submitting} onClick={() => void signOut()}>Sign out</Button>
        </div>
      ) : (
        <form onSubmit={handleCreate} noValidate className="space-y-4">
          <Field label="New 6-digit PIN" htmlFor="post-signin-new-pin">
            <TextInput
              id="post-signin-new-pin"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="new-password"
              maxLength={6}
              value={newPin}
              onChange={(event) => setNewPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
              className="text-center text-xl tracking-[0.35em] tabular-nums"
            />
          </Field>
          <Field label="Confirm 6-digit PIN" htmlFor="post-signin-confirm-pin">
            <TextInput
              id="post-signin-confirm-pin"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="new-password"
              maxLength={6}
              value={confirmPin}
              onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
              className="text-center text-xl tracking-[0.35em] tabular-nums"
            />
          </Field>
          <Button type="submit" loading={submitting} className="w-full">Save PIN and continue</Button>
          <Button type="button" variant="secondary" className="w-full" disabled={submitting} onClick={() => void signOut()}>Sign out</Button>
        </form>
      )}
    </AuthLayout>
  );
}
