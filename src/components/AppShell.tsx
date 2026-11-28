import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useEscape } from '../hooks/useEscape';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { ROLE_LABELS } from '../types/roles';
import Icon, { type IconName } from './Icon';
import Logo from './Logo';
import NotificationCenter from './NotificationCenter';
import OfflineBanner from './OfflineBanner';
import ProfileAvatar from './ProfileAvatar';
import { Alert } from './ui';
import { cx } from './ui-utils';

export interface ShellNavItem {
  key: string;
  label: string;
  icon: IconName;
  /** Router link. Leave out for in-page sections and use `onSelect` + `active`. */
  to?: string;
  end?: boolean;
  active?: boolean;
  onSelect?: () => void;
  badge?: number;
}

const ITEM_BASE = 'group flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition-all duration-200';
const itemClass = (active: boolean) => cx(ITEM_BASE, active ? 'bg-forest-soft font-semibold text-forest shadow-[0_8px_16px_-10px_rgb(0_0_0/0.6)]' : 'text-white/75 hover:bg-white/10 hover:text-white');

function NavEntry({ item, onNavigate }: { item: ShellNavItem; onNavigate: () => void }) {
  const content = (
    <>
      <Icon name={item.icon} className="h-5 w-5 shrink-0 opacity-90 transition-transform duration-200 group-hover:scale-110" />
      <span title={item.label} className="min-w-0 flex-1 whitespace-normal break-words text-left leading-tight">{item.label}</span>
      {item.badge ? <span className="rounded-full bg-gold px-2 py-0.5 text-[11px] font-bold text-forest-dark tabular-nums">{item.badge > 99 ? '99+' : item.badge}</span> : null}
    </>
  );
  if (item.to) {
    return (
      <NavLink to={item.to} end={item.end} onClick={onNavigate} className={({ isActive }) => itemClass(isActive)}>
        {content}
      </NavLink>
    );
  }
  return (
    <button
      type="button"
      aria-current={item.active ? 'page' : undefined}
      onClick={() => {
        item.onSelect?.();
        onNavigate();
      }}
      className={itemClass(!!item.active)}
    >
      {content}
    </button>
  );
}

/** Label of the nav entry the person is currently on (explicit `active` first, then longest matching route). */
function currentSectionLabel(items: ShellNavItem[], pathname: string): string | null {
  const explicit = items.find((item) => item.active);
  if (explicit) return explicit.label;
  let best: ShellNavItem | null = null;
  for (const item of items) {
    if (!item.to) continue;
    const matches = item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`);
    if (matches && (!best || (item.to?.length ?? 0) > (best.to?.length ?? 0))) best = item;
  }
  return best?.label ?? null;
}

/**
 * Persistent left sidebar on tablet/desktop (md and up); slide-over drawer behind a menu button on phones.
 * Used by both /app and /staff so the two workspaces feel like one system.
 */
export default function AppShell({ items, workspaceLabel, children }: { items: ShellNavItem[]; workspaceLabel: string; children: ReactNode }) {
  const { profile, sessionWarning, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isCreditHistoryView =
    location.pathname === '/app/loans' && new URLSearchParams(location.search).get('tab') === 'history';
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const [openAtLocation, setOpenAtLocation] = useState<string | null>(null);
  const drawerOpen = openAtLocation === location.key && !isDesktop;
  const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || profile?.email || 'Your account';
  const profilePath = location.pathname.startsWith('/staff') ? '/staff?tab=profile' : '/app/profile';

  const close = () => setOpenAtLocation(null);
  useEscape(drawerOpen, close);
  useEffect(() => {
    if (!drawerOpen) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
    };
  }, [drawerOpen]);

  const section = currentSectionLabel(items, location.pathname) ?? workspaceLabel;

  return (
    <div className="min-h-dvh overflow-x-hidden bg-canvas md:pl-64">
      {drawerOpen && <div className="no-print fixed inset-0 z-40 bg-ink/50 md:hidden" onClick={close} aria-hidden="true" />}

      <aside
        id="app-sidebar"
        aria-label={`${workspaceLabel} navigation`}
        inert={!isDesktop && !drawerOpen}
        className={cx(
          'no-print fixed inset-y-0 left-0 z-50 flex h-dvh w-72 max-w-[85vw] flex-col sidebar-surface text-white shadow-2xl transition-transform duration-300 ease-out motion-reduce:transition-none md:shadow-none md:border-r md:border-white/5',
          'md:z-50 md:w-64 md:max-w-none md:translate-x-0',
          drawerOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="relative shrink-0 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
          <div className="rounded-2xl bg-surface px-3 py-2.5 ring-1 ring-white/20">
            <Logo priority className="mx-auto w-36" />
          </div>
          <p className="mt-2 truncate px-1 text-center text-xs font-semibold text-white/60">{workspaceLabel}</p>
          <button type="button" onClick={close} aria-label="Close menu" className="absolute top-[max(0.75rem,env(safe-area-inset-top))] right-4 inline-flex h-11 w-11 items-center justify-center rounded-xl text-forest transition-colors hover:bg-forest-soft md:hidden">
            <Icon name="x" />
          </button>
        </div>

        <button
          type="button"
          aria-label="Open your profile"
          onClick={() => { navigate(profilePath); close(); }}
          className="mx-3 flex shrink-0 items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.06] p-3 text-left transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sprout"
        >
          <ProfileAvatar name={name} path={profile?.avatar_path} className="h-10 w-10 !bg-sprout !text-forest-dark ring-2 ring-white/20" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{name}</p>
            <span className="mt-1 inline-flex rounded-full bg-sprout/15 px-2 py-0.5 text-[11px] font-semibold text-sprout ring-1 ring-sprout/25">
              {profile ? ROLE_LABELS[profile.role] : 'Member'}
            </span>
          </div>
        </button>

        <nav aria-label={`${workspaceLabel} sections`} className="mt-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-3">
          <ul className="space-y-1 pb-3">
            {items.map((item) => (
              <li key={item.key}>
                <NavEntry item={item} onNavigate={close} />
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-auto shrink-0 border-t border-white/10 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={() => void signOut()} className={cx(ITEM_BASE, 'text-white/80 hover:bg-white/10 hover:text-white')}>
            <Icon name="logout" className="h-5 w-5 shrink-0" />
            Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="no-print sticky top-0 z-30 border-b border-line bg-surface/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
          <div className="flex h-14 items-center justify-between gap-3 px-3 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setOpenAtLocation(location.key)}
                aria-label="Open menu"
                aria-expanded={drawerOpen}
                aria-controls="app-sidebar"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-forest transition-colors hover:bg-forest-soft md:hidden"
              >
                <Icon name="menu" />
              </button>
              <p className="truncate text-base font-semibold tracking-tight text-forest" style={{ fontFamily: 'var(--font-display)' }}>{section}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <NotificationCenter />
              <button
                type="button"
                aria-label="Open your profile"
                title="Open your profile"
                onClick={() => navigate(profilePath)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full transition hover:bg-forest-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop"
              >
                <ProfileAvatar name={name} path={profile?.avatar_path} className="h-9 w-9" />
              </button>
            </div>
          </div>
          <OfflineBanner />
          {sessionWarning && <div className="px-4 pt-3 sm:px-6 lg:px-8"><Alert tone="warning">{sessionWarning}</Alert></div>}
        </header>

        <main className={cx(
          'mx-auto w-full min-w-0 flex-1 px-4 py-5 sm:px-6 md:py-6 lg:px-8',
          isCreditHistoryView ? 'max-w-none' : 'max-w-[96rem]',
        )}>{children}</main>
      </div>
    </div>
  );
}
