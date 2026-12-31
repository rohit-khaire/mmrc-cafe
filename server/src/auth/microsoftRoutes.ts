import { randomBytes } from 'node:crypto';
import { parseCookie, stringifySetCookie } from 'cookie';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { safeReturnPath } from '@mmrc/shared';
import { withTx, type Tx } from '../db.ts';
import type { Deps } from '../deps.ts';
import { notFound } from '../errors.ts';
import { readQuery, type Route } from '../http.ts';
import type { MicrosoftPerson, MicrosoftSignIn } from './microsoft.ts';
import { createSession, SESSION_LIFE } from './sessions.ts';
import { setSessionCookie } from './routes.ts';

const COOKIE = 'mmrc_microsoft';
const HOME = { employee: '/', super_admin: '/admin' };
const THIS_COMPUTER = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Caterers are outside vendors with no MMRC Microsoft account, so they aren't offered here.
const role = z.enum(['employee', 'super_admin']);
const startQuery = z.object({ role: role.catch('employee'), next: z.string().max(500).catch('/') });
const flowSchema = z.object({ state: z.string(), nonce: z.string(), verifier: z.string(), role, next: z.string() });
type Flow = z.infer<typeof flowSchema>;

const random = () => randomBytes(32).toString('base64url');

/** Null when switched off. The demo answers only this computer. */
function provider(deps: Deps, req: Request): MicrosoftSignIn | null {
  if (deps.microsoft?.demo && !THIS_COMPUTER.has(req.socket.remoteAddress ?? '')) return null;
  return deps.microsoft;
}

function required(deps: Deps, req: Request): MicrosoftSignIn {
  const found = provider(deps, req);
  if (!found) throw notFound('Microsoft sign-in');
  return found;
}

/** Remembers this attempt in the browser that started it, so nobody else's answer can be slipped in. */
function keepFlow(deps: Deps, res: Response, value: string, maxAge: number): void {
  res.append('Set-Cookie', stringifySetCookie({
    name: COOKIE, value, httpOnly: true, sameSite: 'lax', path: '/api/auth/microsoft',
    secure: deps.config.publicUrl.startsWith('https:'), maxAge,
  }));
}

function readFlow(req: Request): Flow | null {
  try {
    return flowSchema.parse(JSON.parse(parseCookie(req.headers.cookie ?? '')[COOKIE] ?? ''));
  } catch {
    return null;
  }
}

/** Back to the login page with a reason. `next` is kept so a password login still lands in the right place. */
function loginPage(reason: string, flow: Flow | null): string {
  const next = !flow ? '/' : flow.role === 'super_admin' && flow.next === '/' ? '/admin' : flow.next;
  return `/login?sso=${reason}${next === '/' ? '' : `&next=${encodeURIComponent(next)}`}`;
}

/**
 * The login this Microsoft account opens, or why it opens none. The first time, it is found by email
 * and linked. After that the permanent ID decides, so an email given to someone else opens nothing.
 */
