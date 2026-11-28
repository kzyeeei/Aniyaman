import { Suspense, lazy } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { Display, Spinner } from '../components/ui';
import { buttonClass } from '../components/ui-utils';
import { BORROWER_ROLES, STAFF_ROLES } from '../types/roles';
import { PublicOnly, RequireAuth, RequireRole, RequireVerified, RoleHome } from './guards';

import SignIn from '../pages/auth/SignIn';
import SignUp from '../pages/auth/SignUp';
import ForgotPassword from '../pages/auth/ForgotPassword';
import ResetPassword from '../pages/auth/ResetPassword';
import VerifyEmail from '../pages/auth/VerifyEmail';
import AuthCallback from '../pages/auth/AuthCallback';
const Dashboard = lazy(() => import('../pages/borrower/Dashboard'));
const Profile = lazy(() => import('../pages/borrower/Profile'));
const Products = lazy(() => import('../pages/borrower/Products'));
const Applications = lazy(() => import('../pages/borrower/Applications'));
const ApplicationForm = lazy(() => import('../pages/borrower/ApplicationForm'));
const Loans = lazy(() => import('../pages/borrower/Loans'));
const LoanDetail = lazy(() => import('../pages/borrower/LoanDetail'));
const Payments = lazy(() => import('../pages/borrower/Payments'));
const PaymentNew = lazy(() => import('../pages/borrower/PaymentNew'));
const BorrowerLayout = lazy(() => import('../components/BorrowerLayout'));
const StaffWorkspace = lazy(() => import('../pages/staff/StaffWorkspace'));

function NotFound() {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 px-4 text-center">
      <Display className="text-3xl">Page not found</Display>
      <p className="text-sm text-ink-muted">The page you are looking for does not exist or has moved.</p>
      <Link to="/" className={buttonClass('primary')}>
        Go to home
      </Link>
    </div>
  );
}

function RouteFallback() {
  return (
    <div role="status" aria-live="polite" className="flex min-h-dvh items-center justify-center text-forest">
      <Spinner className="h-7 w-7" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}

export default function AppRoutes() {
  return (
    <Suspense fallback={<RouteFallback />}>
    <Routes>
      <Route element={<PublicOnly />}>
        <Route path="/signin" element={<SignIn />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
      </Route>
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/auth/callback" element={<AuthCallback />} />

      <Route element={<RequireAuth />}>
        <Route element={<RequireVerified />}>
          <Route path="/" element={<RoleHome />} />

          <Route element={<RequireRole roles={BORROWER_ROLES} />}>
            <Route path="/app" element={<BorrowerLayout />}>
              <Route index element={<Dashboard />} />
              <Route path="profile" element={<Profile />} />
              <Route path="products" element={<Products />} />
              <Route path="applications" element={<Applications />} />
              <Route path="applications/new" element={<ApplicationForm />} />
              <Route path="applications/:id" element={<ApplicationForm />} />
              <Route path="loans" element={<Loans />} />
              <Route path="loans/:id" element={<LoanDetail />} />
              <Route path="payments" element={<Payments />} />
              <Route path="payments/new" element={<PaymentNew />} />
            </Route>
          </Route>

          <Route element={<RequireRole roles={STAFF_ROLES} />}>
            <Route path="/staff" element={<StaffWorkspace />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
  );
}
