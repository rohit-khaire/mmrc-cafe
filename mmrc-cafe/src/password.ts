import { Router } from 'express';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { pool, tx } from './db';
import { HttpError, hashOpts, requireAuth, requireRole, startSession } from './auth';
import { period } from './wallet';

export const passwordRoutes = Router();
const userIdRule = z.string().trim().toLowerCase().min(3).max(50);

passwordRoutes.post('/auth/login', async (req, res) => {
  const b = z.object({ userId: userIdRule, password: z.string().min(1).max(100) }).parse(req.body);
  // count the try first, in one statement, so parallel guesses cannot beat the 5-try lock
  const u = (await pool.query(
    `UPDATE users SET pw_fails = CASE WHEN pw_locked_until IS NULL THEN pw_fails + 1 ELSE 1 END,
       pw_locked_until = CASE WHEN pw_locked_until IS NULL AND pw_fails >= 4 THEN now() + interval '15 minutes' END
     WHERE username = $1 AND password_hash IS NOT NULL AND status = 'ACTIVE'
       AND (pw_locked_until IS NULL OR pw_locked_until < now())
     RETURNING id, password_hash`, [b.userId])).rows[0];
  // the slow password check holds no database connection
  if (!u || !(await argon2.verify(u.password_hash, b.password, hashOpts))) throw new HttpError(401, 'WRONG_LOGIN');
  await pool.query('UPDATE users SET pw_fails = 0, pw_locked_until = NULL WHERE id = $1', [u.id]);
  await startSession(res, u.id, req.get('user-agent') ?? '');
  res.json({ ok: true });
});

passwordRoutes.post('/api/change-password', requireAuth, async (req, res) => {
  if (!res.locals.user.mustChange) throw new HttpError(403, 'FORBIDDEN');
  const b = z.object({ password: z.string().min(8).max(100) }).parse(req.body);
  await pool.query('UPDATE users SET password_hash = $2, must_change = false WHERE id = $1',
    [res.locals.user.id, await argon2.hash(b.password, hashOpts)]);
  res.json({ ok: true });
});

passwordRoutes.post('/api/admin/employees', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1), userId: userIdRule, sodexo: z.literal('on').optional() }).parse(req.body);
  const password = randomBytes(6).toString('hex');
  const hash = await argon2.hash(password, hashOpts);
  await tx(async (db) => {
    const id = (await db.query(
      `INSERT INTO users (account_type, name, emp_code, username, password_hash, must_change)
       VALUES ('LOCAL', $1, $2, $2, $3, true) RETURNING id`, [b.name, b.userId, hash])).rows[0].id;
    await db.query(`INSERT INTO user_roles VALUES ($1, 'EMPLOYEE')`, [id]);
    if (b.sodexo) await db.query(`INSERT INTO employee_plans
      SELECT $1::bigint, ${period}, id FROM plans WHERE name = 'Sodexo / Pluxee'`, [id]);
    await db.query(`INSERT INTO audit_log (actor_id, action, entity, entity_id) VALUES ($1, 'CREATE_EMPLOYEE', 'user', $2)`,
      [res.locals.user.id, id]);
  });
  res.status(201).json({ password });
});
