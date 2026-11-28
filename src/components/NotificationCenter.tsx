import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Badge, Button, EmptyState, ErrorState } from './ui';
import { cx } from './ui-utils';
import { useAuth } from '../context/AuthContext';
import { useEscape } from '../hooks/useEscape';
import Icon from './Icon';
import { useQuery } from '../hooks/useQuery';
import { supabase } from '../lib/supabase';
import { NOTIFICATIONS_REFRESH_EVENT } from '../lib/notifications';
import { NOTIFICATION_TYPE_LABELS, type Notification as NotificationRow } from '../types/domain';
import { isStaffRole } from '../types/roles';
import { formatDateTime, formatRelativeTime } from '../utils/dates';
import { getErrorMessage, unwrap } from '../utils/errors';

type Filter = 'all' | 'unread';

function notificationPath(notification: NotificationRow, staff: boolean) {
  if (staff) {
    const params = new URLSearchParams();
    if (notification.type === 'application_update') {
      params.set('tab', 'credit');
      if (notification.application_id) params.set('applicationId', notification.application_id);
    } else if (notification.type === 'payment_update') {
      params.set('tab', 'collections');
      params.set('collectionSection', 'payments');
      params.set('paymentStatus', 'pending');
      if (notification.payment_id) params.set('paymentId', notification.payment_id);
    } else if (notification.type === 'loan_product_update') {
      params.set('tab', 'products');
    } else {
      params.set('tab', notification.loan_id ? 'collections' : 'overview');
      if (notification.loan_id) {
        params.set('collectionSection', 'queue');
        params.set('loanId', notification.loan_id);
      }
    }
    return `/staff?${params.toString()}`;
  }
  if (notification.type === 'loan_product_update') {
    return `/app/products${notification.loan_product_id ? `?product=${notification.loan_product_id}` : ''}`;
  }
  if (notification.type === 'application_update') {
    return notification.application_id
      ? `/app/applications/${notification.application_id}`
      : notification.loan_id
        ? `/app/loans/${notification.loan_id}`
      : '/app/applications';
  }
  if (notification.type === 'payment_update') {
    return `/app/payments${notification.payment_id ? `?payment=${notification.payment_id}` : ''}`;
  }
  if (notification.loan_id) return `/app/loans/${notification.loan_id}`;
  return '/app';
}

