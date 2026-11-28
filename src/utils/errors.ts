export class DbError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'DbError';
    this.code = code;
  }
}

interface PostgrestLike {
  message: string;
  code?: string;
}

/** Returns `data` or throws a DbError. Use for queries that must return rows. */
export function unwrap<T>(res: { data: T | null; error: PostgrestLike | null }): T {
  if (res.error) throw new DbError(res.error.message, res.error.code);
  return res.data as T;
}

/** Same as unwrap but keeps `null` (for maybeSingle()). */
export function unwrapMaybe<T>(res: { data: T | null; error: PostgrestLike | null }): T | null {
  if (res.error) throw new DbError(res.error.message, res.error.code);
  return res.data;
}

const FRIENDLY: [RegExp, string][] = [
  [/invalid login credentials/i, 'Incorrect email or password.'],
  [/email not confirmed/i, 'Please verify your email before signing in.'],
  [/user already registered/i, 'An account with this email already exists.'],
  [/rate limit|too many requests|security purposes/i, 'Too many attempts. Please wait a minute and try again.'],
  [/failed to fetch|networkerror|network request failed|load failed|err_internet_disconnected|network error/i, 'Cannot reach the server. Check your internet connection and try again.'],
  [/timed? ?out|timeout|aborterror|gateway time-?out|status (code )?504/i, 'The server took too long to respond. Please try again in a moment.'],
  [/status (code )?(500|502|503)|internal server error|service unavailable|bad gateway/i, 'The service is temporarily unavailable. Please try again in a few minutes.'],
  [/error sending (recovery|confirmation|magic link|email)|smtp|unexpected_failure/i, 'We could not send the email right now. Please try again in a few minutes.'],
  [/auth session missing|session_not_found|session from session_id claim/i, 'Your reset session has expired. Request a new code to continue.'],
  [/password should be at least/i, 'Password must be at least 8 characters.'],
  [/new password should be different/i, 'Choose a password you have not used before.'],
  [/row-level security|violates row-level|permission denied|not authorized|42501/i, 'You do not have permission to do that.'],
  [/jwt expired|invalid jwt|refresh token/i, 'Your session expired. Please sign in again.'],
  [/payments_rejection_reason_chk/i, 'Add a clear reviewer remark (at least 10 characters) explaining what the borrower needs to fix.'],
  [/payments_reference_uq|duplicate key value.*reference/i, 'This reference number was already submitted for that payment channel.'],
  [/duplicate key value|already exists/i, 'That record already exists.'],
  [/json object requested, multiple \(or no\) rows|no rows returned|PGRST116/i, 'We could not find that record. It may have been removed or changed.'],
  [/payload too large|file too large|exceeded the maximum allowed size/i, 'That file is too large. Choose a smaller file.'],
  [/bucket not found|object not found/i, 'That file is no longer available.'],
];

/** True when the message is a raw database/driver message that borrowers should never see. */
const TECHNICAL = /PGRST\d+|relation ".*" does not exist|column ".*" (of relation|does not exist)|syntax error at|violates (foreign key|check|not-null)|null value in column|invalid input syntax|cannot read propert|undefined is not|is not a function|unexpected token|\bSQLSTATE\b|schema cache/i;

const GENERIC_ERROR = 'Something went wrong on our side. Please try again, and contact support if it keeps happening.';

export function getErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : typeof err === 'object' && err && 'message' in err
          ? String((err as { message: unknown }).message)
          : GENERIC_ERROR;
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
  const haystack = code ? `${raw} ${code}` : raw;
  for (const [pattern, message] of FRIENDLY) if (pattern.test(haystack)) return message;
  if (!raw.trim() || TECHNICAL.test(raw)) return GENERIC_ERROR;
  return raw;
}

/** True when the failure looks like a connectivity problem (worth a "check your connection" hint). */
export function isNetworkError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return /failed to fetch|networkerror|network request failed|load failed|cannot reach the server/i.test(raw);
}

/** Postgres unique-violation raised by the payments reference index (or any 23505). */
export function isDuplicateError(err: unknown): boolean {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
  const message = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : '';
  return code === '23505' || /duplicate key value|payments_reference_uq/i.test(message);
}

/** Explains a missing PIN RPC/schema-cache error and keeps ordinary network errors friendly. */
export function getPinServiceErrorMessage(err: unknown): string {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
  const message = getErrorMessage(err);
  if (/PGRST202/i.test(code) || /schema cache|could not find the function/i.test(message)) {
    return 'The payment PIN service is not installed or the Supabase API schema is still refreshing. Run the AniYaman PIN SQL in Supabase SQL Editor, wait briefly, then choose Try again.';
  }
  return message;
}
