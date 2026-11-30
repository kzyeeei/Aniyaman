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

/** True while this tab is in the middle of a password recovery (code verified or reset link opened). */
export function isRecoveryInProgress(): boolean {
  return readRecoveryPending() !== null;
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

const errorText = (e: ErrorLike) => `${e.code ?? ''} ${e.message ?? ''}`;

/** Supabase's shared mailer caps emails per hour project-wide; this is the code for that cap. */
const isEmailQuota = (e: ErrorLike) => /over_email_send_rate_limit|email rate limit exceeded/i.test(errorText(e));

const isRateLimited = (e: ErrorLike) =>
  e.status === 429 || /rate.?limit|too many requests|\b429\b|for security purposes/i.test(errorText(e));

const isSendFailure = (e: ErrorLike) =>
  /error sending|smtp|unexpected_failure|failed to send|\b5\d\d\b/i.test(errorText(e)) || (typeof e.status === 'number' && e.status >= 500);

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * Asks Supabase to email a 6-digit recovery code (Reset Password template with {{ .Token }}).
 * Supabase answers "success" for unregistered addresses on purpose (no account enumeration),
 * so the UI wording stays neutral: "If an account exists…".
 */
export async function requestPasswordRecoveryCode(email: string): Promise<RecoveryRequestResult> {
  const normalized = email.trim().toLowerCase();
  if (isOffline()) return { status: 'error', message: 'You appear to be offline. Connect to the internet, then request the code again.' };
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
  if (isEmailQuota(e)) {
    // The built-in Supabase mailer allows only a few emails per hour for the whole project.
    console.warn('[auth] Recovery email blocked by the Supabase email quota. Configure Custom SMTP (see supabase/templates/README.md).', e);
    return {
      status: 'error',
      message: 'Our email service has reached its hourly sending limit, so your code could not be sent. Please try again in about an hour, or contact AniYaman support.',
    };
  }
  if (isRateLimited(e)) {
    const wait = parseRetryAfter(message);
    if (wait !== null) {
      // Per-user interval: a code was sent a moment ago, so let the user go enter it.
      saveResendDeadline(email, wait);
      return { status: 'cooldown', retryAfter: wait };
    }
    return {
      status: 'error',
      message: 'Too many reset requests were made recently. Please wait a few minutes before trying again, or contact AniYaman support.',
    };
  }
  if (isSendFailure(e)) {
    console.warn('[auth] Recovery email could not be sent. Check Supabase → Authentication → Emails → SMTP Settings and Logs → Auth.', e);
    return {
      status: 'error',
      message: 'We could not deliver the email right now. Check that the address is correct and try again in a few minutes. If this keeps happening, contact AniYaman support.',
    };
  }
  if (/user not found|email not found|not registered|no user/i.test(message)) {
    return { status: 'sent' }; // never reveal whether an address is registered
  }
  if (/failed to fetch|network|load failed/i.test(message)) {
    return { status: 'error', message: 'We could not reach the server. Check your connection and try again.' };
  }
  return { status: 'error', message: getErrorMessage(error) };
}

function otpErrorMessage(error: unknown): string {
  const e = asErrorLike(error);
  if (isRateLimited(e)) return 'Too many attempts. Please wait a minute, then try again.';
  if (/otp_expired|expired/i.test(errorText(e))) return 'That code has expired. Tap Resend code and use the newest email.';
  if (/invalid|otp|token/i.test(errorText(e))) {
    return 'That code is incorrect or was replaced by a newer one. Use the latest email we sent, or request a new code.';
  }
  return getErrorMessage(error);
}

/* ---------- Verifying the code ---------- */

/** Returns null on success (a recovery session now exists) or a user-facing message. */
export async function verifyRecoveryCode(email: string, code: string): Promise<string | null> {
  const token = code.replace(/\s+/g, '');
  if (token.length !== RECOVERY_CODE_LENGTH || !/^[0-9]+$/.test(token)) return `Enter the ${RECOVERY_CODE_LENGTH}-digit code from your email (numbers only).`;
  if (isOffline()) return 'You appear to be offline. Connect to the internet, then verify the code again.';
  try {
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token,
      type: 'recovery',
    });
    if (!error) {
      markRecoveryPending(email);
      return null;
    }
    return otpErrorMessage(error);
  } catch (error) {
    return getErrorMessage(error);
  }
}

/* ---------- Saving the new password (Step 3) ---------- */

export type RecoveryPasswordResult =
  | { status: 'ok' }
  /** There is genuinely no usable recovery session (never created, signed out, or the token expired). */
  | { status: 'expired' }
  | { status: 'error'; message: string };

const SESSION_GONE_CODES = ['session_not_found', 'session_expired', 'bad_jwt', 'no_authorization', 'refresh_token_not_found', 'refresh_token_already_used'];

/** Only true for errors that really mean "the session/JWT is gone or expired". */
function isSessionGone(error: unknown): boolean {
  const e = asErrorLike(error);
  if (e.code && SESSION_GONE_CODES.includes(e.code)) return true;
  return /auth session missing|session.*(missing|not found|expired)|invalid jwt|jwt expired|not authenticated/i.test(e.message ?? '') || e.status === 401;
}

/**
 * Sets the new password using the live Supabase session created by verifyOtp (or the email link).
 * Reads the session from Supabase itself instead of trusting React state, and reports an
 * "expired" result only when the session is truly gone; any other failure keeps its own message.
 */
