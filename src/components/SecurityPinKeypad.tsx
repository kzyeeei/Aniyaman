import { useCallback, useEffect, useRef } from 'react';
import Icon from './Icon';
import { cx } from './ui-utils';

interface SecurityPinKeypadProps {
  title: string;
  description: string;
  pin: string;
  disabled?: boolean;
  errorRevision: number;
  onPinChange: (pin: string) => void;
  onComplete: (pin: string) => void;
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

export default function SecurityPinKeypad({
  title,
  description,
  pin,
  disabled = false,
  errorRevision,
  onPinChange,
  onComplete,
}: SecurityPinKeypadProps) {
  const completionTriggered = useRef(false);

  useEffect(() => {
    if (pin.length < 6 && !disabled) completionTriggered.current = false;
  }, [pin.length, disabled]);

  const complete = useCallback((candidate: string) => {
    if (disabled || completionTriggered.current || candidate.length !== 6) return;
    completionTriggered.current = true;
    onComplete(candidate);
  }, [disabled, onComplete]);

  const appendDigit = useCallback((digit: string) => {
    if (disabled || completionTriggered.current || pin.length >= 6) return;
    const next = `${pin}${digit}`;
    onPinChange(next);
    if (next.length === 6) complete(next);
  }, [complete, disabled, onPinChange, pin]);

  const removeLastDigit = useCallback(() => {
    if (disabled || completionTriggered.current || pin.length === 0) return;
    onPinChange(pin.slice(0, -1));
  }, [disabled, onPinChange, pin]);

  const clearPin = useCallback(() => {
    if (disabled) return;
    completionTriggered.current = false;
    onPinChange('');
  }, [disabled, onPinChange]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (disabled) return;
      const numpadDigit = /^Numpad([0-9])$/.exec(event.code)?.[1];
      const digit = /^\d$/.test(event.key) ? event.key : numpadDigit;

      if (digit) {
        event.preventDefault();
        appendDigit(digit);
      } else if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault();
        removeLastDigit();
      } else if (event.key === 'Enter' && pin.length === 6) {
        event.preventDefault();
        complete(pin);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [appendDigit, complete, disabled, pin, removeLastDigit]);

  return (
    <div className="mx-auto w-full max-w-[18rem] text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-forest/15 bg-forest-soft text-forest">
        <Icon name="shield" className="h-7 w-7" />
      </div>
      <h2 className="mt-4 text-xl font-semibold text-forest">{title}</h2>
      <p className="mt-1 text-sm text-ink-muted">{description}</p>

      <div
        key={errorRevision}
        className={cx('mt-3 flex justify-center gap-3 rounded-xl py-3', errorRevision > 0 && 'pin-shake')}
        role="group"
        aria-label={`PIN entry: ${pin.length} of 6 digits entered`}
        aria-live="polite"
      >
        {Array.from({ length: 6 }, (_, index) => {
          const filled = pin.length > index;
          const next = pin.length === index && pin.length < 6;
          return (
            <span
              key={index}
              aria-hidden="true"
              className={cx(
                'h-3.5 w-3.5 rounded-full border transition-all duration-200',
                filled ? 'scale-110 border-forest bg-forest shadow-[0_0_0_4px_rgb(27_77_43/0.12)]' : 'border-line-strong bg-surface',
                next && !disabled && 'ring-2 ring-crop/25 ring-offset-2 ring-offset-surface',
              )}
            />
          );
        })}
      </div>

      <div className="mt-2 grid grid-cols-3 gap-3">
        {DIGITS.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={disabled || pin.length >= 6}
            onClick={() => appendDigit(digit)}
            aria-label={digit}
            className="min-h-14 min-w-14 rounded-2xl border border-line bg-surface text-2xl font-semibold tabular-nums text-forest transition duration-150 hover:border-forest/40 hover:bg-forest-soft active:scale-95 active:border-forest active:bg-crop-soft disabled:cursor-not-allowed disabled:opacity-50"
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled || pin.length === 0}
          onClick={clearPin}
          aria-label="Clear PIN"
          className="min-h-14 min-w-14 rounded-2xl border border-transparent bg-paper text-sm font-semibold text-ink-muted transition duration-150 hover:bg-forest-soft hover:text-forest active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Clear
        </button>
        <button
          type="button"
          disabled={disabled || pin.length >= 6}
          onClick={() => appendDigit('0')}
          aria-label="0"
          className="min-h-14 min-w-14 rounded-2xl border border-line bg-surface text-2xl font-semibold tabular-nums text-forest transition duration-150 hover:border-forest/40 hover:bg-forest-soft active:scale-95 active:border-forest active:bg-crop-soft disabled:cursor-not-allowed disabled:opacity-50"
        >
          0
        </button>
        <button
          type="button"
          disabled={disabled || pin.length === 0}
          onClick={removeLastDigit}
          aria-label="Backspace, delete last digit"
          className="min-h-14 min-w-14 rounded-2xl border border-transparent bg-paper text-sm font-semibold text-ink-muted transition duration-150 hover:bg-forest-soft hover:text-forest active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Backspace
        </button>
      </div>
      <p className="mt-3 text-xs text-ink-muted" role="status" aria-live="polite">
        {disabled ? 'Verifying your PIN securely…' : 'Use the keypad or keyboard. Your PIN verifies when all six digits are entered.'}
      </p>
    </div>
  );
}
