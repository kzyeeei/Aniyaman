import { useState, type ReactNode } from 'react';
import Icon, { type IconName } from './Icon';
import { cx } from './ui-utils';
import { PAYMENT_CHANNEL_LABELS, PAYMENT_PROVIDERS, type PaymentChannel } from '../types/domain';
import { getPaymentBrand } from '../utils/paymentBrands';

/**
 * Channel emblems and provider-name wordmarks for the free-text payments.provider field.
 * Unknown providers fall back to the channel icon and their name remains visible in the label.
 */
const CHANNEL_ICON: Record<PaymentChannel, IconName> = {
  online_banking: 'bank',
  e_wallet: 'smartphone',
  payment_center: 'store',
};

const CHANNEL_HINT: Record<PaymentChannel, string> = {
  online_banking: 'Bank transfer or online banking',
  e_wallet: 'GCash, Maya, QRPh and other wallets',
  payment_center: 'Over the counter at a payment center',
};

const CHANNEL_COLOR: Record<PaymentChannel, string> = {
  online_banking: '#1B4D2B',
  e_wallet: '#0A6CFF',
  payment_center: '#B45309',
};

const SIZE = {
  sm: 'min-h-7 rounded-md px-1.5 text-[10px]',
  md: 'min-h-9 rounded-lg px-2 text-xs',
  lg: 'min-h-11 rounded-xl px-2.5 text-sm',
} as const;
const ICON_SIZE = { sm: 'h-3.5 w-3.5', md: 'h-5 w-5', lg: 'h-6 w-6' } as const;
// Logo boxes: fixed height so every brand lines up; wordmarks get a white chip, tiles are square.
const LOGO_CHIP = {
  sm: 'h-7 max-w-[3.75rem] rounded-md p-1',
  md: 'h-9 max-w-[4.5rem] rounded-lg p-1.5',
  lg: 'h-11 max-w-[6.5rem] rounded-xl p-2',
} as const;
const LOGO_TILE = { sm: 'h-7 w-7 rounded-md', md: 'h-9 w-9 rounded-lg', lg: 'h-11 w-11 rounded-xl' } as const;

function LogoBadge({ channel, provider, size = 'md' }: { channel: PaymentChannel; provider?: string | null; size?: keyof typeof SIZE }) {
  const brand = getPaymentBrand(provider);
  const [logoFailed, setLogoFailed] = useState(false);
  if (brand && !logoFailed) {
    return brand.shape === 'tile' ? (
      <img
        src={brand.logo}
        alt={`${brand.name} logo`}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setLogoFailed(true)}
        className={cx('shrink-0 select-none border border-black/10 object-cover shadow-sm', LOGO_TILE[size])}
      />
    ) : (
      <span className={cx('inline-flex shrink-0 items-center justify-center border border-line-strong bg-white shadow-sm', LOGO_CHIP[size])}>
        <img
          src={brand.logo}
          alt={`${brand.name} logo`}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setLogoFailed(true)}
          className="h-full w-auto max-w-full select-none object-contain"
        />
      </span>
    );
  }
  if (brand) {
    return (
      <span
        role="img"
        aria-label={`${brand.name} payment wordmark`}
        className={cx('inline-flex shrink-0 items-center justify-center border bg-white font-bold leading-none tracking-tight', SIZE[size])}
        style={{ color: brand.color, borderColor: `${brand.color}55` }}
      >
        <span className="whitespace-nowrap">{brand.name}</span>
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={cx('inline-flex shrink-0 items-center justify-center text-white', SIZE[size])} style={{ backgroundColor: CHANNEL_COLOR[channel] }}>
      <Icon name={CHANNEL_ICON[channel]} className={ICON_SIZE[size]} />
    </span>
  );
}

const NAME_SIZE = { sm: 'text-xs', md: 'text-sm', lg: 'text-base' } as const;

