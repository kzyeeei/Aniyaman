import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthLayout from '../../components/AuthLayout';
import { Alert, Button, Field, TextInput } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { collectErrors, hasErrors, normalizeMobile, validateEmail, validateMobile, validateName, validatePassword, type FieldErrors } from '../../utils/validators';
import { getErrorMessage } from '../../utils/errors';

type Key = 'firstName' | 'middleName' | 'lastName' | 'email' | 'mobile' | 'password' | 'confirm' | 'terms';

export default function SignUp() {
  const { signUp, signOut } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ firstName: '', middleName: '', lastName: '', email: '', mobile: '', password: '', confirm: '' });
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<FieldErrors<Key>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const found = collectErrors<Key>({
      firstName: validateName(form.firstName, 'first name'),
      middleName: validateName(form.middleName, 'middle name', false),
      lastName: validateName(form.lastName, 'last name'),
      email: validateEmail(form.email),
      mobile: validateMobile(form.mobile),
      password: validatePassword(form.password),
      confirm: form.confirm === form.password ? null : 'Passwords do not match.',
      terms: terms ? null : 'Accept the terms to continue.',
    });
    setErrors(found);
    setFormError(null);
    if (hasErrors(found)) return;

    setSubmitting(true);
    try {
      const email = form.email.trim().toLowerCase();
      const result = await signUp({
        email,
        password: form.password,
        firstName: form.firstName,
        middleName: form.middleName,
        lastName: form.lastName,
        mobileNumber: normalizeMobile(form.mobile),
      });
      if (result.error) {
        setFormError(result.error);
        return;
      }

      if (!result.needsEmailVerification) await signOut();
      navigate('/signin', {
        replace: true,
        state: {
          email,
          notice: result.needsEmailVerification
            ? 'Your account was created. Check your email to confirm your address, then sign in.'
            : 'Your account was created. You can now sign in.',
        },
      });
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout title="Create your account" subtitle="Borrower accounts are free. You can finish your profile after signing up.">
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name" htmlFor="firstName" error={errors.firstName} required>
            <TextInput id="firstName" autoComplete="given-name" value={form.firstName} onChange={set('firstName')} invalid={!!errors.firstName} />
          </Field>
          <Field label="Last name" htmlFor="lastName" error={errors.lastName} required>
            <TextInput id="lastName" autoComplete="family-name" value={form.lastName} onChange={set('lastName')} invalid={!!errors.lastName} />
          </Field>
        </div>
        <Field label="Middle name" htmlFor="middleName" error={errors.middleName}>
          <TextInput id="middleName" autoComplete="additional-name" value={form.middleName} onChange={set('middleName')} invalid={!!errors.middleName} />
        </Field>
        <Field label="Email" htmlFor="email" error={errors.email} required>
          <TextInput id="email" type="email" autoComplete="email" value={form.email} onChange={set('email')} invalid={!!errors.email} />
        </Field>
        <Field label="Mobile number" htmlFor="mobile" error={errors.mobile} required>
          <TextInput id="mobile" type="tel" autoComplete="tel" value={form.mobile} onChange={set('mobile')} invalid={!!errors.mobile} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password} hint="At least 8 characters with a letter and a number." required>
          <TextInput id="password" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} invalid={!!errors.password} />
        </Field>
        <Field label="Confirm password" htmlFor="confirm" error={errors.confirm} required>
          <TextInput id="confirm" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} invalid={!!errors.confirm} />
        </Field>
        <div>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-line-strong bg-canvas px-3 py-2.5 text-sm font-medium leading-5 text-ink transition-colors has-[:checked]:border-forest has-[:checked]:bg-forest-soft">
            <input
              type="checkbox"
              checked={terms}
              onChange={(e) => setTerms(e.target.checked)}
              aria-invalid={!!errors.terms || undefined}
              aria-describedby={errors.terms ? 'signup-terms-error' : undefined}
              className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded border-2 border-forest accent-[var(--color-forest)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop"
            />
            <span>I agree to the AniYaman terms of service and consent to the processing of my personal data for loan evaluation.</span>
          </label>
          {errors.terms && <p id="signup-terms-error" className="mt-1 text-xs text-red-700" role="alert">{errors.terms}</p>}
        </div>
        <Button type="submit" loading={submitting} className="w-full">
          Create account
        </Button>
        <p className="text-center text-sm text-ink-muted">
          Already registered?{' '}
          <Link to="/signin" className="inline-flex min-h-11 items-center font-semibold text-forest hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
