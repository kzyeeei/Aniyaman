import { supabase } from './supabase';
import { getErrorMessage } from '../utils/errors';

/** Length of the Supabase email OTP. Must match Authentication → Providers → Email → "Email OTP length" (default 6). */
export const RECOVERY_CODE_LENGTH = 6;
/** Default wait before another code can be requested (Supabase enforces ~60s per user). */
export const RECOVERY_RESEND_SECONDS = 60;

const PENDING_KEY = 'aniyaman_recovery_pending';
const RESEND_KEY = 'aniyaman_recovery_resend';

/* ---------- Transient recovery state (sessionStorage, cleared on success / cancel) ---------- */

function readJson<T>(key: string): T | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage can be unavailable (private mode); the flow still works for this page view */
  }
}

/** Marks that this browser holds a verified recovery session that must finish (or be cancelled). */
export function markRecoveryPending(email: string | null | undefined): void {
  writeJson(PENDING_KEY, { email: (email ?? '').trim().toLowerCase() });
}

export function readRecoveryPending(): { email: string } | null {
  return readJson<{ email: string }>(PENDING_KEY);
}

/** Forgets transient recovery state. Keeps the resend timer when the user only changes the email address. */
export function clearRecoveryState(keepResendTimer = false): void {
  try {
    window.sessionStorage.removeItem(PENDING_KEY);
    if (!keepResendTimer) window.sessionStorage.removeItem(RESEND_KEY);
  } catch {
    /* ignore */
  }
}

function saveResendDeadline(email: string, seconds: number): void {
  writeJson(RESEND_KEY, { email: email.trim().toLowerCase(), at: Date.now() + seconds * 1000 });
}

/** Seconds left before another code may be requested for this email (0 when ready). */
export function getResendSecondsLeft(email: string): number {
  const saved = readJson<{ email: string; at: number }>(RESEND_KEY);
  if (!saved || saved.email !== email.trim().toLowerCase()) return 0;
  return Math.max(0, Math.ceil((saved.at - Date.now()) / 1000));
}

/* ---------- Requesting a code ---------- */

export type RecoveryRequestResult =
  | { status: 'sent' }
  /** A code was already sent moments ago; the user can enter it or wait to resend. */
  | { status: 'cooldown'; retryAfter: number }
  | { status: 'error'; message: string };

type ErrorLike = { message?: string; status?: number; code?: string };

const asErrorLike = (error: unknown): ErrorLike =>
  typeof error === 'object' && error ? (error as ErrorLike) : { message: String(error ?? '') };

/** "For security purposes, you can only request this after 42 seconds." → 42 */
function parseRetryAfter(message: string): number | null {
  const match = /after (\d+) seconds?/i.exec(message);
  return match ? Math.min(Number(match[1]), 3600) : null;
}

const isRateLimited = (e: ErrorLike) =>
  e.status === 429 || /rate.?limit|too many requests|\b429\b|for security purposes/i.test(`${e.code ?? ''} ${e.message ?? ''}`);

const isSendFailure = (e: ErrorLike) =>
  /error sending|smtp|unexpected_failure|failed to send/i.test(`${e.code ?? ''} ${e.message ?? ''}`);

/**
 * Asks Supabase to email a 6-digit recovery code (Reset Password template with {{ .Token }}).
 * Supabase answers "success" for unregistered addresses on purpose (no account enumeration),
 * so the UI wording stays neutral: "If an account exists…".
 */
export async function requestPasswordRecoveryCode(email: string): Promise<RecoveryRequestResult> {
  const normalized = email.trim().toLowerCase();
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(normalized, {
      // Only used if the user taps the link in the email instead of typing the code.
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (!error) {
      saveResendDeadline(normalized, RECOVERY_RESEND_SECONDS);
      return { status: 'sent' };
    }
    return mapRequestError(error, normalized);
  } catch (error) {
    return mapRequestError(error, normalized);
  }
}

function mapRequestError(error: unknown, email: string): RecoveryRequestResult {
  const e = asErrorLike(error);
  const message = e.message ?? '';
  if (isRateLimited(e)) {
    const wait = parseRetryAfter(message);
    if (wait !== null) {
      // Per-user interval: a code was sent a moment ago, so let the user go enter it.
      saveResendDeadline(email, wait);
      return { status: 'cooldown', retryAfter: wait };
    }
    return {
      status: 'error',
      message: 'We have sent a lot of reset emails recently. Please wait a while before trying again, or contact AniYaman support.',
    };
  }
  if (isSendFailure(e)) {
    return { status: 'error', message: 'We could not send the email right now. Please try again in a few minutes.' };
  }
  if (/user not found|email not found|not registered|no user/i.test(message)) {
    return { status: 'sent' }; // never reveal whether an address is registered
  }
  return { status: 'error', message: getErrorMessage(error) };
}

/* ---------- Verifying the code ---------- */

/** Returns null on success (a recovery session now exists) or a user-facing message. */
export async function verifyRecoveryCode(email: string, code: string): Promise<string | null> {
  try {
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: code.trim(),
      type: 'recovery',
    });
    if (!error) {
      markRecoveryPending(email);
      return null;
    }
    const e = asErrorLike(error);
    if (isRateLimited(e)) return 'Too many attempts. Please wait a minute, then try again.';
    if (/expired|invalid|otp|token/i.test(`${e.code ?? ''} ${e.message ?? ''}`)) {
      return 'That code is incorrect or has expired. Use the newest email we sent, or request a new code.';
    }
    return getErrorMessage(error);
  } catch (error) {
    return getErrorMessage(error);
  }
}
