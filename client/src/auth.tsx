import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import type { Role, SessionUser } from '@mmrc/shared';
import { api, post, whenSignedOut } from './api.ts';
import { Loaded } from './ui/display.tsx';

export const HOME: Record<Role, string> = { employee: '/', meeting: '/', caterer: '/caterer', super_admin: '/admin' };

const UserContext = createContext<SessionUser | null>(null);
/** The person who is logged in. Only for pages inside RequireRole. */
export const useUser = () => useContext(UserContext)!;

export const useMe = () =>
  useQuery({ queryKey: ['me'], queryFn: () => api<{ user: SessionUser | null }>('/auth/me'), staleTime: 5 * 60_000 });

/**
 * Sends people without the right login elsewhere. This is only for convenience:
 * the server checks the login and role again on every request.
 */
export function RequireRole({ role, children }: { role: Role | readonly Role[]; children: ReactNode }) {
  const me = useMe();
  const client = useQueryClient();
  const { pathname, search } = useLocation();
  useEffect(() => {
    whenSignedOut(() => client.setQueryData(['me'], { user: null }));
  }, [client]);
  return (
    <Loaded query={me}>
      {({ user }) => {
        if (!user) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
        const allowed = Array.isArray(role) ? role : [role];
        if (!allowed.includes(user.role)) return <Navigate to={HOME[user.role]} replace />;
        return <UserContext value={user}>{children}</UserContext>;
      }}
    </Loaded>
  );
}

/** A full page load leaves nothing of this person's data in memory on a shared computer. */
export async function logout(): Promise<void> {
  await post('/auth/logout').catch(() => undefined);
  location.assign('/login');
}
