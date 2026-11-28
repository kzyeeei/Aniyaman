import Icon from './Icon';
import { cx } from './ui-utils';

const STEPS = ['Email', 'Code', 'New password'] as const;

/** "Step 2 of 3" progress for the forgot-password flow. `current` is 1-based. */
export function RecoveryStepper({ current }: { current: 1 | 2 | 3 }) {
  return (
    <nav aria-label="Password reset progress" className="mb-6">
      <ol className="flex items-center gap-2">
        {STEPS.map((label, index) => {
          const step = index + 1;
          const done = step < current;
          const active = step === current;
          return (
            <li key={label} className="flex min-w-0 flex-1 flex-col items-center gap-1.5" aria-current={active ? 'step' : undefined}>
              <span
                className={cx(
                  'flex h-8 w-8 items-center justify-center rounded-full border text-sm font-semibold',
                  done && 'border-forest bg-forest text-white',
                  active && 'border-forest bg-surface text-forest ring-4 ring-crop/20',
                  !done && !active && 'border-line-strong bg-surface text-ink-muted',
                )}
              >
                {done ? <Icon name="check" className="h-4 w-4" /> : step}
              </span>
              <span className={cx('w-full truncate text-center text-xs', active ? 'font-semibold text-forest' : 'text-ink-muted')}>{label}</span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Live checklist for AniYaman's password rules (8+ characters, a letter, a number). */
export function PasswordChecklist({ password, confirm }: { password: string; confirm: string }) {
  const rules = [
    { ok: password.length >= 8, label: 'At least 8 characters' },
    { ok: /[A-Za-z]/.test(password), label: 'At least one letter' },
    { ok: /\d/.test(password), label: 'At least one number' },
    { ok: password.length > 0 && password === confirm, label: 'Both passwords match' },
  ];
  return (
    <ul className="space-y-1" aria-label="Password requirements">
      {rules.map((rule) => (
        <li key={rule.label} className={cx('flex min-h-6 items-center gap-2 text-xs', rule.ok ? 'font-semibold text-forest' : 'text-ink-muted')}>
          <span
            aria-hidden="true"
            className={cx('flex h-4 w-4 shrink-0 items-center justify-center rounded-full border', rule.ok ? 'border-forest bg-forest text-white' : 'border-line-strong')}
          >
            {rule.ok && <Icon name="check" className="h-3 w-3" />}
          </span>
          <span>
            {rule.label}
            <span className="sr-only">{rule.ok ? ' (met)' : ' (not met yet)'}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
