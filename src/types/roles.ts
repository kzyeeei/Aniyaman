import type { UserRole } from './domain';

export const STAFF_ROLES: readonly UserRole[] = ['credit_officer', 'collection_staff', 'admin'];
export const BORROWER_ROLES: readonly UserRole[] = ['borrower'];

export const ROLE_LABELS: Record<UserRole, string> = {
  borrower: 'Borrower',
  credit_officer: 'Credit officer',
  collection_staff: 'Collection staff',
  admin: 'Administrator',
};

export function isStaffRole(role: UserRole | null | undefined): boolean {
  return !!role && STAFF_ROLES.includes(role);
}

export function hasRole(role: UserRole | null | undefined, allowed: readonly UserRole[]): boolean {
  return !!role && allowed.includes(role);
}

/** Where each role lands after signing in. */
export function homePathForRole(role: UserRole): string {
  return role === 'borrower' ? '/app' : '/staff';
}
