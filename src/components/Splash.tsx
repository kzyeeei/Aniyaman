import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import Logo from './Logo';
import { cx } from './ui-utils';

const SPLASH_MS = 3000; // the splash is always shown for a full 3 seconds on launch
const MIN_VISIBLE_MS = SPLASH_MS;
const MAX_VISIBLE_MS = 8000; // if auth is still loading after the 3s, wait a little longer but never trap the user
const FADE_MS = 350;

// Each leaf drifts on its own loop (dur / dx / dy / sway) so they never move in sync.
// `enter` staggers the fade-in; `delay` offsets the start of the drift.
const LEAVES = [
  { left: '12%', top: '62%', size: 22, rotate: '-20deg', enter: '.7s', delay: '0s', dur: '5.2s', dx: '14px', dy: '-26px', sway: '16deg' },
  { left: '82%', top: '70%', size: 28, rotate: '25deg', enter: '.85s', delay: '.6s', dur: '6.8s', dx: '-16px', dy: '-30px', sway: '-18deg' },
  { left: '24%', top: '22%', size: 18, rotate: '10deg', enter: '1s', delay: '1.1s', dur: '6s', dx: '16px', dy: '-20px', sway: '14deg' },
  { left: '74%', top: '18%', size: 24, rotate: '-35deg', enter: '1.15s', delay: '.3s', dur: '7.6s', dx: '-14px', dy: '-24px', sway: '-16deg' },
  { left: '6%', top: '40%', size: 16, rotate: '30deg', enter: '1.3s', delay: '.9s', dur: '8.4s', dx: '12px', dy: '-18px', sway: '12deg' },
  { left: '90%', top: '44%', size: 18, rotate: '-15deg', enter: '1.45s', delay: '1.4s', dur: '7s', dx: '-12px', dy: '-22px', sway: '-14deg' },
];

function Leaf({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M4 20C4 10 10 4 21 3c0 11-6 17-15 17-.7 0-1.4 0-2 0Z" opacity=".9" />
    </svg>
  );
}

const STATUS_STEPS = [
  { at: 0, text: 'Preparing your workspace' },
  { at: 1000, text: 'Securing your session' },
  { at: 2000, text: 'Almost ready' },
  { at: SPLASH_MS, text: 'Ready' },
];

/** Full-screen brand splash. Rendered above the app, so the routes behind it keep loading without layout shift. */
function SplashScreen({ leaving, finishing }: { leaving: boolean; finishing: boolean }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timers = STATUS_STEPS.slice(1).map((step) => setTimeout(() => setElapsed(step.at), step.at));
    return () => timers.forEach(clearTimeout);
  }, []);
  const status = finishing ? 'Finishing up…' : [...STATUS_STEPS].reverse().find((step) => step.at <= elapsed)?.text ?? STATUS_STEPS[0].text;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading AniYaman"
      className={cx(
        'splash-scene fixed inset-0 z-[100] flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-canvas px-6 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-opacity ease-out',
        leaving ? 'pointer-events-none opacity-0' : 'opacity-100',
      )}
      style={{ transitionDuration: `${FADE_MS}ms` }}
    >
      <div aria-hidden="true" className="splash-glow absolute inset-0 bg-[radial-gradient(55%_45%_at_50%_44%,var(--color-sprout-soft),transparent_72%)]" />
      <div aria-hidden="true" className="splash-bar absolute inset-x-0 top-0 h-1.5 origin-left bg-forest" />
      {LEAVES.map((leaf, i) => (
        <span
          key={i}
          aria-hidden="true"
          className="splash-leaf-in pointer-events-none absolute text-sprout"
          style={{ left: leaf.left, top: leaf.top, animationDelay: leaf.enter }}
        >
          <span
            className="splash-leaf-drift block"
            style={{
              animationDuration: leaf.dur,
              animationDelay: leaf.delay,
              ['--r' as string]: leaf.rotate,
              ['--dx' as string]: leaf.dx,
              ['--dy' as string]: leaf.dy,
              ['--sway' as string]: leaf.sway,
            }}
          >
            <Leaf size={leaf.size} />
          </span>
        </span>
      ))}

      <div className="relative flex w-full max-w-sm flex-col items-center text-center">
        {/* Float wrapper only floats; each child below has its own entrance, so no transform ever conflicts. */}
        <div className="splash-float flex w-full flex-col items-center">
          <div className="splash-pop relative flex items-center justify-center">
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="splash-ring absolute h-56 w-56 rounded-full border border-sprout/50 sm:h-64 sm:w-64" />
              <span className="splash-ring absolute h-56 w-56 rounded-full border border-sprout/50 sm:h-64 sm:w-64" style={{ animationDelay: '1.5s' }} />
            </span>
            <Logo priority className="relative w-64 sm:w-80" />
          </div>
          <p className="splash-rise mt-3 text-sm font-medium text-ink-muted" style={{ animationDelay: '450ms' }}>Farm financing, grown with you</p>
        </div>

        <div className="splash-rise mt-8" style={{ animationDelay: '650ms' }}>
          <div
            className="h-1.5 w-56 overflow-hidden rounded-full bg-line sm:w-64"
            role="progressbar"
            aria-label="Loading"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={elapsed >= SPLASH_MS ? 100 : Math.round((elapsed / SPLASH_MS) * 100)}
            aria-valuetext={status}
          >
            <div
              className="splash-progress relative h-full w-full origin-left overflow-hidden rounded-full bg-crop"
              style={{ ['--splash-ms' as string]: `${SPLASH_MS}ms`, ['--splash-step' as string]: Math.min(elapsed / SPLASH_MS, 1) }}
            >
              <span aria-hidden="true" className="splash-sweep absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/60 to-transparent" />
            </div>
          </div>
        </div>
        <div className="splash-rise" style={{ animationDelay: '800ms' }}>
          <p className="splash-pulse mt-3 h-5 text-xs font-medium tracking-wide text-forest">
            <span key={status} className="splash-status inline-block">{status}</span>
          </p>
        </div>
      </div>
    </div>
  );
}

/** Keeps the splash up until auth + profile are loaded (and a short minimum), with a hard timeout. */
export default function SplashGate() {
  const { loading } = useAuth();
  const [minDone, setMinDone] = useState(false);
  const [forced, setForced] = useState(false);
  const [gone, setGone] = useState(false);
  const ready = (!loading && minDone) || forced;

  useEffect(() => {
    const a = setTimeout(() => setMinDone(true), MIN_VISIBLE_MS);
    const b = setTimeout(() => setForced(true), MAX_VISIBLE_MS);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const id = setTimeout(() => setGone(true), FADE_MS + 50);
    return () => clearTimeout(id);
  }, [ready]);

  return gone ? null : <SplashScreen leaving={ready} finishing={minDone && loading && !ready} />;
}
