import { Ellipsis, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useUser } from '../auth.tsx';
import { syncPush } from '../push.ts';
import { useLive } from '../live.ts';
import { Button } from '../ui/controls.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { Notice } from '../ui/display.tsx';
import { AccountDialog } from './Account.tsx';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** A shorter name for the phone's bottom bar. */
  short?: string;
  badge?: number;
  /** The one main action, shown raised in the phone's bottom bar. */
  main?: boolean;
}

const Count = ({ n, className = '' }: { n?: number; className?: string }) =>
  n ? <span className={`flex h-5 min-w-5 items-center justify-center rounded-full bg-due px-1.5 text-xs font-bold text-white ${className}`}>{n > 99 ? '99+' : n}<span className="sr-only"> waiting</span></span> : null;

const PHONE_SLOTS = 5;

export function AppShell({ nav, header }: { nav: NavItem[]; header?: ReactNode }) {
  useLive();
  const user = useUser();
  useEffect(() => {
    void syncPush().catch(() => {});
  }, [user.id]);
  const { pathname } = useLocation();
  const [open, setOpen] = useState<'account' | 'more' | null>(null);
  const fits = nav.length <= PHONE_SLOTS;
  const phoneNav = fits ? nav : nav.slice(0, PHONE_SLOTS - 1);
  const moreNav = fits ? [] : nav.slice(PHONE_SLOTS - 1);
  const isEnd = (to: string) => to === '/' || to === '/caterer';
  const initials = user.name.split(/\s+/).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase();

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#page" className="sr-only z-50 rounded-lg bg-white px-4 py-2 font-semibold focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to content</a>
      <header className="no-print sticky top-0 z-30 border-b border-line bg-white">
        <div className="flex h-16 items-center gap-2 px-3 lg:px-6">
          <NavLink to={nav[0]!.to} className="flex shrink-0 items-center gap-2.5 rounded-lg" aria-label="MMRC Café home">
            <img src="/logo.png" alt="" className="size-10 lg:size-11" />
            <span className={`text-lg font-extrabold tracking-tight ${header ? 'hidden sm:block' : ''}`}>MMRC Café</span>
          </NavLink>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            {header}
            <button
              type="button" onClick={() => setOpen('account')} aria-label={`${initials}, account of ${user.name}`}
              className="ml-0.5 flex size-10 shrink-0 items-center justify-center rounded-full bg-wash text-sm font-bold text-teal-press hover:bg-line"
            >{initials}</button>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        <nav aria-label="Main" className="no-print sticky top-16 hidden h-[calc(100dvh-4rem)] w-60 shrink-0 flex-col gap-1 border-r border-line bg-white p-3 lg:flex">
          {nav.map(({ to, label, icon: Icon, badge }) => (
            <NavLink
              key={to} to={to} end={isEnd(to)}
              className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-xl px-3.5 font-semibold transition-colors ${isActive ? 'bg-teal-deep text-white' : 'text-muted hover:bg-ground hover:text-ink'}`}
            >
              <Icon className="size-5" aria-hidden /> <span className="flex-1">{label}</span> <Count n={badge} />
            </NavLink>
          ))}
        </nav>

        <main id="page" className="mx-auto w-full min-w-0 max-w-6xl px-4 pt-5 pb-28 lg:px-8 lg:pt-8 lg:pb-12">
          {user.mustChangePassword && (
            <Notice tone="wait" className="no-print mb-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>You are still using the default password. Change it before the café goes live.</span>
                <Button kind="plain" onClick={() => setOpen('account')}>Change password</Button>
              </div>
            </Notice>
          )}
          {user.role === 'super_admin' && !user.email && (
            <Notice tone="wait" className="no-print mb-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>Your account has no email address yet. Add it now.</span>
                <Button kind="plain" onClick={() => setOpen('account')}>Add email</Button>
              </div>
            </Notice>
          )}
          <Outlet />
        </main>
      </div>

      <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        <div className="mx-auto flex max-w-lg">
          {phoneNav.map(({ to, label, short, icon: Icon, badge, main }) => (
            <NavLink
              key={to} to={to} end={isEnd(to)}
              className={({ isActive }) => `relative flex h-16 min-w-0 flex-1 flex-col items-center justify-end gap-1 pb-2 text-xs font-semibold ${isActive ? 'text-teal-deep' : 'text-muted'}`}
            >
              {main
                ? <span className="absolute -top-5 flex size-13 items-center justify-center rounded-full border-4 border-white bg-teal-deep text-white shadow-md"><Icon className="size-6" aria-hidden /></span>
                : <Icon className="size-5.5" aria-hidden />}
              <span className="max-w-full truncate">{short ?? label}</span>
              <Count n={badge} className="absolute top-1 left-1/2 ml-1" />
            </NavLink>
          ))}
          {moreNav.length > 0 && (
            <button
              type="button" onClick={() => setOpen('more')}
              className={`flex h-16 flex-1 flex-col items-center justify-end gap-1 pb-2 text-xs font-semibold ${moreNav.some((item) => pathname.startsWith(item.to)) ? 'text-teal-deep' : 'text-muted'}`}
            ><Ellipsis className="size-5.5" aria-hidden /> More</button>
          )}
        </div>
      </nav>

      {open === 'account' && <AccountDialog onClose={() => setOpen(null)} />}
      {open === 'more' && (
        <Dialog title="More" onClose={() => setOpen(null)}>
          <div className="grid gap-1">
            {moreNav.map(({ to, label, icon: Icon, badge }) => (
              <NavLink key={to} to={to} onClick={() => setOpen(null)} className="flex min-h-13 items-center gap-3 rounded-xl px-3 text-base font-semibold hover:bg-ground">
                <Icon className="size-5 text-teal-deep" aria-hidden /> <span className="flex-1">{label}</span> <Count n={badge} />
              </NavLink>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}
