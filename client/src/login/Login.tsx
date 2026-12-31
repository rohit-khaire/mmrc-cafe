import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, RefreshCw } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import type { Role, SessionUser } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { HOME, useMe } from '../auth.tsx';
import { safeReturnPath } from '../returnPath.ts';
import { Button, Choice, Field } from '../ui/controls.tsx';
import { Notice } from '../ui/display.tsx';
import { useAction } from '../ui/dialog.tsx';
import { DayLine } from './DayLine.tsx';

// Why a Microsoft sign-in came back here.
const SSO_PROBLEMS: Record<string, string> = {
  no_account: 'No active MMRC Café login uses this Microsoft email. Ask HR to add it, or log in with your password.',
  other_account: 'This email is linked to a different Microsoft account. Ask HR for help, or log in with your password.',
  cancelled: 'Microsoft sign-in was cancelled.',
  failed: 'Microsoft sign-in did not work. Try again, or log in with your password.',
};

const ROLES = [
  { id: 'employee', label: 'Employee' },
  { id: 'caterer', label: 'Caterer' },
  { id: 'super_admin', label: 'Super Admin' },
] as const satisfies { id: Role; label: string }[];

export function Login() {
  const me = useMe();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeReturnPath(params.get('next'));
  const [role, setRole] = useState<Role>(next.startsWith('/caterer') ? 'caterer' : next.startsWith('/admin') ? 'super_admin' : 'employee');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [captchaText, setCaptchaText] = useState('');
  const [show, setShow] = useState(false);
  const { busy, error, run } = useAction();
  const [wantsPassword, setWantsPassword] = useState(false);
  const options = useQuery({
    queryKey: ['auth-options'], queryFn: () => api<{ microsoft: { demo: boolean } | null }>('/auth/options'), staleTime: Infinity,
  });
  // Caterers are outside vendors, so they always use a password. If the options can't load, so does everyone.
  const microsoft = role === 'caterer' ? null : options.data?.microsoft;
  const choosing = role !== 'caterer' && options.isPending;
  const showPassword = !choosing && (!microsoft || wantsPassword);
  const ssoProblem = SSO_PROBLEMS[params.get('sso') ?? ''];
  const captcha = useQuery({
    queryKey: ['captcha'], queryFn: () => api<{ id: string; svg: string }>('/auth/captcha'),
    staleTime: Infinity, gcTime: 0, refetchOnReconnect: false, refetchInterval: false, enabled: showPassword,
  });

  // The page asked for before login, or this person's own home page.
  const target = (user: SessionUser) => (next === '/' ? HOME[user.role] : next);
  if (me.data?.user) return <Navigate to={target(me.data.user)} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    let user: SessionUser | undefined;
    const ok = await run(async () => {
      ({ user } = await post<{ user: SessionUser }>('/auth/login', { role, username, password, captchaId: captcha.data?.id, captchaText }));
    });
    if (ok && user) {
      client.clear();
      client.setQueryData(['me'], { user });
      navigate(target(user), { replace: true });
    } else {
      setCaptchaText('');
      void captcha.refetch(); // each captcha works only once
    }
  };

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <DayLine />
      <main className="flex flex-1 items-start justify-center px-4 py-8 sm:items-center">
        <form onSubmit={submit} className="w-full max-w-sm space-y-5">
          <div className="flex items-center gap-3 lg:hidden">
            <img src="/logo.png" alt="MMRC" className="size-16" />
            <p className="text-2xl font-extrabold tracking-tight">MMRC Café</p>
          </div>
          <h1 className="text-2xl font-bold tracking-tight lg:text-3xl">Log in</h1>
          <Choice label="Log in as" options={ROLES} value={role} onChange={(id) => setRole(id)} />
          {ssoProblem && <Notice tone={params.get('sso') === 'cancelled' ? 'wait' : 'due'}>{ssoProblem}</Notice>}
          {choosing && <p className="text-sm text-muted">Loading</p>}
          {microsoft && (
            <div className="space-y-3">
              <a
                href={`/api/auth/microsoft/start?role=${role}&next=${encodeURIComponent(next)}`}
                className="flex min-h-12 w-full items-center justify-center rounded-xl bg-teal-deep px-4 text-base font-semibold text-white transition-colors hover:bg-teal-press"
              >Sign in with Microsoft</a>
              <p className="text-center text-sm text-muted">{microsoft.demo ? 'Demo mode: not connected to Microsoft yet.' : 'Use your MMRC work account.'}</p>
              {!wantsPassword && <Button kind="quiet" wide onClick={() => setWantsPassword(true)}>Use username and password instead</Button>}
              {wantsPassword && <p className="border-t border-line pt-4 text-center text-sm text-muted">or use your username and password</p>}
            </div>
          )}
          {showPassword && (
            <>
              <Field label="Username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} error={error?.fields.username} required />
              <div className="relative">
                <Field label="Password" type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={error?.fields.password} required className="[&_input]:pr-12" />
                <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute top-[26px] right-0 flex size-11 items-center justify-center text-muted hover:text-ink">
                  {show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                </button>
              </div>
              <div>
                <div className="mb-3 flex items-center gap-2">
                  <div className="flex h-15 flex-1 items-center justify-center overflow-hidden rounded-xl border border-line bg-white">
                    {captcha.data
                      ? <img src={`data:image/svg+xml;utf8,${encodeURIComponent(captcha.data.svg)}`} alt="Captcha: five letters or numbers to type below" className="h-14" />
                      : <span className="text-sm text-muted">{captcha.error ? 'Could not load the captcha' : 'Loading captcha'}</span>}
                  </div>
                  <Button kind="plain" onClick={() => captcha.refetch()} aria-label="Show a different captcha" className="size-15 shrink-0 px-0!"><RefreshCw className={`size-5 ${captcha.isFetching ? 'animate-spin' : ''}`} /></Button>
                </div>
                <Field label="Type the text shown above" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={8} value={captchaText} onChange={(e) => setCaptchaText(e.target.value)} error={error?.fields.captchaText} required />
              </div>
              {error && <Notice tone="due">{error.message}</Notice>}
              <Button type="submit" kind={microsoft ? 'plain' : 'primary'} busy={busy} wide className="min-h-12 text-base">Log in</Button>
              <p className="text-center text-sm text-muted">Forgot your password? Ask HR to reset it.</p>
            </>
          )}
        </form>
      </main>
    </div>
  );
}
