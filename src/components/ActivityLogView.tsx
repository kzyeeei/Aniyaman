import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import type { ActivityCategory, ActivityLogRow } from '../types/activity';
import { ROLE_LABELS } from '../types/roles';
import type { UserRole } from '../types/domain';
import { csvStamp, downloadCsv } from '../utils/csv';
import { getErrorMessage } from '../utils/errors';
import { phToday } from '../utils/dates';
import Icon from './Icon';
import { Alert, Button, Card, EmptyState, ErrorState, Field, Modal, Select, TextInput } from './ui';

type MetricFilter = 'all' | 'today' | 'security';
type SortOrder = 'newest' | 'oldest';
type CategoryFilter = 'all' | ActivityCategory;

const CATEGORY_LABELS: Record<ActivityCategory, string> = {
  security: 'Security',
  profile: 'Profile',
  loans_payments: 'Loans & Payments',
  admin: 'Admin',
};

function dayAfter(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

function exactTimestamp(timestamp: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Manila',
  }).formatToParts(new Date(timestamp));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('month')} ${part('day')}, ${part('year')} · ${part('hour')}:${part('minute')} ${part('dayPeriod')}`;
}

function relativeTimestamp(timestamp: string): string {
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - new Date(timestamp).getTime()) / 1000));
  if (elapsedSeconds < 60) return 'Just now';
  const minutes = Math.floor(elapsedSeconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return exactTimestamp(timestamp);
}

export default function ActivityLogView() {
  const { user } = useAuth();
  const userId = user?.id;
  const [entries, setEntries] = useState<ActivityLogRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [todayCount, setTodayCount] = useState(0);
  const [securityCount, setSecurityCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [metricFilter, setMetricFilter] = useState<MetricFilter>('all');
  const [order, setOrder] = useState<SortOrder>('newest');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [selectedEntry, setSelectedEntry] = useState<ActivityLogRow | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;
    setRefreshing(true);
    setError(null);
    try {
      const today = phToday();
      const tomorrow = dayAfter(today);
      const totalQuery = supabase.from('activity_logs').select('id', { count: 'exact', head: true });
      const todayQuery = supabase.from('activity_logs').select('id', { count: 'exact', head: true })
        .gte('created_at', `${today}T00:00:00+08:00`)
        .lt('created_at', `${tomorrow}T00:00:00+08:00`);
      const securityQuery = supabase.from('activity_logs').select('id', { count: 'exact', head: true })
        .eq('category', 'security');
      const summary = await Promise.all([totalQuery, todayQuery, securityQuery]);
      const summaryError = summary.find((result) => result.error)?.error;
      if (summaryError) throw summaryError;

      const rows: ActivityLogRow[] = [];
      const batchSize = 1000;
      for (let offset = 0; ; offset += batchSize) {
        const query = supabase.from('activity_logs')
          .select('id, user_id, actor_name, actor_role, action, category, details, created_at')
          .order('created_at', { ascending: false })
          .range(offset, offset + batchSize - 1);
        const { data, error: resultError } = await query;
        if (resultError) throw resultError;
        rows.push(...(data ?? []));
        if (!data || data.length < batchSize) break;
      }

      setEntries(rows);
      setTotalCount(summary[0].count ?? 0);
      setTodayCount(summary[1].count ?? 0);
      setSecurityCount(summary[2].count ?? 0);
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (!userId) return;
    const channel = supabase.channel(`activity-logs-workspace-${userId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'activity_logs',
      }, () => void load())
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [load, userId]);

  const today = phToday();
  const todayStart = new Date(`${today}T00:00:00+08:00`).getTime();
  const tomorrowStart = new Date(`${dayAfter(today)}T00:00:00+08:00`).getTime();
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return entries.filter((entry) => {
      const matchesSearch = !term || [
        entry.actor_name,
        ROLE_LABELS[entry.actor_role as UserRole] ?? entry.actor_role,
        entry.action,
        entry.details,
        CATEGORY_LABELS[entry.category],
        exactTimestamp(entry.created_at),
      ].join(' ').toLowerCase().includes(term);
      const matchesCategory = categoryFilter === 'all' || entry.category === categoryFilter;
      const createdAt = new Date(entry.created_at).getTime();
      const matchesMetric = metricFilter === 'all' ||
        (metricFilter === 'today' && createdAt >= todayStart && createdAt < tomorrowStart) ||
        (metricFilter === 'security' && entry.category === 'security');
      return matchesSearch && matchesCategory && matchesMetric;
    }).sort((a, b) => order === 'newest'
      ? b.created_at.localeCompare(a.created_at)
      : a.created_at.localeCompare(b.created_at));
  }, [categoryFilter, entries, metricFilter, order, search, todayStart, tomorrowStart]);

  const activeMetricLabel = metricFilter === 'today'
    ? "Today's Activity"
    : metricFilter === 'security'
      ? 'Security Events'
      : null;

  function exportCsv() {
    downloadCsv(
      `aniyaman-activity-${csvStamp()}`,
      ['Actor', 'Role', 'Action', 'Details', 'Category', 'Timestamp'],
      visible.map((entry) => [
        entry.actor_name,
        ROLE_LABELS[entry.actor_role as UserRole] ?? entry.actor_role,
        entry.action,
        entry.details,
        CATEGORY_LABELS[entry.category],
        entry.created_at,
      ]),
    );
  }

  return (
    <div className="min-w-0 space-y-4 overflow-x-hidden">
      {error && entries.length > 0 && (
        <Alert tone="warning" title="Showing the last loaded activity">
          {error}{' '}
          <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={() => void load()}>Try again</button>
        </Alert>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: 'Total Logged Events', value: totalCount, filter: 'all' as const },
          { label: "Today's Activity", value: todayCount, filter: 'today' as const },
          { label: 'Security Events', value: securityCount, filter: 'security' as const },
        ].map((stat) => (
          <button
            key={stat.label}
            type="button"
            aria-label={`Filter audit activity by ${stat.label.toLowerCase()}`}
            aria-pressed={metricFilter === stat.filter}
            onClick={() => setMetricFilter(stat.filter)}
            className={`min-w-0 rounded-2xl border bg-surface p-4 text-left shadow-card transition-all hover:-translate-y-0.5 hover:border-forest/40 hover:shadow-lift focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop sm:p-5 ${
              metricFilter === stat.filter ? 'border-forest ring-2 ring-forest/20' : 'border-line'
            }`}
          >
            <p className="text-[0.8125rem] font-medium text-ink-muted">{stat.label}</p>
            <p className="mt-1 text-2xl font-semibold text-forest tabular-nums">{stat.value.toLocaleString()}</p>
          </button>
        ))}
      </div>
      {activeMetricLabel && (
        <p className="text-sm text-ink-muted" aria-live="polite">
          Showing {activeMetricLabel.toLowerCase()}. Select <button
            type="button"
            className="font-semibold text-forest underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop"
            onClick={() => setMetricFilter('all')}
          >Total Logged Events</button> to clear this filter.
        </p>
      )}

      <Card className="!p-4 sm:!p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Search activity" htmlFor="workspace-activity-search" className="min-w-[min(100%,16rem)] flex-1">
            <TextInput
              id="workspace-activity-search"
              type="search"
              placeholder="Actor, role, action, details or date"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </Field>
          <Field label="Type" htmlFor="workspace-activity-type" className="w-full sm:w-44">
            <Select id="workspace-activity-type" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as CategoryFilter)}>
              <option value="all">All types</option>
              {(Object.keys(CATEGORY_LABELS) as ActivityCategory[]).map((category) => (
                <option key={category} value={category}>{CATEGORY_LABELS[category]}</option>
              ))}
            </Select>
          </Field>
          <Field label="Sort" htmlFor="workspace-activity-sort" className="w-full sm:w-44">
            <Select id="workspace-activity-sort" value={order} onChange={(event) => setOrder(event.target.value as SortOrder)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </Select>
          </Field>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <Button variant="secondary" loading={refreshing} onClick={() => void load()}>
              <Icon name="refresh" className="h-4 w-4" />Refresh
            </Button>
            <Button variant="secondary" disabled={visible.length === 0} onClick={exportCsv}>
              <Icon name="download" className="h-4 w-4" />Export CSV
            </Button>
          </div>
        </div>
      </Card>

      {loading ? (
        <div role="status"><Card className="py-10 text-center text-sm text-ink-muted">Loading activity records…</Card></div>
      ) : error && entries.length === 0 ? (
        <ErrorState title="Activity log unavailable" message={error} onRetry={() => void load()} retrying={refreshing} />
      ) : entries.length === 0 ? (
        <EmptyState title="No activity recorded yet">Application decisions, payment verification, PIN and profile changes will appear here with who did them and when.</EmptyState>
      ) : visible.length === 0 ? (
        <EmptyState
          title="No activity matches these filters"
          action={<Button variant="secondary" onClick={() => { setSearch(''); setCategoryFilter('all'); setMetricFilter('all'); setOrder('newest'); }}>Reset filters</Button>}
        >
          Try another search, type or date range.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead>
              <tr>
                <th scope="col" className="px-4 py-3">Actor</th>
                <th scope="col" className="px-4 py-3">Action &amp; Details</th>
                <th scope="col" className="px-4 py-3">When</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((entry) => (
                <tr
                  key={entry.id}
                  tabIndex={0}
                  aria-label={`View details: ${entry.action} by ${entry.actor_name}`}
                  aria-haspopup="dialog"
                  onClick={() => setSelectedEntry(entry)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelectedEntry(entry);
                    }
                  }}
                  className="cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-crop"
                >
                  <td className="px-4 py-3 align-top">
                    <p className="font-semibold text-ink">{entry.actor_name}</p>
                    <p className="mt-0.5 text-xs text-ink-muted">{ROLE_LABELS[entry.actor_role as UserRole] ?? entry.actor_role}</p>
                  </td>
                  <td className="max-w-[30rem] px-4 py-3 align-top">
                    <p className="font-semibold text-forest">{entry.action}</p>
                    {entry.details && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-ink-muted">{entry.details}</p>}
                  </td>
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    <p className="font-medium text-ink">{relativeTimestamp(entry.created_at)}</p>
                    <time className="mt-1 block text-xs text-ink-muted" dateTime={entry.created_at}>{exactTimestamp(entry.created_at)}</time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-right text-xs text-ink-muted">{visible.length.toLocaleString()} of {totalCount.toLocaleString()} logged events</p>
      <Modal
        open={!!selectedEntry}
        onClose={() => setSelectedEntry(null)}
        title="Activity details"
      >
        {selectedEntry && (
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-line pb-4">
              <div>
                <h2 className="text-xl font-semibold text-forest">Activity details</h2>
                <p className="mt-1 text-sm text-ink-muted">Read-only workspace audit record.</p>
              </div>
              <button
                type="button"
                aria-label="Close activity details"
                onClick={() => setSelectedEntry(null)}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-forest hover:bg-forest-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop"
              >
                <Icon name="x" />
              </button>
            </div>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <div><dt className="text-[0.8125rem] font-medium text-ink-muted">Actor</dt><dd className="mt-1 break-words text-sm font-medium text-ink">{selectedEntry.actor_name}</dd></div>
              <div><dt className="text-[0.8125rem] font-medium text-ink-muted">Role</dt><dd className="mt-1 text-sm text-ink">{ROLE_LABELS[selectedEntry.actor_role as UserRole] ?? selectedEntry.actor_role}</dd></div>
              <div><dt className="text-[0.8125rem] font-medium text-ink-muted">Action</dt><dd className="mt-1 break-words text-sm font-semibold text-forest">{selectedEntry.action}</dd></div>
              <div><dt className="text-[0.8125rem] font-medium text-ink-muted">Type</dt><dd className="mt-1 text-sm text-ink">{CATEGORY_LABELS[selectedEntry.category]}</dd></div>
              <div className="sm:col-span-2"><dt className="text-[0.8125rem] font-medium text-ink-muted">Details</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-ink">{selectedEntry.details || 'No additional details recorded.'}</dd></div>
              <div><dt className="text-[0.8125rem] font-medium text-ink-muted">Recorded</dt><dd className="mt-1 text-sm text-ink"><time dateTime={selectedEntry.created_at}>{exactTimestamp(selectedEntry.created_at)}</time><span className="mt-1 block text-xs text-ink-muted">{relativeTimestamp(selectedEntry.created_at)}</span></dd></div>
              <div><dt className="text-[0.8125rem] font-medium text-ink-muted">Actor ID</dt><dd className="mt-1 break-all font-mono text-xs text-ink-muted">{selectedEntry.user_id}</dd></div>
              <div className="sm:col-span-2"><dt className="text-[0.8125rem] font-medium text-ink-muted">Event ID</dt><dd className="mt-1 break-all font-mono text-xs text-ink-muted">{selectedEntry.id}</dd></div>
            </dl>
            <div className="flex justify-end border-t border-line pt-4">
              <Button variant="secondary" onClick={() => setSelectedEntry(null)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