export default function NotificationCenter() {
  const { user, role } = useAuth();
  const notificationUserId = user?.id;
  const navigate = useNavigate();
  const staff = isStaffRole(role);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [realtimeError, setRealtimeError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const query = useQuery(
    async () => {
      if (!user) return { items: [], totalCount: 0, unreadCount: 0 };
      let itemsQuery = supabase
          .from('notifications')
          .select('*', { count: 'exact' })
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .range(page * 50, page * 50 + 49);
      if (filter === 'unread') itemsQuery = itemsQuery.eq('is_read', false);
      const [itemsResult, unreadResult] = await Promise.all([
        itemsQuery,
        supabase
          .from('notifications')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id)
          .eq('is_read', false),
      ]);
      if (unreadResult.error) throw unreadResult.error;
      return {
        items: unwrap(itemsResult),
        totalCount: itemsResult.count ?? 0,
        unreadCount: unreadResult.count ?? 0,
      };
    },
    [user?.id, filter, page],
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const reloadRef = useRef(query.reload);
  useEffect(() => {
    reloadRef.current = query.reload;
  }, [query.reload]);
  // Several rows can arrive at once (one per staff member / borrower): coalesce them into one refresh.
  const debounceRef = useRef<number | undefined>(undefined);
  const scheduleReload = () => {
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => reloadRef.current(), 250);
  };
  useEffect(() => () => window.clearTimeout(debounceRef.current), []);

  useEscape(open, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);
  // Keep the badge fresh: refresh on demand, when the tab regains focus, and every 60 s while visible and online.
  useEffect(() => {
    const reload = () => reloadRef.current();
    const onVisible = () => {
      if (document.visibilityState === 'visible') reload();
    };
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) reload();
    }, 60_000);
    window.addEventListener(NOTIFICATIONS_REFRESH_EVENT, reload);
    window.addEventListener('online', reload);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener(NOTIFICATIONS_REFRESH_EVENT, reload);
      window.removeEventListener('online', reload);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!notificationUserId) return;
    const channel = supabase
      .channel(`notifications:${notificationUserId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${notificationUserId}`,
        },
        () => scheduleReload(),
      )
      .subscribe((status, subscriptionError) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeError(null);
          reloadRef.current();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRealtimeError(subscriptionError
            ? getErrorMessage(subscriptionError)
            : 'Live notifications are temporarily unavailable.');
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [notificationUserId]); // eslint-disable-line react-hooks/exhaustive-deps

  // If the live channel is down, poll every 15 s instead of waiting for the 60 s refresh.
  useEffect(() => {
    if (!realtimeError) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) reloadRef.current();
    }, 15_000);
    return () => clearInterval(timer);
  }, [realtimeError]);

  const initialLoading = query.loading && !query.data;
  const visible = query.data?.items ?? [];
  const unreadCount = query.data?.unreadCount ?? 0;
  const totalCount = query.data?.totalCount ?? 0;
  const bellLabel = initialLoading
    ? 'Notifications, unread count loading'
    : query.error && !query.data
      ? 'Notifications, unread count unavailable'
      : `Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`;

  async function markRead(notification: NotificationRow) {
    if (!user || notification.is_read) return true;
    setError(null);
    setSuccess(null);
    setBusyId(notification.id);
    const result = await supabase
      .from('notifications')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('id', notification.id)
      .eq('user_id', user.id)
      .eq('is_read', false)
      .select('id')
      .maybeSingle();
    setBusyId(null);
    if (result.error) {
      setError(getErrorMessage(result.error));
      return false;
    }
    query.reload();
    return true;
  }

  async function markAllRead() {
    if (!user || unreadCount === 0) return;
    setError(null);
    setSuccess(null);
    setBusyId('all');
    const result = await supabase
      .from('notifications')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .eq('is_read', false)
      .select('id');
    setBusyId(null);
    if (result.error) {
      setError(getErrorMessage(result.error));
      return;
    }
    setSuccess('All notifications marked as read.');
    setPage(0);
    query.reload();
  }

  async function openNotification(notification: NotificationRow) {
    const marked = await markRead(notification);
    if (!marked) {
      // Marking read is best-effort: still take the user where the notification points.
      setError(null);
    }
    setOpen(false);
    navigate(notificationPath(notification, staff));
  }

  return (
    <div className="relative" ref={rootRef}>
      <Button
        variant="secondary"
        className="relative !min-h-11 !min-w-11 !px-3"
        aria-label={bellLabel}
        aria-expanded={open}
        aria-controls="notification-panel"
        onClick={() => {
          setOpen((value) => !value);
          setError(null);
          setSuccess(null);
        }}
      >
        <Icon name="bell" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-red-700 px-1 text-[10px] font-bold text-white" aria-hidden="true">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
        {query.error && !query.data && (
          <span className="absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-700 px-1 text-[10px] font-bold text-white" aria-hidden="true">
            !
          </span>
        )}
      </Button>

      {open && (
        <section
          id="notification-panel"
          aria-label="Notifications"
          className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4rem)] z-50 flex max-h-[calc(100dvh-env(safe-area-inset-top)-5rem)] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:max-h-[min(75vh,42rem)] sm:w-[min(24rem,calc(100vw-2rem))]"
        >
          <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-forest">Notifications</h2>
              <p className="text-xs text-ink-muted" aria-live="polite">{unreadCount === 0 ? 'All caught up' : `${unreadCount} unread`}</p>
            </div>
            <div className="flex items-center gap-1">
              <Button variant="ghost" className="!min-h-11 !px-3 text-xs" loading={busyId === 'all'} disabled={unreadCount === 0 || busyId !== null} onClick={() => void markAllRead()}>
                Mark all read
              </Button>
              <Button variant="ghost" className="!min-h-11 !min-w-11 !px-2" aria-label="Close notifications" onClick={() => setOpen(false)}>
                <Icon name="x" className="h-4 w-4" />
              </Button>
            </div>
          </header>

          <div className="flex gap-2 border-b border-line px-4 py-2" role="group" aria-label="Filter notifications">
            {(['all', 'unread'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => {
                  setFilter(value);
                  setPage(0);
                }}
                className={cx(
                  'min-h-11 rounded-full border px-3 text-sm font-medium transition',
                  filter === value ? 'border-forest bg-forest text-white' : 'border-line bg-surface text-ink hover:bg-canvas',
                )}
              >
                {value === 'all' ? 'All' : unreadCount > 0 ? `Unread (${unreadCount > 99 ? '99+' : unreadCount})` : 'Unread'}
              </button>
            ))}
          </div>

          {error && <Alert tone="error" className="mx-3 mt-3">{error}</Alert>}
          {success && <Alert tone="success" className="mx-3 mt-3">{success}</Alert>}
          {query.error && query.data && (
            <Alert tone="warning" className="mx-3 mt-3" title="Showing your last loaded notifications">
              {query.error}{' '}
              <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={query.reload}>Refresh</button>
            </Alert>
          )}
          {realtimeError && (
            <Alert tone="warning" className="mx-3 mt-3" title="Live updates are unavailable">
              {realtimeError} Notifications will refresh when you reopen the app or reconnect.
            </Alert>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3">
            {initialLoading ? (
              <div role="status" className="space-y-2 py-1"><span className="sr-only">Loading notifications…</span>{[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-line/70 motion-reduce:animate-none" />)}</div>
            ) : query.error && !query.data ? (
              <ErrorState compact title="Could not load notifications" message={query.error} onRetry={query.reload} />
            ) : visible.length === 0 && page === 0 ? (
              <EmptyState title={filter === 'unread' ? 'You are all caught up' : 'No notifications yet'}>
                New application and payment updates will appear here.
              </EmptyState>
            ) : visible.length === 0 ? (
              <p className="py-5 text-center text-sm text-ink-muted">No more notifications.</p>
            ) : (
              <ul className="space-y-2">
                {visible.map((notification) => (
                  <li
                    key={notification.id}
                    className={cx('min-w-0 rounded-xl border transition', notification.is_read ? 'border-line bg-surface' : 'border-forest/25 bg-forest-soft/70')}
                  >
                    <button
                      type="button"
                      onClick={() => void openNotification(notification)}
                      disabled={busyId !== null}
                      className="block min-h-11 w-full min-w-0 rounded-xl p-3 text-left"
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          {!notification.is_read && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-crop" />}
                          <span className="min-w-0 break-words text-sm font-semibold text-ink">{notification.title}</span>
                          {!notification.is_read && <Badge tone="green">New</Badge>}
                        </span>
                        <time dateTime={notification.created_at} title={formatDateTime(notification.created_at)} className="shrink-0 pt-0.5 text-xs text-ink-muted">
                          {formatRelativeTime(notification.created_at)}
                        </time>
                      </span>
                      <span className="mt-1 block break-words text-sm text-ink">{notification.message}</span>
                      <span className="mt-1.5 block text-xs text-ink-muted">{NOTIFICATION_TYPE_LABELS[notification.type]}</span>
                    </button>
                    {!notification.is_read && (
                      <div className="flex justify-end border-t border-forest/10 px-2 py-1">
                        <Button
                          variant="ghost"
                          className="!min-h-11 !px-3 text-xs"
                          loading={busyId === notification.id}
                          disabled={busyId !== null}
                          onClick={() => void markRead(notification)}
                        >
                          Mark read
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {!query.loading && !query.error && (page + 1) * 50 < totalCount && (
              <Button variant="secondary" className="mt-3 w-full" onClick={() => setPage((current) => current + 1)}>
                Load older notifications
              </Button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
