import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Logo from './Logo';
import { Display } from './ui';
import OfflineBanner from './OfflineBanner';

const authBackgroundUrl = Object.values(
  import.meta.glob<string>('../assets/sunrise-rice-fields.webp', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
)[0];
const COPYRIGHT_YEAR = new Date().getFullYear();

/** Centered auth screen: cream background, large high-contrast logo, and one crisp-bordered card. */
export default function AuthLayout({ title, subtitle, children, showHeader = true }: { title: string; subtitle?: string; children: ReactNode; showHeader?: boolean }) {
  const [backgroundFailed, setBackgroundFailed] = useState(false);
  const [backgroundLoaded, setBackgroundLoaded] = useState(false);

  return (
    <div className="relative isolate flex min-h-dvh flex-col overflow-x-hidden bg-canvas">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[linear-gradient(135deg,#EBF1E7_0%,#F7F8F5_55%,#DEEADA_100%)]">
        {authBackgroundUrl && !backgroundFailed && (
          <img
            src={authBackgroundUrl}
            alt=""
            className={`absolute inset-0 h-full w-full object-cover object-[72%_center] transition-opacity sm:object-center duration-500 ${backgroundLoaded ? 'opacity-100' : 'opacity-0'}`}
            onLoad={() => setBackgroundLoaded(true)}
            onError={() => setBackgroundFailed(true)}
          />
        )}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(18,56,32,0.10)_0%,transparent_32%,transparent_70%,rgba(18,56,32,0.22)_100%)]" />
      </div>
      <div className="relative z-20"><OfflineBanner /></div>

      <main className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-4 py-8 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
        <Link to="/" aria-label="AniYaman home" className="relative mb-4 block rounded-lg">
          {/* soft light halo so the green wordmark stays readable over the bright sky */}
          <span aria-hidden="true" className="pointer-events-none absolute -inset-x-6 -inset-y-4 bg-[radial-gradient(closest-side,rgba(255,255,255,0.78),rgba(255,255,255,0)_100%)]" />
          <Logo priority className="relative mx-auto w-64 drop-shadow-[0_1px_2px_rgba(255,255,255,0.8)] sm:w-72" />
        </Link>

        <div className="auth-card relative w-full overflow-hidden rounded-3xl border border-line bg-surface p-6 shadow-[0_24px_48px_-24px_rgb(18_56_32/0.45)] sm:p-8">
          {showHeader && (
            <>
              <Display className="text-2xl sm:text-3xl">{title}</Display>
              {subtitle ? <p className="mt-3 mb-6 text-sm text-ink-muted">{subtitle}</p> : <div className="mb-6" />}
            </>
          )}
          {children}
        </div>

        <p className="mt-6 rounded-full border border-line bg-surface/90 px-3 py-1 text-center text-xs text-ink-muted">© {COPYRIGHT_YEAR} AniYaman Lending</p>
      </main>
    </div>
  );
}
