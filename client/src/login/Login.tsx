import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, EyeOff, RefreshCw } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import type { Role, SessionUser } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { HOME, useMe } from '../auth.tsx';
import { useInstallPrompt } from '../pwa.ts';
import { safeReturnPath } from '../returnPath.ts';
import { Button, Choice, Field } from '../ui/controls.tsx';
import { Notice } from '../ui/display.tsx';
import { useAction } from '../ui/dialog.tsx';
import { DayLine, DayStrip } from './DayLine.tsx';
import './login.css';

const ROLES = [
  { id: 'employee', label: 'Employee' },
  { id: 'meeting', label: 'Meeting' },
  { id: 'caterer', label: 'Caterer' },
  { id: 'super_admin', label: 'Super Admin' },
] as const satisfies { id: Role; label: string }[];

const MS_ERRORS: Record<string, string> = {
  not_registered: 'This Microsoft 365 account is not registered as an active employee. Ask Super Admin (HR) to add your email.',
  duplicate_email: 'More than one active employee shares this email address. Please contact Super Admin (HR).',
  not_configured: 'Microsoft 365 sign-in is not configured yet. Ask IT to set the Microsoft 365 credentials in the server environment.',
  cancelled: 'Microsoft 365 sign-in was cancelled.',
  state_invalid: 'Your Microsoft 365 sign-in session expired. Please try again.',
  no_email: 'Microsoft 365 did not return an email address for this account.',
  failed: 'Could not complete Microsoft 365 sign-in. Please try again.',
};

const MicrosoftIcon = () => (
  <svg viewBox="0 0 21 21" className="size-5 shrink-0" aria-hidden="true">
    <rect x="1" y="1" width="9" height="9" fill="#F25022" />
    <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
    <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
    <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
  </svg>
);

export function Login() {
  const me = useMe();
  const pwa = useInstallPrompt();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeReturnPath(params.get('next'));
  const msError = params.get('msError');
  const [role, setRole] = useState<Role>(next.startsWith('/caterer') ? 'caterer' : next.startsWith('/admin') ? 'super_admin' : 'employee');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [captchaText, setCaptchaText] = useState('');
  const [show, setShow] = useState(false);
  const { busy, error, run } = useAction();
  const captcha = useQuery({
    queryKey: ['captcha'], queryFn: () => api<{ id: string; svg: string }>('/auth/captcha'),
    staleTime: Infinity, gcTime: 0, refetchOnReconnect: false, refetchInterval: false,
  });
  const providers = useQuery({
    queryKey: ['authProviders'],
    queryFn: () => api<{ microsoft: boolean }>('/auth/providers'),
    staleTime: 5 * 60_000,
    refetchInterval: false,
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

  const microsoftUrl = `/api/auth/microsoft?next=${encodeURIComponent(next)}`;

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <DayLine />
      <main className="login-stage flex flex-1 items-start justify-center px-4 py-8 sm:items-center">
        <form onSubmit={submit} className="login-card w-full max-w-sm space-y-5 sm:max-w-md">
          <div className="metro-mobile space-y-2 rounded-2xl p-3 text-white lg:hidden">
            <div className="flex items-center gap-3">
              <img src="/logo.png" alt="MMRC" className="size-12 rounded-xl bg-white p-1" />
              <p className="text-2xl font-extrabold tracking-tight">MMRC Café</p>
            </div>
            <DayStrip />
          </div>
          <h1 className="text-2xl font-bold tracking-tight lg:text-3xl">Log In</h1>
          <Choice label="Log In as" options={ROLES} value={role} onChange={(id) => setRole(id)} />
          {role === 'employee' && (
            <div className="space-y-3">
              <a
                href={microsoftUrl}
                aria-disabled={providers.data?.microsoft === false}
                onClick={(event) => {
                  if (providers.data?.microsoft === false) {
                    event.preventDefault();
                    navigate(`/login?msError=not_configured${next !== '/' ? `&next=${encodeURIComponent(next)}` : ''}`, { replace: true });
                  }
                }}
                className="flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-line bg-white px-4 font-semibold text-ink transition-colors hover:bg-ground aria-disabled:opacity-70"
              >
                <MicrosoftIcon />
                Sign In with Microsoft 365
              </a>
              {msError && <Notice tone="due">{MS_ERRORS[msError] ?? MS_ERRORS.failed}</Notice>}
              <div className="flex items-center gap-3 text-xs font-semibold tracking-wide text-muted uppercase">
                <span className="h-px flex-1 bg-line" aria-hidden />
                <span>or use password</span>
                <span className="h-px flex-1 bg-line" aria-hidden />
              </div>
            </div>
          )}
          <Field label="Username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} error={error?.fields.username} required />
          <div className="relative">
            <Field label="Password" type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={error?.fields.password} required className="[&_input]:pr-12" />
            <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide Password' : 'Show Password'} className="absolute top-[26px] right-0 flex size-11 items-center justify-center text-muted hover:text-ink">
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
          <Button type="submit" busy={busy} wide className="min-h-12 text-base">Log In</Button>
          {pwa.canPrompt && (
            <Button kind="plain" wide onClick={() => void pwa.install()}>
              <Download className="size-4" aria-hidden /> Install MMRC Café App
            </Button>
          )}
          <p className="text-center text-sm text-muted">Forgot your password? Ask HR to reset it.</p>
        </form>
      </main>
    </div>
  );
}
