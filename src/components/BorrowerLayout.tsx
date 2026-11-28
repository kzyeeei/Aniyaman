import { Outlet } from 'react-router-dom';
import AppShell, { type ShellNavItem } from './AppShell';

const NAV: ShellNavItem[] = [
  { key: 'dashboard', to: '/app', end: true, label: 'Dashboard', icon: 'home' },
  { key: 'products', to: '/app/products', label: 'Loan products', icon: 'leaf' },
  { key: 'applications', to: '/app/applications', label: 'Applications', icon: 'file' },
  { key: 'loans', to: '/app/loans', label: 'My loans', icon: 'wallet' },
  { key: 'payments', to: '/app/payments', label: 'Payments', icon: 'card' },
  { key: 'profile', to: '/app/profile', label: 'Profile', icon: 'user' },
];

export default function BorrowerLayout() {
  return (
    <AppShell items={NAV} workspaceLabel="Borrower workspace">
      <Outlet />
    </AppShell>
  );
}
