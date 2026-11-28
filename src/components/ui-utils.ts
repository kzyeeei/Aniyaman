export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'danger' | 'ghost';

const BUTTON_BASE =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100';
const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-forest text-white shadow-button hover:-translate-y-px hover:bg-forest-dark active:translate-y-0',
  accent: 'bg-sprout text-forest-dark shadow-button hover:-translate-y-px hover:brightness-105 active:translate-y-0',
  secondary: 'border border-line-strong bg-surface text-forest hover:-translate-y-px hover:border-forest/50 hover:bg-forest-soft active:translate-y-0',
  danger: 'border border-red-300 bg-surface text-red-700 shadow-sm hover:-translate-y-px hover:border-red-400 hover:bg-red-50 active:translate-y-0',
  ghost: 'text-forest hover:bg-forest-soft',
};

export const buttonClass = (variant: ButtonVariant = 'primary', extra?: string) =>
  cx(BUTTON_BASE, BUTTON_VARIANTS[variant], extra);
