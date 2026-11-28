import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import Logo from './Logo';
import { cx } from './ui-utils';

const SPLASH_MS = 3000; // the splash is always shown for a full 3 seconds on launch
const MIN_VISIBLE_MS = SPLASH_MS;
const MAX_VISIBLE_MS = 8000; // if auth is still loading after the 3s, wait a little longer but never trap the user
const FADE_MS = 350;

const LEAVES = [
  { left: '12%', top: '62%', size: 20, delay: '0s', rotate: '-20deg' },
  { left: '82%', top: '70%', size: 26, delay: '.7s', rotate: '25deg' },
  { left: '24%', top: '22%', size: 16, delay: '1.3s', rotate: '10deg' },
  { left: '74%', top: '18%', size: 22, delay: '.3s', rotate: '-35deg' },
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
        'fixed inset-0 z-[100] flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-canvas px-6 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-opacity ease-out',
        leaving ? 'pointer-events-none opacity-0' : 'opacity-100',
      )}
      style={{ transitionDuration: `${FADE_MS}ms` }}
    >
      <div aria-hidden="true" className="splash-glow absolute inset-0 bg-[radial-gradient(55%_45%_at_50%_44%,var(--color-sprout-soft),transparent_72%)]" />
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5 bg-forest" />
      {LEAVES.map((leaf, i) => (
        <span key={i} aria-hidden="true" className="splash-leaf absolute text-sprout" style={{ left: leaf.left, top: leaf.top, animationDelay: leaf.delay, ['--r' as string]: leaf.rotate }}>
          <Leaf size={leaf.size} />
        </span>
      ))}

      <div className="splash-rise relative flex w-full max-w-sm flex-col items-center text-center">
        <Logo priority className="w-64 sm:w-80" />
        <p className="mt-3 text-sm font-medium text-ink-muted">Farm financing, grown with you</p>

        <div
          className="mt-8 h-1.5 w-56 overflow-hidden rounded-full bg-line sm:w-64"
          role="progressbar"
          aria-label="Loading"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={elapsed >= SPLASH_MS ? 100 : Math.round((elapsed / SPLASH_MS) * 100)}
          aria-valuetext={status}
        >
          <div className="splash-progress h-full w-full origin-left rounded-full bg-crop" style={{ ['--splash-ms' as string]: `${SPLASH_MS}ms` }} />
        </div>
        <p className="mt-3 h-5 text-xs font-medium tracking-wide text-forest">{status}</p>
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
