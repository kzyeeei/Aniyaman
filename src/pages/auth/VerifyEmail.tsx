import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import AuthLayout from '../../components/AuthLayout';
import { Alert, Button, Field, TextInput } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { validateEmail } from '../../utils/validators';
import { getErrorMessage } from '../../utils/errors';

const COOLDOWN_SECONDS = 60;

export default function VerifyEmail() {
  const { user, isVerified, resendVerification, refreshSession, signOut, isSigningOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const stateEmail = (location.state as { email?: string } | null)?.email;

  const [email, setEmail] = useState(stateEmail ?? user?.email ?? '');
  const recipientEmail = email || user?.email || '';
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);

  useEffect(() => {
    if (isVerified) navigate('/', { replace: true });
  }, [isVerified, navigate]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function handleResend() {
    const problem = validateEmail(recipientEmail);
    if (problem) {
      setMessage({ tone: 'error', text: problem });
      return;
    }
    setSending(true);
    const { error } = await resendVerification(recipientEmail);
    setSending(false);
    if (error) setMessage({ tone: 'error', text: error });
    else {
      setMessage({ tone: 'success', text: `We sent a new verification link to ${recipientEmail.trim()}.` });
      setCooldown(COOLDOWN_SECONDS);
    }
  }

  async function handleCheck() {
    setChecking(true);
    const result = await refreshSession();
    setChecking(false);
    setMessage(result.error
      ? { tone: 'error', text: result.error }
      : { tone: 'info', text: 'Not verified yet. Open the link in your email, then try again.' });
  }

  async function handleUseDifferentAccount() {
    setMessage(null);
    try {
      await signOut();
      navigate('/signin', { replace: true });
    } catch (error) {
      setMessage({ tone: 'error', text: getErrorMessage(error) });
    }
  }

  return (
    <AuthLayout title="Check your email" subtitle="Verify your email address to start using AniYaman.">
      <div className="space-y-4">
        <p className="text-sm text-ink">
          We sent a verification link{recipientEmail ? <> to <strong>{recipientEmail}</strong></> : ''}. Open it on this device and you will be signed in automatically. Check your spam folder if it does not arrive within a few minutes.
        </p>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        {!user && !stateEmail && (
          <Field label="Email" htmlFor="email">
            <TextInput id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        )}
        <div className="flex flex-wrap gap-2">
          {user && (
            <Button onClick={handleCheck} loading={checking}>
              I have verified my email
            </Button>
          )}
          <Button variant="secondary" onClick={handleResend} loading={sending} disabled={cooldown > 0}>
            {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend email'}
          </Button>
        </div>
        <p className="text-sm text-ink-muted">
          {user ? (
            <button
              type="button"
              disabled={isSigningOut}
              onClick={() => void handleUseDifferentAccount()}
              className="inline-flex min-h-11 items-center font-semibold text-forest hover:underline disabled:opacity-60"
            >
              {isSigningOut ? 'Signing out…' : 'Use a different account'}
            </button>
          ) : (
            <Link to="/signin" className="inline-flex min-h-11 items-center font-semibold text-forest hover:underline">
              Back to sign in
            </Link>
          )}
        </p>
      </div>
    </AuthLayout>
  );
}
