import { Router } from 'express';
import { pool } from './db';
import { requireAuth, requireRole } from './auth';

export const period = `to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')`;

// Safe to run any number of times: one wallet per person, category and month.
export async function ensureWallets(userId: string | null = null) {
  await pool.query(`
    WITH m AS (SELECT ${period} AS p), made AS (
      INSERT INTO wallets (user_id, category, period, allocated_paise, balance_paise)
      SELECT u.id, a.category, m.p, a.amount_paise, a.amount_paise
      FROM m CROSS JOIN users u
      JOIN user_roles r ON r.user_id = u.id AND r.role = 'EMPLOYEE'
      CROSS JOIN LATERAL (
        SELECT DISTINCT ON (category) category, amount_paise FROM plan_amounts
        WHERE from_period <= m.p AND plan_id = coalesce(
          (SELECT plan_id FROM employee_plans e WHERE e.user_id = u.id AND e.from_period <= m.p
           ORDER BY e.from_period DESC LIMIT 1),
          (SELECT id FROM plans WHERE name = 'Standard'))
        ORDER BY category, from_period DESC) a
      WHERE u.status = 'ACTIVE' AND ($1::bigint IS NULL OR u.id = $1) AND a.amount_paise > 0
      ON CONFLICT (user_id, period, category) DO NOTHING
      RETURNING id, allocated_paise)
    INSERT INTO ledger (wallet_id, entry_type, amount_paise, balance_after_paise)
    SELECT id, 'ALLOCATION', allocated_paise, allocated_paise FROM made`, [userId]);
}

export const walletRoutes = Router();
walletRoutes.get('/api/wallets', requireAuth, requireRole('EMPLOYEE'), async (_req, res) => {
  const id = res.locals.user.id;
  await ensureWallets(id);
  res.json((await pool.query(`SELECT category, balance_paise - reserved_paise AS available
    FROM wallets WHERE user_id = $1 AND period = ${period} ORDER BY category DESC`, [id])).rows);
});
