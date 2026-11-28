import { useEffect, useState } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import Icon from './Icon';

/** Shows a banner while offline, and a brief "back online" confirmation afterwards. */
export default function OfflineBanner() {
  const online = useOnlineStatus();
  const [showBack, setShowBack] = useState(false);

  useEffect(() => {
    let wasOffline = !navigator.onLine;
    let timeout: number | undefined;
    const onOffline = () => {
      wasOffline = true;
      if (timeout !== undefined) window.clearTimeout(timeout);
      setShowBack(false);
    };
    const onOnline = () => {
      if (!wasOffline) return;
      wasOffline = false;
      setShowBack(true);
      timeout = window.setTimeout(() => {
        setShowBack(false);
      }, 3500);
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
  }, []);

  if (online && !showBack) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className={`no-print flex items-center justify-center gap-2 px-4 py-2 text-center text-sm font-medium ${online ? 'bg-forest-soft text-forest' : 'bg-gold-soft text-gold-ink'}`}
    >
      <Icon name={online ? 'check' : 'wifiOff'} className="h-4 w-4 shrink-0" />
      <span>{online ? 'Connection restored. You can try your request again.' : 'You are offline. Showing what is already loaded; new actions will fail until you reconnect.'}</span>
    </div>
  );
}
