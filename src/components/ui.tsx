import { useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { useEscape } from '../hooks/useEscape';
import Icon from './Icon';
import type { Tone } from '../types/domain';
import { buttonClass, cx, type ButtonVariant } from './ui-utils';

const DISPLAY_FONT = "'Fraunces', Georgia, serif";

/* ---------- Buttons ---------- */

export function Button({
  variant = 'primary',
  loading = false,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; loading?: boolean }) {
  return (
    <button type={type} disabled={disabled || loading} className={buttonClass(variant, className)} {...rest}>
      {loading && <Spinner className="h-4 w-4" />}
      {children}
    </button>
  );
}

/* ---------- Form controls ---------- */
const inputClass = (invalid?: boolean) =>
  cx(
    'block min-h-11 w-full rounded-xl border bg-surface px-3.5 py-2 text-base text-ink transition duration-200 placeholder:text-ink-muted/70 hover:border-line-strong focus:outline-none focus:ring-4 disabled:cursor-not-allowed disabled:bg-forest-soft disabled:text-ink-muted sm:text-sm',
    invalid ? 'border-red-400 focus:border-red-500 focus:ring-red-500/15' : 'border-line focus:border-crop focus:ring-crop/15',
  );

export function TextInput({ invalid, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input className={cx(inputClass(invalid), className)} aria-invalid={invalid || undefined} {...rest} />;
}
export function Select({ invalid, className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return (
    <select className={cx(inputClass(invalid), className)} aria-invalid={invalid || undefined} {...rest}>
      {children}
    </select>
  );
}
export function Textarea({ invalid, className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return <textarea className={cx(inputClass(invalid), className)} aria-invalid={invalid || undefined} {...rest} />;
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  required,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-semibold text-ink">
        {label}
        {required && <span className="text-red-600"> *</span>}
      </label>
      {children}
      {hint && !error && <p className="mt-1 text-xs text-ink-muted">{hint}</p>}
      {error && (
        <p className="mt-1 text-xs text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/* ---------- Display ---------- */
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx('min-w-0 rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6', className)}>{children}</section>;
}

export function Display({ as: Tag = 'h1', className, children }: { as?: 'h1' | 'h2' | 'h3'; className?: string; children: ReactNode }) {
  return (
    <Tag className={cx('font-semibold tracking-tight text-forest', className)} style={{ fontFamily: DISPLAY_FONT }}>
      {children}
    </Tag>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-line pb-5">
      <div className="min-w-0">
        <Display className="text-2xl sm:text-[1.75rem]">{title}</Display>
        {subtitle && <p className="mt-2 max-w-2xl text-sm text-ink-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

const BADGE_TONES: Record<Tone, string> = {
  green: 'bg-crop-soft text-forest ring-forest/15',
  amber: 'bg-gold-soft text-gold-ink ring-gold/40',
  red: 'bg-red-100 text-red-900 ring-red-600/20',
  blue: 'bg-sky-100 text-sky-900 ring-sky-600/20',
  gray: 'bg-forest-soft text-ink ring-line',
};
const BADGE_DOTS: Record<Tone, string> = {
  green: 'bg-crop',
  amber: 'bg-amber-500',
  red: 'bg-red-600',
  blue: 'bg-sky-500',
  gray: 'bg-ink-muted/60',
};
export function Badge({ tone = 'gray', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', BADGE_TONES[tone])}>
      <span aria-hidden="true" className={cx('h-1.5 w-1.5 shrink-0 rounded-full', BADGE_DOTS[tone])} />
      {children}
    </span>
  );
}

const ALERT_TONES: Record<'info' | 'success' | 'warning' | 'error', string> = {
  info: 'border-sky-200 border-l-sky-500 bg-sky-50 text-sky-900',
  success: 'border-forest/15 border-l-crop bg-forest-soft text-forest',
  warning: 'border-gold/30 border-l-gold bg-gold-soft text-gold-ink',
  error: 'border-red-200 border-l-red-500 bg-red-50 text-red-900',
};
export function Alert({ tone = 'info', title, children, className }: { tone?: keyof typeof ALERT_TONES; title?: string; children?: ReactNode; className?: string }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('rounded-xl border border-l-4 px-4 py-3 text-sm', ALERT_TONES[tone], className)}>
      {title && <p className="font-semibold">{title}</p>}
      {children && <div className={title ? 'mt-0.5' : undefined}>{children}</div>}
    </div>
  );
}

export function Spinner({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg className={cx('animate-spin', className)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" className="opacity-25" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx('animate-pulse rounded-xl bg-line/70 motion-reduce:animate-none', className)} />;
}

/** Skeleton placeholder used while a page loads (keeps the layout steady, no spinner jump). */
export function PageLoader({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-5">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-8 w-56" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}
      </div>
      <Skeleton className="h-48" />
    </div>
  );
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'A';
  return (
    <span aria-hidden="true" className={cx('inline-flex shrink-0 items-center justify-center rounded-full bg-forest text-sm font-semibold text-white ring-2 ring-surface', className ?? 'h-10 w-10')}>
      {initials}
    </span>
  );
}

/** Centered dialog. Esc and a backdrop click close it; page scroll is locked while open. */
export function Modal({ open, onClose, title, children, className, centered = false }: { open: boolean; onClose: () => void; title: string; children: ReactNode; className?: string; centered?: boolean }) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEscape(open, onClose);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className={cx('modal-overlay fixed inset-0 z-[60] flex justify-center overflow-x-hidden overflow-y-auto bg-ink/55 backdrop-blur-[3px]', centered ? 'items-center p-4' : 'items-end p-0 sm:items-center sm:p-4')} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={cx('modal-panel relative max-h-[92dvh] w-full max-w-2xl overflow-x-hidden overflow-y-auto rounded-t-3xl border border-line bg-surface p-5 shadow-2xl outline-none sm:rounded-3xl sm:p-6', className)}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line-strong bg-surface/70 px-6 py-12 text-center">
      <p className="text-base font-semibold text-forest" style={{ fontFamily: DISPLAY_FONT }}>{title}</p>
      {children && <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">{children}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/**
 * Full-section error with a retry action. Use instead of a bare red alert when a page or panel
 * could not load, so people always have a next step (retry / go back) rather than a dead end.
 */
export function ErrorState({
  title = 'We could not load this',
  message,
  onRetry,
  retrying = false,
  action,
  compact = false,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  retrying?: boolean;
  action?: ReactNode;
  compact?: boolean;
}) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return (
    <div
      role="alert"
      className={cx('rounded-2xl border border-red-200 border-l-4 border-l-red-500 bg-red-50 text-center text-red-900 shadow-sm', compact ? 'px-4 py-5' : 'px-6 py-10')}
    >
      <p className="text-base font-semibold" style={{ fontFamily: DISPLAY_FONT }}>{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm">{message}</p>
      {offline && <p className="mx-auto mt-1 max-w-md text-xs">You appear to be offline. We will work again once your connection is back.</p>}
      {(onRetry || action) && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {onRetry && <Button variant="secondary" loading={retrying} onClick={onRetry}>Try again</Button>}
          {action}
        </div>
      )}
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone,
  onClick,
  ariaLabel,
  ariaPressed,
  wrap = false,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'danger';
  onClick?: () => void;
  ariaLabel?: string;
  ariaPressed?: boolean;
  wrap?: boolean;
}) {
  const content = (
    <>
      <span aria-hidden="true" className={cx('absolute inset-y-3 left-0 w-[3px] rounded-r-full', tone === 'danger' ? 'bg-red-500' : 'bg-crop')} />
      <p className={cx('text-[0.8125rem] font-medium text-ink-muted', wrap ? 'whitespace-normal break-words' : 'truncate')} title={label}>{label}</p>
      <p
        title={typeof value === 'string' || typeof value === 'number' ? String(value) : undefined}
        className={cx('peso mt-1.5 text-xl font-semibold tabular-nums sm:text-2xl', wrap ? 'whitespace-normal break-words' : 'truncate', tone === 'danger' ? 'text-red-700' : 'text-forest')}
        style={{ fontFamily: DISPLAY_FONT }}
      >
        {value}
      </p>
      {hint && <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs tabular-nums text-ink-muted">{hint}</p>}
    </>
  );
  const className = cx(
    'surface-lift relative min-w-0 overflow-hidden rounded-2xl border border-line bg-surface p-4 pl-5 sm:p-5 sm:pl-6',
    onClick && 'h-full w-full text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop',
    ariaPressed && 'border-forest bg-forest-soft shadow-[var(--shadow-select)]',
  );
  return onClick ? (
    <button type="button" aria-label={ariaLabel} aria-pressed={ariaPressed} onClick={onClick} className={className}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}

/** Keeps a "·"-separated hint from breaking in the middle of a value (₱ amounts, dates). */
export function HintPart({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap">{children}</span>;
}

/** Compact search/filter strip shared by list pages. Children are <Field>s. */
export function FilterBar({ children, columns = 3, className }: { children: ReactNode; columns?: 2 | 3; className?: string }) {
  return (
    <div className={cx('grid gap-3 rounded-2xl border border-line bg-surface p-4', columns === 3 ? 'md:grid-cols-[minmax(0,1fr)_13rem_13rem]' : 'sm:grid-cols-[minmax(0,1fr)_13rem]', className)}>
      {children}
    </div>
  );
}

export function CopyButton({ value, label = 'Copy', className }: { value: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={`${copied ? 'Copied' : 'Copy'} ${label}`}
      title={`${copied ? 'Copied' : 'Copy'} ${label}`}
      className={cx('inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-forest transition-colors hover:bg-forest-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop', className)}
    >
      <Icon name={copied ? 'check' : 'copy'} className="h-4 w-4" />
      {copied ? 'Copied' : label}
    </button>
  );
}

export function FilterChips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cx(
            'min-h-11 rounded-full border px-3.5 py-2 text-xs font-semibold transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop active:scale-95',
            value === option.value ? 'border-forest bg-forest text-white' : 'border-line bg-surface text-forest hover:border-forest/40 hover:bg-forest-soft',
          )}
        >
          {option.label}
        </button>
      ))}
      {value !== options[0]?.value && (
        <button type="button" onClick={() => onChange(options[0].value)} className="min-h-11 rounded-lg px-2 text-xs font-semibold text-ink-muted underline-offset-2 hover:text-forest hover:underline">
          Clear
        </button>
      )}
    </div>
  );
}

export function ProgressBar({ percent, label }: { percent: number; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-2.5 w-full overflow-hidden rounded-full bg-forest-soft">
      <div className="h-full rounded-full bg-crop transition-[width] duration-700 ease-out" style={{ width: `${percent}%` }} />
    </div>
  );
}

export function DefinitionGrid({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((i) => (
        <div key={i.label}>
          <dt className="text-[0.8125rem] font-medium text-ink-muted">{i.label}</dt>
          <dd className="peso mt-1 text-sm font-semibold tabular-nums text-ink">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}