/** Logo for a payment method. With `withName`, the bank / e-wallet name is shown right beside it. */
export function MethodBadge({ channel, provider, size = 'md', withName = false }: { channel: PaymentChannel; provider?: string | null; size?: keyof typeof SIZE; withName?: boolean }) {
  const badge = <LogoBadge channel={channel} provider={provider} size={size} />;
  const brand = getPaymentBrand(provider);
  if (!withName || !brand) return badge;
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {badge}
      <span className={cx('min-w-0 break-words font-semibold leading-tight text-ink', NAME_SIZE[size])}>{brand.name}</span>
    </span>
  );
}

/** Badge + "E-wallet · GCash" text, for history rows, details and receipts. */
export function MethodLabel({ channel, provider, className }: { channel: PaymentChannel; provider?: string | null; className?: string }) {
  const knownBrand = getPaymentBrand(provider);
  return (
    <span className={cx('inline-flex min-w-0 items-center gap-2 align-middle', className)}>
      <MethodBadge channel={channel} provider={provider} size="sm" />
      <span className="min-w-0 break-words">{PAYMENT_CHANNEL_LABELS[channel]}{provider ? ` · ${knownBrand?.name ?? provider}` : ''}</span>
    </span>
  );
}

function optionClass(checked: boolean) {
  void checked; // selected styling comes from :has(input:checked) in .select-tile
  return 'select-tile flex min-h-14 cursor-pointer items-center gap-3 rounded-xl p-3 pr-9 text-left';
}

function Group({ id, legend, error, required, children }: { id: string; legend: string; error?: string; required?: boolean; children: ReactNode }) {
  return (
    <fieldset id={id} tabIndex={-1} className="min-w-0 outline-none sm:col-span-2">
      <legend className="mb-1 text-sm font-medium text-ink">
        {legend}
        {required && <span className="text-red-600"> *</span>}
      </legend>
      {children}
      {error && <p className="mt-1 text-xs text-red-700" role="alert">{error}</p>}
    </fieldset>
  );
}

export function ChannelPicker({ value, onChange, error }: { value: PaymentChannel | ''; onChange: (channel: PaymentChannel) => void; error?: string }) {
  return (
    <Group id="channel" legend="How did you pay?" error={error} required>
      <div className="grid gap-2 sm:grid-cols-3">
        {(Object.keys(PAYMENT_CHANNEL_LABELS) as PaymentChannel[]).map((c) => (
          <label key={c} className={optionClass(value === c)}>
            <input type="radio" name="payment-channel" value={c} checked={value === c} onChange={() => onChange(c)} className="sr-only" />
            <MethodBadge channel={c} size="lg" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">{PAYMENT_CHANNEL_LABELS[c]}</span>
              <span className="block text-xs text-ink-muted">{CHANNEL_HINT[c]}</span>
            </span>
          </label>
        ))}
      </div>
    </Group>
  );
}

export function ProviderPicker({ channel, value, otherValue, onChange, error }: { channel: PaymentChannel | ''; value: string; otherValue: string; onChange: (provider: string) => void; error?: string }) {
  if (!channel) return null;
  const options = [...PAYMENT_PROVIDERS[channel], otherValue];
  return (
    <Group id="provider" legend={channel === 'online_banking' ? 'Which bank?' : channel === 'e_wallet' ? 'Which wallet or QR service?' : 'Which payment center?'} error={error} required>
      <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2 sm:grid-cols-3">
        {options.map((name, i) => {
          const isOther = i === options.length - 1;
          const checked = value === name;
          return (
            <label key={name} className={optionClass(checked)}>
              <input type="radio" name="payment-provider" value={name} checked={checked} onChange={() => onChange(name)} className="sr-only" />
              <MethodBadge channel={channel} provider={isOther ? null : name} size="md" withName />
              {isOther && <span className="min-w-0 break-words text-sm font-medium text-ink">Other</span>}
            </label>
          );
        })}
      </div>
    </Group>
  );
}
