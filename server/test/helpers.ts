import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Express } from 'express';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/app.ts';
import { createSession } from '../src/auth/sessions.ts';
import { loadConfig } from '../src/config.ts';
import { createPool } from '../src/db.ts';
import type { Deps } from '../src/deps.ts';
import { EventHub } from '../src/events.ts';
import { migrate } from '../src/migrate.ts';

export const ADMIN_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://mmrc:mmrc_dev_only@127.0.0.1:5433/postgres';

export interface TestDb {
  pool: pg.Pool;
  /** Empties every table, including the append-only ones. Test databases only. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

/**
 * A migrated database that belongs to one test file only. With `before003`, it is first built as it
 * was before migration 003, so those people go through the upgrade.
 */
export async function testDb(before003?: (pool: pg.Pool) => Promise<void>): Promise<TestDb> {
  const name = `mmrc_test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const pool = createPool(url.toString());
  if (before003) {
    await pool.query(`CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    for (const file of ['001_init.sql', '002_pending_request_reminders.sql']) {
      await pool.query(await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
      await pool.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    }
    await before003(pool);
  }
  await migrate(pool);

  return {
    pool,
    async reset() {
      const { rows } = await pool.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`,
      );
      const client = await pool.connect();
      try {
        // Switches off triggers for this connection, so the append-only guard allows the clean-up.
        await client.query(`SET session_replication_role = replica`);
        await client.query(`TRUNCATE ${rows.map((r) => r.tablename).join(', ')} RESTART IDENTITY CASCADE`);
        await client.query(`SET session_replication_role = DEFAULT`);
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
      const c = new pg.Client({ connectionString: ADMIN_URL });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}

export interface TestClock {
  now(): Date;
  set(iso: string): void;
}

export function testClock(iso: string): TestClock {
  let current = new Date(iso);
  return {
    now: () => new Date(current),
    set: (next) => {
      current = new Date(next);
    },
  };
}

export async function makeEmployee(
  pool: pg.Pool,
  options: { username?: string; name?: string; sodexo?: boolean; email?: string | null; month?: string; department?: string } = {},
): Promise<number> {
  const username = options.username ?? `emp_${randomUUID().slice(0, 12)}`;
  const { rows } = await pool.query(
    `WITH u AS (INSERT INTO users (role, username, password_hash) VALUES ('employee', $1, 'x') RETURNING id),
          e AS (INSERT INTO employees (user_id, name, designation, department, email, is_sodexo)
                SELECT id, $2, 'Manager', $3, $4, $5 FROM u)
     SELECT id FROM u`,
    [username, options.name ?? 'Asha Patil', options.department ?? 'Finance', options.email ?? null, options.sodexo ?? false],
  );
  const id = rows[0].id as number;
  await pool.query(`INSERT INTO employee_accounts (employee_id, wallet_month) VALUES ($1, $2)`, [id, options.month ?? '2027-01-01']);
  return id;
}

export async function makeCaterer(pool: pg.Pool, name = 'Metro Foods'): Promise<number> {
  const { rows } = await pool.query(
    `WITH u AS (INSERT INTO users (role, username, password_hash) VALUES ('caterer', $1, 'x') RETURNING id),
          c AS (INSERT INTO caterers (user_id, business_name, qr_token) SELECT id, $2, $3 FROM u)
     SELECT id FROM u`,
    [`cat_${randomUUID().slice(0, 12)}`, name, randomUUID()],
  );
  return rows[0].id as number;
}

export async function balances(pool: pg.Pool, employeeId: number) {
  const { rows } = await pool.query(
    `SELECT food_paise AS food, tea_paise AS tea,
            (SELECT coalesce(sum(balance_paise), 0) FROM outstanding_balances o WHERE o.employee_id = a.employee_id) AS outstanding
       FROM employee_accounts a WHERE employee_id = $1`,
    [employeeId],
  );
  return rows[0] as { food: number; tea: number; outstanding: number };
}

// ---------------------------------------------------------------- the app under test

export interface TestApp {
  db: TestDb;
  deps: Deps;
  clock: TestClock;
  app: Express;
  /** Emails handed to the mail server. Set `mailFails` to make sending fail. */
  sent: { to: string; subject: string; text: string }[];
  mail: { fails: boolean };
  /** Calls the API as this user, or as nobody. */
  as(userId: number | null): Promise<ApiClient>;
}
export type ApiClient = Record<'get' | 'post' | 'put' | 'patch' | 'delete', (path: string, body?: object) => request.Test> & { cookie: string };

export async function testApp(
  iso = '2027-01-15T06:00:00Z', publicUrl = 'https://cafe.example', before003?: (pool: pg.Pool) => Promise<void>,
): Promise<TestApp> {
  const db = await testDb(before003);
  const clock = testClock(iso);
  const sent: TestApp['sent'] = [];
  const mail = { fails: false };
  const deps: Deps = {
    pool: db.pool,
    clock,
    events: new EventHub(),
    microsoft: null,
    config: { ...loadConfig({}), publicUrl },
    mailer: {
      async send(message) {
        if (mail.fails) throw new Error('mail server is down');
        sent.push(message);
      },
    },
  };
  const app = createApp(deps);
  return {
    db, deps, clock, app, sent, mail,
    async as(userId) {
      const cookie = userId === null ? '' : `mmrc_session=${await createSession(db.pool, userId, clock.now())}`;
      return apiClient(app, cookie);
    },
  };
}

export function apiClient(app: Express, cookie: string): ApiClient {
  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete') => (path: string, body?: object) => {
    const req = request(app)[method](`/api${path}`).set('X-Requested-With', 'mmrc-cafe');
    if (cookie) req.set('Cookie', cookie);
    return method === 'get' ? req : req.send(body ?? {});
  };
  return { cookie, get: call('get'), post: call('post'), put: call('put'), patch: call('patch'), delete: call('delete') };
}

export async function makeAdmin(pool: pg.Pool): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO users (role, username, password_hash) VALUES ('super_admin', $1, 'x') RETURNING id`,
    [`hr_${randomUUID().slice(0, 12)}`],
  );
  return rows[0].id as number;
}

export type MenuSpec = { name: string; category: 'food' | 'tea'; price: number; meal?: string };

/** Puts items on the master menu and opens today's café. Returns today's-menu ids by item name. */
export async function openCafe(t: TestApp, catererId: number, items: MenuSpec[]): Promise<Record<string, number>> {
  for (const item of items) {
    await t.db.pool.query(
      `INSERT INTO menu_items (caterer_id, name, category, price_paise) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [catererId, item.name, item.category, item.price],
    );
  }
  const { rows } = await t.db.pool.query(`SELECT id, name FROM menu_items WHERE caterer_id = $1`, [catererId]);
  const idOf = (name: string) => rows.find((row) => row.name === name).id as number;
  const caterer = await t.as(catererId);
  const res = await caterer.put('/caterer/today', {
    open: true,
    items: items.map((item) => ({ itemId: idOf(item.name), meal: item.meal ?? (item.category === 'tea' ? 'all_day' : 'breakfast') })),
  });
  if (res.status !== 200) throw new Error(JSON.stringify(res.body));
  return Object.fromEntries(res.body.items.map((item: { name: string; id: number }) => [item.name, item.id]));
}
