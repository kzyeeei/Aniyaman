import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import AuthLayout from '../../components/AuthLayout';
import { RecoveryStepper } from '../../components/RecoverySteps';
import { Alert, Button, Field, TextInput } from '../../components/ui';
import { clearRecoveryState, getResendSecondsLeft, requestPasswordRecoveryCode } from '../../lib/auth';
import { suggestEmailFix, validateEmail } from '../../utils/validators';

export default function ForgotPassword() {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? '');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const suggestion = suggestEmailFix(email);

  function goToCodeStep(normalizedEmail: string, notice: string) {
    navigate('/reset-password', { replace: true, state: { email: normalizedEmail, notice } });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const validationError = validateEmail(email);
    setEmailError(validationError);
    setFormError(null);
    if (validationError) return;

    const normalized = email.trim().toLowerCase();

    // A code was requested for this address moments ago: skip the request and go straight to the code step.
    if (getResendSecondsLeft(normalized) > 0) {
      goToCodeStep(normalized, 'We already sent a code to this address a moment ago. Enter it below, or wait for the timer to resend.');
      return;
    }

    setSubmitting(true);
    clearRecoveryState(); // starting over: drop any stale step/flag from an earlier attempt
    const result = await requestPasswordRecoveryCode(normalized);
    setSubmitting(false);

    if (result.status === 'error') {
      setFormError(result.message);
      return;
    }
    goToCodeStep(
      normalized,
      result.status === 'cooldown'
        ? 'A code was sent to this address a moment ago. Enter it below, or wait for the timer to resend.'
        : 'If an account exists for this address, a 6-digit code is on its way. Check your inbox, then Spam or Promotions.',
    );
  }

  return (
    <AuthLayout title="Reset your password" subtitle="Enter the email address registered to your account and we’ll send you a 6-digit code.">
      <RecoveryStepper current={1} />
      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <Field label="Email address" htmlFor="recovery-email" error={emailError ?? undefined} hint="Use the address you sign in with. Gmail addresses work." required>
          <TextInput
            id="recovery-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            placeholder="you@gmail.com"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setEmailError(null);
              setFormError(null);
            }}
            invalid={!!emailError}
            disabled={submitting}
          />
        </Field>
        {suggestion && (
          <button
            type="button"
            onClick={() => setEmail(suggestion)}
            className="inline-flex min-h-11 max-w-full items-center rounded-xl border border-line-strong bg-forest-soft px-3 py-2 text-left text-sm text-forest hover:border-forest/50"
          >
            <span className="min-w-0 break-words">
              Did you mean <span className="font-semibold">{suggestion}</span>? Tap to use it.
            </span>
          </button>
        )}
        <Button type="submit" loading={submitting} className="w-full">
          Send reset code
        </Button>
        <p className="text-center text-sm text-ink-muted">
          Remembered it?{' '}
          <Link to="/signin" className="inline-flex min-h-11 items-center font-semibold text-forest hover:underline">
            Back to sign in
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
