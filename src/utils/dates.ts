/** All business dates are Asia/Manila calendar dates ("YYYY-MM-DD"), matching the database's ph_today(). */
const TZ = 'Asia/Manila';
const DAY_MS = 86_400_000;

const ymdFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const dateFormatter = new Intl.DateTimeFormat('en-PH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dateTimeFormatter = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: TZ });

export function phToday(): string {
  return ymdFormatter.format(new Date());
}

function ymdToUtc(ymd: string): number {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function isValidYmd(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = ymdToUtc(value);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}

/** Whole days from `from` to `to` (positive when `to` is later). */
function daysBetween(from: string, to: string): number {
  return Math.round((ymdToUtc(to) - ymdToUtc(from)) / DAY_MS);
}

export function daysUntil(date: string): number {
  return daysBetween(phToday(), date);
}

export function isPastDue(date: string): boolean {
  return daysUntil(date) < 0;
}

export function formatDate(date: string | null | undefined, fallback = '—'): string {
  if (!date) return fallback;
  return dateFormatter.format(new Date(ymdToUtc(date)));
}

export function formatDateTime(timestamp: string | null | undefined, fallback = '—'): string {
  if (!timestamp) return fallback;
  const d = new Date(timestamp);
  return Number.isNaN(d.getTime()) ? fallback : dateTimeFormatter.format(d);
}

/** "Due today", "Due in 5 days", "3 days overdue". */
export function describeDue(date: string | null | undefined): string {
  if (!date) return 'No upcoming due date';
  const days = daysUntil(date);
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days > 1) return `Due in ${days} days`;
  return `${Math.abs(days)} day${days === -1 ? '' : 's'} overdue`;
}

export function calculateAge(birthDate: string, today: string = phToday()): number {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age;
}
