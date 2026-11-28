import Decimal from 'decimal.js';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export type MoneyInput = Decimal.Value | null | undefined;


/** Safe conversion: null, undefined, '' and NaN all become 0. */
export function toDecimal(value: MoneyInput): Decimal {
  if (value === null || value === undefined || value === '') return new Decimal(0);
  try {
    const d = new Decimal(value);
    return d.isFinite() ? d : new Decimal(0);
  } catch {
    return new Decimal(0);
  }
}

export function sumMoney(values: MoneyInput[]): Decimal {
  return values.reduce<Decimal>((total, v) => total.plus(toDecimal(v)), new Decimal(0));
}

/** "₱12,345.60". Display only; never feed the result back into math. */
export function formatPHP(value: MoneyInput): string {
  const rounded = toDecimal(value).toDecimalPlaces(2);
  const [whole, cents] = rounded.abs().toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${rounded.isNegative() ? '-' : ''}₱${grouped}.${cents}`;
}

/** Strips everything except digits and one decimal point, max 2 decimals. For live typing in amount fields. */
export function sanitizeMoneyTyping(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, '');
  const [whole, ...rest] = cleaned.split('.');
  if (rest.length === 0) return whole;
  return `${whole}.${rest.join('').slice(0, 2)}`;
}

/** Parses "₱1,234.50" or "1234.5". Returns null when it is not a valid non-negative amount with up to 2 decimals. */
export function parseMoneyInput(raw: string): Decimal | null {
  const cleaned = raw.replace(/[₱,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return new Decimal(cleaned);
}

/** Rounds to whole centavos (half-up). Every displayed or submitted peso amount passes through here. */
export function roundMoney(value: MoneyInput): Decimal {
  return toDecimal(value).toDecimalPlaces(2);
}

/** Value to send to Postgres numeric(14,2) columns. */
export function toDbAmount(value: Decimal): number {
  return roundMoney(value).toNumber();
}

/** part / whole as a percentage clamped to 0..100 (1 decimal). */
export function percentOf(part: MoneyInput, whole: MoneyInput): number {
  const w = toDecimal(whole);
  if (w.lte(0)) return 0;
  const pct = toDecimal(part).div(w).times(100);
  return Decimal.min(Decimal.max(pct, 0), 100).toDecimalPlaces(1).toNumber();
}
