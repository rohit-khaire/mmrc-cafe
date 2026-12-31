import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createPool, type Pool } from '../src/db.ts';
import { migrate } from '../src/migrate.ts';
import { ADMIN_URL } from './helpers.ts';

// Upgrades a database that already has people in it, as the office's database will.
const name = `mmrc_test_${randomUUID().replaceAll('-', '')}`;
let pool: Pool;

async function asAdmin(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: ADMIN_URL });
  await client.connect();
  await client.query(sql);
  await client.end();
}

beforeAll(async () => {
  await asAdmin(`CREATE DATABASE ${name}`);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  pool = createPool(url.toString());
  await pool.query(`CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  for (const file of ['001_init.sql', '002_pending_request_reminders.sql']) {
    await pool.query(await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
    await pool.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
  }
});
afterAll(async () => {
  await pool.end();
  await asAdmin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
});

async function user(role: 'employee' | 'caterer' | 'super_admin', username: string, email: string | null = null): Promise<void> {
  const { rows } = await pool.query(`INSERT INTO users (role, username, password_hash) VALUES ($1, $2, 'x') RETURNING id`, [role, username]);
  if (role === 'employee') await pool.query(`INSERT INTO employees (user_id, name, email) VALUES ($1, $2, $3)`, [rows[0].id, username, email]);
  if (role === 'caterer') {
    await pool.query(`INSERT INTO caterers (user_id, business_name, email, qr_token) VALUES ($1, $2, $3, $2)`, [rows[0].id, username, email]);
  }
}

test('003 copies each address used once onto the login, and leaves out every shared one', async () => {
  await user('super_admin', 'admin');
  await user('employee', 'asha', 'asha@example.com');
  await user('employee', 'ravi', 'shared@example.com');
  await user('employee', 'meena', 'SHARED@example.com');
  await user('employee', 'john', 'canteen@example.com');
  await user('caterer', 'canteen', 'Canteen@example.com');
  await user('caterer', 'metro', 'Metro@example.com');
  await user('employee', 'peon');
  await user('employee', 'blank', '');

  await migrate(pool);
  await migrate(pool); // a second start changes nothing

  const { rows } = await pool.query(`SELECT username, email FROM users WHERE email IS NOT NULL ORDER BY username`);
  expect(rows).toEqual([{ username: 'asha', email: 'asha@example.com' }, { username: 'metro', email: 'Metro@example.com' }]);
  // Nothing already on file is changed.
  expect((await pool.query(`SELECT count(*) AS n FROM employees WHERE lower(email) = 'shared@example.com'`)).rows[0].n).toBe(2);

  await expect(pool.query(`UPDATE users SET email = 'ASHA@example.com' WHERE username = 'ravi'`)).rejects.toMatchObject({ code: '23505' });
  await pool.query(`UPDATE users SET email = 'asha@example.com' WHERE role = 'super_admin'`);
});
