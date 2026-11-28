import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthLayout from '../../components/AuthLayout';
import { Alert, PageLoader } from '../../components/ui';
import { buttonClass } from '../../components/ui-utils';
import { useAuth } from '../../context/AuthContext';

/** Landing page for the email-verification link. The Supabase client reads the URL and creates the session. */
export default function AuthCallback() {
  const { session, loading } = useAuth();
  const navigate = useNavigate();

  const params = new URLSearchParams(window.location.hash.replace(/^#/, '') || window.location.search);
  const linkError = params.get('error_description') ?? params.get('error');

  useEffect(() => {
    if (loading || linkError) return;
    navigate(session ? '/' : '/signin', { replace: true });
  }, [loading, session, linkError, navigate]);

  if (linkError) {
    return (
      <AuthLayout title="Link problem">
        <Alert tone="error">{linkError.replace(/\+/g, ' ')}</Alert>
        <p className="mt-4 text-sm text-ink-muted">The link may have expired. Request a new one from the verification page.</p>
        <Link to="/verify-email" className={buttonClass('primary', 'mt-4')}>
          Get a new link
        </Link>
      </AuthLayout>
    );
  }
  return <PageLoader label="Confirming your email…" />;
}
