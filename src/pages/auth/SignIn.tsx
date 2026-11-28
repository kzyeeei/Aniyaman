import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import AuthLayout from '../../components/AuthLayout';
import { Alert, Button, Field, TextInput } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { collectErrors, hasErrors, validateEmail, type FieldErrors } from '../../utils/validators';
import PostSignInPin from '../../components/PostSignInPin';

export default function SignIn() {
  const { signIn, sessionMessage, sessionWarning, session, pinVerified, isSigningOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const signInState = location.state as { from?: string; email?: string; notice?: string; noticeTitle?: string } | null;
  const from = signInState?.from ?? '/';

  // Keep the success banner in local state, then clear it from history so a refresh doesn't replay it.
  const [banner] = useState(() => (signInState?.notice ? { title: signInState.noticeTitle ?? 'Account created', text: signInState.notice } : null));
  useEffect(() => {
    if (signInState?.notice) navigate(location.pathname, { replace: true, state: { from: signInState.from, email: signInState.email } });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [email, setEmail] = useState(signInState?.email ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<FieldErrors<'email' | 'password'>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (session && !pinVerified && !isSigningOut) return <PostSignInPin />;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (isSigningOut) return;
    const found = collectErrors({ email: validateEmail(email), password: password ? null : 'Enter your password.' });
    setErrors(found);
    setFormError(null);
    if (hasErrors(found)) return;

    setSubmitting(true);
    const result = await signIn(email, password);
    setSubmitting(false);
    if (result.unverified) {
      navigate('/verify-email', { state: { email: email.trim() } });
      return;
    }
    if (result.error) {
      setFormError(result.error);
      return;
    }
    navigate(from, { replace: true });
  }

  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to manage your loans and payments.">
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {isSigningOut && <Alert tone="info">Signing out securely…</Alert>}
        {banner && <Alert tone="success" title={banner.title}>{banner.text}</Alert>}
        {(formError || sessionMessage) && <Alert tone="error">{formError ?? sessionMessage}</Alert>}
        {!isSigningOut && !formError && !sessionMessage && sessionWarning && <Alert tone="warning">{sessionWarning}</Alert>}
        <Field label="Email" htmlFor="email" error={errors.email}>
          <TextInput id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!errors.email} disabled={isSigningOut} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password}>
          <TextInput id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" autoFocus={!!banner && !!email} value={password} onChange={(e) => setPassword(e.target.value)} invalid={!!errors.password} disabled={isSigningOut} />
        </Field>
        <label className="-mt-1 inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink-muted">
          <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} disabled={isSigningOut} className="h-4 w-4 rounded border-line accent-[var(--color-forest)]" />
          Show password
        </label>
        <div className="-mt-2 text-right">
          <Link
            to="/forgot-password"
            state={{ email: email.trim() }}
            className="inline-flex min-h-11 items-center font-semibold text-forest hover:underline"
          >
            Forgot password?
          </Link>
        </div>
        <Button type="submit" loading={submitting} disabled={isSigningOut} className="w-full">
          Sign in
        </Button>
        <p className="text-center text-sm text-ink-muted">
          New to AniYaman?{' '}
          <Link
            to="/signup"
            aria-disabled={isSigningOut || undefined}
            onClick={(event) => { if (isSigningOut) event.preventDefault(); }}
            className={`inline-flex min-h-11 items-center font-semibold text-forest hover:underline ${isSigningOut ? 'pointer-events-none opacity-60' : ''}`}
          >
            Create an account
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
