import { cx } from './ui-utils';

/** Trimmed brand mark (public/logo-mark.png, 458×307). Always place it on a light surface: the wordmark is forest green. */
export default function Logo({ className, priority = false }: { className?: string; priority?: boolean }) {
  // Pass a width (w-56) or a height (h-12); the other side follows the aspect ratio.
  const sizedByHeight = /(^|\s)h-/.test(className ?? '');
  return (
    <img
      src="/logo-mark.png"
      alt="AniYaman"
      width={458}
      height={307}
      decoding="async"
      loading={priority ? 'eager' : 'lazy'}
      className={cx(sizedByHeight ? 'w-auto' : 'h-auto', 'max-w-full select-none object-contain', className)}
    />
  );
}