export async function setRecoveredPassword(newPassword: string): Promise<RecoveryPasswordResult> {
  if (isOffline()) return { status: 'error', message: 'You appear to be offline. Connect to the internet, then try again.' };
  try {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !data.session) return { status: 'expired' };

    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (!error) return { status: 'ok' };

    const e = asErrorLike(error);
    if (/same_password|different from the old password/i.test(errorText(e))) {
      return { status: 'error', message: 'Choose a password you have not used before.' };
    }
    if (isSessionGone(error)) return { status: 'expired' };
    // weak_password, rate limits, network problems, ...: show what Supabase actually said.
    return { status: 'error', message: e.code === 'weak_password' && e.message ? e.message : getErrorMessage(error) };
  } catch (error) {
    if (isSessionGone(error)) return { status: 'expired' };
    return { status: 'error', message: getErrorMessage(error) };
  }
}

/* ---------- Security PIN (Profile → Account & Security) ---------- */

export const PIN_LENGTH = 6;
/** Mirrors the server rule in verify_borrower_pin: 5 wrong PINs in a row lock verification for this long. */
export const PIN_LOCK_MINUTES = 15;

export interface PinLockStatus {
  hasPin: boolean;
  /** Seconds until verification unlocks (0 when not locked). */
  lockedSeconds: number;
  /** Attempts left before a lock, or null when the server cannot say (older database). */
  attemptsLeft: number | null;
}

const isMissingFunction = (error: unknown): boolean => {
  const e = asErrorLike(error);
  return e.code === 'PGRST202' || /schema cache|could not find the function/i.test(e.message ?? '');
};

/** Reads PIN setup + lock state. Falls back to get_borrower_pin_status if the lock-status SQL is not installed yet. */
export async function getPinLockStatus(): Promise<PinLockStatus> {
  const { data, error } = await supabase.rpc('get_borrower_pin_lock_status');
  if (!error) {
    const row = (Array.isArray(data) ? data[0] : data) as { has_pin: boolean; locked_seconds: number; attempts_left: number } | null | undefined;
    if (!row) return { hasPin: false, lockedSeconds: 0, attemptsLeft: null };
    return { hasPin: !!row.has_pin, lockedSeconds: Math.max(0, row.locked_seconds), attemptsLeft: row.attempts_left };
  }
  if (!isMissingFunction(error)) throw error;
  const fallback = await supabase.rpc('get_borrower_pin_status');
  if (fallback.error) throw fallback.error;
  return { hasPin: !!fallback.data, lockedSeconds: 0, attemptsLeft: null };
}

export type PinVerifyResult =
  | { status: 'ok' }
  | { status: 'wrong'; attemptsLeft: number | null }
  | { status: 'locked'; lockedSeconds: number };

/** Verifies the current PIN against borrower_security_settings. Throws on service errors. */
export async function verifyCurrentPin(pin: string): Promise<PinVerifyResult> {
  const { data, error } = await supabase.rpc('verify_borrower_pin', { p_pin: pin });
  if (error) throw error;
  if (data) return { status: 'ok' };
  const lock = await getPinLockStatus().catch(() => null);
  if (lock && lock.lockedSeconds > 0) return { status: 'locked', lockedSeconds: lock.lockedSeconds };
  return { status: 'wrong', attemptsLeft: lock?.attemptsLeft ?? null };
}

/** Creates the PIN (currentPin = null) or changes it. Returns false when the current PIN was wrong or the account is locked. */
export async function saveSecurityPin(newPin: string, currentPin: string | null): Promise<boolean> {
  const { data, error } = await supabase.rpc('set_borrower_pin', { p_new_pin: newPin, p_current_pin: currentPin });
  if (error) throw error;
  return !!data;
}

/** "Forgot PIN?" step 1: emails a 6-digit code to the signed-in user's own address (no new account is created). */
export async function requestPinResetCode(email: string): Promise<RecoveryRequestResult> {
  const normalized = email.trim().toLowerCase();
  if (isOffline()) return { status: 'error', message: 'You appear to be offline. Connect to the internet, then request the code again.' };
  try {
    const { error } = await supabase.auth.signInWithOtp({ email: normalized, options: { shouldCreateUser: false } });
    if (!error) {
      saveResendDeadline(normalized, RECOVERY_RESEND_SECONDS);
      return { status: 'sent' };
    }
    return mapRequestError(error, normalized);
  } catch (error) {
    return mapRequestError(error, normalized);
  }
}

/** "Forgot PIN?" step 2. Returns null on success or a user-facing message. */
export async function verifyPinResetCode(email: string, code: string): Promise<string | null> {
  const token = code.replace(/\s+/g, '');
  if (token.length !== RECOVERY_CODE_LENGTH || !/^[0-9]+$/.test(token)) return `Enter the ${RECOVERY_CODE_LENGTH}-digit code from your email (numbers only).`;
  if (isOffline()) return 'You appear to be offline. Connect to the internet, then verify the code again.';
  try {
    const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: 'email' });
    return error ? otpErrorMessage(error) : null;
  } catch (error) {
    return getErrorMessage(error);
  }
}

/** "Forgot PIN?" step 3: sets a new PIN. The server requires an email-OTP session from the last 10 minutes. */
export async function resetPinWithEmailOtp(newPin: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('reset_borrower_pin_with_email_otp', { p_new_pin: newPin });
  if (error) throw error;
  return !!data;
}
