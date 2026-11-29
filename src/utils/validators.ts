import type { Profile } from '../types/domain';
import { calculateAge, isValidYmd, phToday } from './dates';

/** A check returns an error message, or null when the value is valid. */
export type Check = string | null;
export type FieldErrors<K extends string = string> = Partial<Record<K, string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Same pattern as the profiles.mobile_number check constraint. */
const MOBILE_RE = /^(\+63|0)9[0-9]{9}$/;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function normalizeMobile(raw: string): string {
  return raw.replace(/[\s\-().]/g, '');
}

export function validateEmail(value: string): Check {
  const v = value.trim();
  if (!v) return 'Enter your email address.';
  return EMAIL_RE.test(v) ? null : 'Enter a valid email address.';
}

const DOMAIN_TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'gmail.om': 'gmail.com',
  'gmil.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmaill.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'hotmial.com': 'hotmail.com',
  'hotmail.con': 'hotmail.com',
};

/** Returns a corrected address when the domain looks like a common typo (e.g. name@gmial.com), else null. */
export function suggestEmailFix(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (EMAIL_RE.test(v) === false) return null;
  const at = v.lastIndexOf('@');
  const fixed = DOMAIN_TYPOS[v.slice(at + 1)];
  return fixed ? `${v.slice(0, at)}@${fixed}` : null;
}

export function validatePassword(value: string): Check {
  if (!value) return 'Enter a password.';
  if (value.length < 8) return 'Use at least 8 characters.';
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return 'Include at least one letter and one number.';
  return null;
}

/** Six numeric digits, used for the Security PIN. */
export function validatePin(value: string, label = 'PIN'): Check {
  return /^\d{6}$/.test(value) ? null : `${cap(label)} must be exactly 6 digits.`;
}

export function validateName(value: string, label: string, required = true): Check {
  const v = value.trim();
  if (!v) return required ? `Enter your ${label}.` : null;
  if (v.length > 60) return `${cap(label)} is too long.`;
  return /^[\p{L}][\p{L}\s.'-]*$/u.test(v) ? null : `${cap(label)} contains invalid characters.`;
}

export function validateMobile(value: string, required = true): Check {
  const v = normalizeMobile(value);
  if (!v) return required ? 'Enter your mobile number.' : null;
  return MOBILE_RE.test(v) ? null : 'Enter a Philippine mobile number starting with 09 or +639.';
}

export function validateBirthDate(value: string, required = true): Check {
  if (!value) return required ? 'Enter your birth date.' : null;
  if (!isValidYmd(value)) return 'Enter a valid date.';
  if (value > phToday()) return 'Birth date cannot be in the future.';
  const age = calculateAge(value);
  if (age < 18) return 'You must be at least 18 years old to apply.';
  return age > 110 ? 'Enter a valid birth date.' : null;
}

export function validateRequiredText(value: string, label: string, minLength = 1, maxLength = 500): Check {
  const v = value.trim();
  if (!v) return `Enter ${label}.`;
  if (v.length < minLength) return `${cap(label)} must be at least ${minLength} characters.`;
  return v.length > maxLength ? `${cap(label)} must be at most ${maxLength} characters.` : null;
}

export function validatePostalCode(value: string): Check {
  const v = value.trim();
  return !v || /^\d{4}$/.test(v) ? null : 'Postal code has 4 digits.';
}

export function validateReference(value: string): Check {
  const v = value.trim();
  if (v.length < 4) return 'Enter the reference number from your receipt (at least 4 characters).';
  if (v.length > 64) return 'Reference number is too long.';
  return /^[A-Za-z0-9\-_/ ]+$/.test(v) ? null : 'Use only letters, numbers, dashes and slashes.';
}

/* ---------- Files ---------- */
interface FileRules {
  maxBytes: number;
  allowedTypes: readonly string[];
  description: string;
}

export const DOCUMENT_FILE_RULES: FileRules = {
  maxBytes: 10 * 1024 * 1024,
  allowedTypes: ['application/pdf', 'image/jpeg', 'image/png'],
  description: 'JPEG, PNG or PDF, up to 10 MB',
};

export const PROOF_FILE_RULES: FileRules = {
  maxBytes: 5 * 1024 * 1024,
  allowedTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
  description: 'PDF, JPG, PNG or WebP, up to 5 MB',
};

export const fileAccept = (rules: FileRules): string => rules.allowedTypes.join(',');

export function validateFile(file: File | null | undefined, rules: FileRules, required = true): Check {
  if (!file) return required ? 'Choose a file to upload.' : null;
  if (file.size === 0) return 'This file is empty.';
  if (!rules.allowedTypes.includes(file.type)) return `Unsupported file type. Use ${rules.description}.`;
  return file.size > rules.maxBytes ? `File is too large. Use ${rules.description}.` : null;
}

/* ---------- Helpers ---------- */
export function collectErrors<K extends string>(checks: Record<K, Check>): FieldErrors<K> {
  const out: FieldErrors<K> = {};
  for (const key of Object.keys(checks) as K[]) {
    const message = checks[key];
    if (message) out[key] = message;
  }
  return out;
}

export function hasErrors(errors: object): boolean {
  return Object.keys(errors).length > 0;
}

export const nullIfBlank = (value: string): string | null => (value.trim() === '' ? null : value.trim());

/** Profile fields a borrower must fill in before submitting an application. */
export function getMissingProfileFields(profile: Profile | null): string[] {
  if (!profile) return ['profile'];
  const missing: string[] = [];
  if (!profile.first_name.trim()) missing.push('first name');
  if (!profile.last_name.trim()) missing.push('last name');
  if (!profile.mobile_number) missing.push('mobile number');
  if (!profile.birth_date) missing.push('birth date');
  if (!profile.address_line?.trim()) missing.push('street address');
  if (!profile.barangay?.trim()) missing.push('barangay');
  if (!profile.city_municipality?.trim()) missing.push('city or municipality');
  if (!profile.province?.trim()) missing.push('province');
  return missing;
}
