import { useCallback, useEffect, useState } from 'react';

/**
 * Countdown based on a wall-clock deadline (not a chain of timeouts), so it stays accurate
 * when the tab is throttled in the background or the phone screen is locked.
 */
export function useCooldown(initialSeconds = 0) {
  const [deadline, setDeadline] = useState(() => Date.now() + initialSeconds * 1000);
  const [now, setNow] = useState(() => Date.now());

  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
  const running = remaining > 0;

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [running]);

  const start = useCallback((seconds: number) => {
    const next = Date.now() + seconds * 1000;
    setDeadline(next);
    setNow(Date.now());
  }, []);

  return { remaining, start };
}
