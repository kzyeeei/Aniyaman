import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Alert, PageLoader, Button, Display } from '../components/ui';
import { hasRole, homePathForRole } from '../types/roles';
import type { UserRole } from '../types/domain';
import PostSignInPin from '../components/PostSignInPin';

/** Signed-in users only. Also waits for the profile and blocks deactivated accounts. */
export function RequireAuth() {
  const { session, profile, loading, profileError, sessionWarning, signOut, pinVerified, isSigningOut } = useAuth();
  const location = useLocation();

  if (isSigningOut) return <Navigate to="/signin" replace />;
  if (loading) return <PageLoader label="Checking your session…" />;
  if (!session) return <Navigate to="/signin" replace state={{ from: location.pathname + location.search }} />;

  if (!profile || !profile.is_active) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 px-4 text-center">
        <Display className="text-2xl">{profile ? 'Account deactivated' : 'We could not load your account'}</Display>
        {sessionWarning && <Alert tone="warning">{sessionWarning}</Alert>}
        <p className="text-sm text-ink-muted">
          {profile ? 'Your account is not active. Contact AniYaman support if you think this is a mistake.' : (profileError ?? 'Please try signing in again.')}
        </p>
        <Button variant="secondary" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    );
  }
  if (!pinVerified) return <PostSignInPin />;
  return <Outlet />;
}

/** Signed-in users with a confirmed email only. */
export function RequireVerified() {
  const { isVerified } = useAuth();
  return isVerified ? <Outlet /> : <Navigate to="/verify-email" replace />;
}

export function RequireRole({ roles }: { roles: readonly UserRole[] }) {
  const { role } = useAuth();
  if (!role) return <Navigate to="/signin" replace />;
  return hasRole(role, roles) ? <Outlet /> : <Navigate to={homePathForRole(role)} replace />;
}

/** Sign-in / sign-up pages: bounce away when already signed in. */
export function PublicOnly() {
  const { session, loading, isVerified, pinVerified } = useAuth();
  if (loading) return <PageLoader />;
  if (session && !pinVerified) return <Outlet />;
  if (session) return <Navigate to={isVerified ? '/' : '/verify-email'} replace />;
  return <Outlet />;
}

/** "/" sends each role to its own home. */
export function RoleHome() {
  const { role } = useAuth();
  return <Navigate to={role ? homePathForRole(role) : '/signin'} replace />;
}
