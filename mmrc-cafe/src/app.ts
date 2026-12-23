import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z, ZodError } from 'zod';
import { pool, tx } from './db';
import { HttpError, isDev, requireAuth, requireRole, startSession, hashOpts } from './auth';
import { passwordRoutes } from './password';
import { walletRoutes } from './wallet';
import { menuRoutes } from './menu';
import { payRoutes } from './pay';

if (!process.env.HASH_SECRET) throw new Error('HASH_SECRET is missing');
const secret = Buffer.from(process.env.HASH_SECRET);

export const app = express();
app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: isDev ? null : [] } } }), express.json({ limit: '10kb' }), cookieParser(), express.static('client/dist'));
app.get('/health', async (_req, res) => { await pool.query('SELECT 1'); res.json({ ok: true }); });
app.use((req, _res, next) => { // CSRF: other sites cannot send this header
  if (req.method !== 'GET' && req.get('x-requested-with') !== 'mmrc-cafe') throw new HttpError(403, 'CSRF');
  next();
});
app.use('/auth', rateLimit({ windowMs: 60_000, limit: 100, skipSuccessfulRequests: true }));

if (isDev && process.env.ENABLE_TEST_LOGIN === 'true') {
  app.post('/auth/test-login', async (req, res) => {
    const { email } = z.object({ email: z.string().min(3) }).parse(req.body);
    const u = (await pool.query(`SELECT id FROM users WHERE email = $1 AND account_type = 'M365'`, [email])).rows[0];
    if (!u) throw new HttpError(403, 'NOT_REGISTERED');
    await startSession(res, u.id, req.get('user-agent') ?? '');
    res.json({ ok: true });
  });
}

app.post('/auth/activate', async (req, res) => {
  const b = z.object({ empCode: z.string().min(1), code: z.string().min(1), pin: z.string().regex(/^\d{4}$/) }).parse(req.body);
  const userId = await tx(async (db) => {
    const c = (await db.query(
      `SELECT a.id, a.code_hash, a.user_id FROM activation_codes a JOIN users u ON u.id = a.user_id
       WHERE u.emp_code = $1 AND u.status = 'ACTIVE' AND a.used_at IS NULL
         AND a.expires_at > now() AND a.attempts < 5
       ORDER BY a.id DESC LIMIT 1 FOR UPDATE OF a`, [b.empCode])).rows[0];
    if (!c) return null;
    if (!(await argon2.verify(c.code_hash, b.code.toUpperCase(), { secret }))) {
      await db.query('UPDATE activation_codes SET attempts = attempts + 1 WHERE id = $1', [c.id]);
      return null; // commit, so the wrong try is counted
    }
    await db.query('UPDATE activation_codes SET used_at = now() WHERE id = $1', [c.id]);
    await db.query('UPDATE users SET pin_hash = $2, pin_fails = 0, pin_locked_until = NULL WHERE id = $1',
      [c.user_id, await argon2.hash(b.pin, hashOpts)]);
    return c.user_id as string;
  });
  if (!userId) throw new HttpError(400, 'BAD_OR_EXPIRED_CODE');
  await startSession(res, userId, req.get('user-agent') ?? '');
  res.json({ ok: true });
});

app.post('/auth/logout', requireAuth, async (req, res) => {
  await pool.query(`UPDATE sessions SET revoked_at = now(), revoked_reason = 'LOGOUT' WHERE id = $1`, [req.cookies.sid]);
  res.clearCookie('sid').json({ ok: true });
});
app.get('/api/me', requireAuth, (_req, res) => { res.json(res.locals.user); });

const admin = express.Router();
admin.use(requireAuth, requireRole('ADMIN'));
const audit = (db: PoolClient, actor: string, action: string, id: string) =>
  db.query(`INSERT INTO audit_log (actor_id, action, entity, entity_id) VALUES ($1, $2, 'user', $3)`, [actor, action, id]);

async function issueCode(db: PoolClient, userId: string, adminId: string) {
  const code = randomBytes(4).toString('hex').toUpperCase();
  await db.query('UPDATE activation_codes SET expires_at = now() WHERE user_id = $1 AND used_at IS NULL', [userId]);
  await db.query(`UPDATE sessions SET revoked_at = now(), revoked_reason = 'NEW_CODE'
                  WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
  await db.query(`INSERT INTO activation_codes (user_id, code_hash, expires_at, created_by)
                  VALUES ($1, $2, now() + interval '48 hours', $3)`,
    [userId, await argon2.hash(code, hashOpts), adminId]);
  await audit(db, adminId, 'ISSUE_CODE', userId);
  return code;
}

admin.post('/staff', async (req, res) => {
  const b = z.object({ name: z.string().min(1), empCode: z.string().min(1), mobile: z.string().optional(), worksFor: z.string().min(1) }).parse(req.body);
  const out = await tx(async (db) => {
    const id = (await db.query(
      `INSERT INTO users (account_type, name, emp_code, mobile, works_for)
       VALUES ('LOCAL', $1, $2, $3, $4) RETURNING id`, [b.name, b.empCode, b.mobile, b.worksFor])).rows[0].id;
    await db.query(`INSERT INTO user_roles VALUES ($1, 'EMPLOYEE')`, [id]);
    await audit(db, res.locals.user.id, 'CREATE_STAFF', id);
    return { id, code: await issueCode(db, id, res.locals.user.id) };
  });
  res.status(201).json(out);
});

admin.post('/staff/:id/activation', async (req, res) => {
  const id = z.string().regex(/^\d+$/).parse(req.params.id);
  const code = await tx(async (db) => {
    const u = await db.query(`SELECT 1 FROM users WHERE id = $1 AND account_type = 'LOCAL' AND status = 'ACTIVE' FOR UPDATE`, [id]);
    if (!u.rowCount) throw new HttpError(404, 'NOT_FOUND');
    return issueCode(db, id, res.locals.user.id);
  });
  res.status(201).json({ code });
});
app.use(passwordRoutes);
app.use(walletRoutes);
app.use(menuRoutes);
app.use(payRoutes);
app.use('/api/admin', admin);

const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) { res.status(err.status).json({ error: err.code }); return; }
  if (err instanceof ZodError) { res.status(400).json({ error: 'BAD_INPUT' }); return; }
  if (err.code === '23505') { res.status(409).json({ error: 'ALREADY_EXISTS' }); return; }
  console.error(err);
  res.status(500).json({ error: 'SERVER_ERROR' });
};
app.use(onError);