async function matchUser(tx: Tx, userRole: Flow['role'], person: MicrosoftPerson): Promise<number | 'no_account' | 'other_account'> {
  type Row = { id: number; is_active: boolean; microsoft_id: string | null };
  const select = `SELECT id, is_active, microsoft_id FROM users WHERE role = $1 AND`;
  if (person.id) {
    const { rows } = await tx.query<Row>(`${select} microsoft_id = $2`, [userRole, person.id]);
    if (rows[0]) return rows[0].is_active ? rows[0].id : 'no_account';
  }
  for (const email of person.emails) {
    const { rows } = await tx.query<Row>(
      `${select} lower(email) = lower($2) ORDER BY is_active DESC, id LIMIT 1 FOR NO KEY UPDATE`, [userRole, email]);
    const user = rows[0];
    if (!user) continue;
    if (!user.is_active) return 'no_account';
    if (person.id) {
      if (user.microsoft_id) return 'other_account';
      await tx.query(`UPDATE users SET microsoft_id = $2 WHERE id = $1`, [user.id, person.id]);
    }
    return user.id;
  }
  return 'no_account';
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function demoPage(state: string, userRole: Flow['role'], accounts: { name: string; email: string }[]): string {
  const hidden = `<input type="hidden" name="state" value="${escapeHtml(state)}">`;
  const list = accounts.map(({ name, email }) =>
    `<button name="code" value="${escapeHtml(email)}"><b>${escapeHtml(name)}</b><br>${escapeHtml(email)}</button>`).join('');
  const empty = userRole === 'super_admin'
    ? 'The Super Admin has no email yet. Log in with the password and add one.'
    : 'No employees yet. Log in as Super Admin with the password and add one.';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Demo sign-in</title><style>
body{font:16px system-ui,sans-serif;background:#f3f7f8;color:#1a1f36;margin:0;padding:24px 16px}
main{max-width:360px;margin:auto;background:#fff;border:1px solid #dbe3e8;border-radius:16px;padding:20px}
p.warn{background:#fdf2dd;color:#8a5300;border-radius:10px;padding:10px;font-size:14px}
button,input{box-sizing:border-box;width:100%;font:inherit;border:1px solid #dbe3e8;border-radius:10px;padding:10px 12px;margin-top:8px;background:#fff;color:inherit;text-align:left}
button{cursor:pointer}a{color:#04717f}
</style></head><body><main>
<p class="warn"><b>Demo only.</b> This is not Microsoft and asks for no password.</p>
<h1>Pick an account</h1>
<form action="/api/auth/microsoft/callback">${hidden}${list || `<p>${empty}</p>`}</form>
<form action="/api/auth/microsoft/callback">${hidden}
<input name="code" type="email" placeholder="Or type another email" aria-label="Another email" required><button>Continue</button></form>
<p><a href="/api/auth/microsoft/callback?error=access_denied&amp;state=${escapeHtml(encodeURIComponent(state))}">Cancel</a></p>
</main></body></html>`;
}

export const microsoftRoutes: Route[] = [
  {
    // What the login page should offer.
    method: 'get', path: '/auth/options', access: 'public',
    run: ({ deps, req }) => {
      const found = provider(deps, req);
      return { microsoft: found && { demo: found.demo } };
    },
  },
  {
    method: 'get', path: '/auth/microsoft/start', access: 'public',
    async run(ctx) {
      const { deps, req, res } = ctx;
      const microsoft = required(deps, req);
      const query = readQuery(ctx, startQuery);
      const flow: Flow = { state: random(), nonce: random(), verifier: random(), role: query.role, next: safeReturnPath(query.next) };
      let url: string;
      try {
        url = await microsoft.startUrl(flow, flow.role === 'super_admin');
      } catch (error) {
        console.error('Microsoft sign-in could not start:', error);
        return res.redirect(loginPage('failed', flow));
      }
      keepFlow(deps, res, JSON.stringify(flow), 10 * 60);
      res.redirect(url);
    },
  },
  {
    // Microsoft sends the browser back here. Every outcome is a redirect, never a page of raw error text.
    method: 'get', path: '/auth/microsoft/callback', access: 'public',
    async run({ deps, req, res, now }) {
      const microsoft = required(deps, req);
      const flow = readFlow(req);
      keepFlow(deps, res, '', 0);
      if (!flow || req.query.state !== flow.state) return res.redirect(loginPage('failed', flow));
      if (req.query.error) {
        console.warn('Microsoft sign-in was refused:', req.query.error, req.query.error_description ?? '');
        return res.redirect(loginPage(req.query.error === 'access_denied' ? 'cancelled' : 'failed', flow));
      }
      try {
        const person = await microsoft.finish(new URL(req.originalUrl, deps.config.publicUrl), flow);
        const match = await withTx(deps.pool, (tx) => matchUser(tx, flow.role, person));
        if (typeof match === 'string') {
          console.warn(`Microsoft sign-in ${match}: ${person.emails.join(', ')} (${flow.role})`);
          return res.redirect(loginPage(match, flow));
        }
        setSessionCookie(deps, res, await createSession(deps.pool, match, now), SESSION_LIFE.employee);
        res.redirect(flow.next === '/' ? HOME[flow.role] : flow.next);
      } catch (error) {
        console.error('Microsoft sign-in failed:', error);
        res.redirect(loginPage('failed', flow));
      }
    },
  },
  {
    // Stands in for Microsoft's account picker in the demo.
    method: 'get', path: '/auth/microsoft/demo', access: 'public',
    async run({ deps, req, res }) {
      const flow = readFlow(req);
      if (!required(deps, req).demo) throw notFound('Page');
      if (!flow) return res.redirect(loginPage('failed', null));
      const { rows } = await deps.pool.query<{ name: string; email: string }>(
        `SELECT coalesce(e.name, 'HR') AS name, u.email FROM users u LEFT JOIN employees e ON e.user_id = u.id
          WHERE u.role = $1 AND u.is_active AND u.email IS NOT NULL ORDER BY lower(coalesce(e.name, 'HR')) LIMIT 8`, [flow.role]);
      res.type('html').send(demoPage(flow.state, flow.role, rows));
    },
  },
];
