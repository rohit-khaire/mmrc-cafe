import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { sendDueEmails } from '../src/jobs/mailer.ts';
import { refillDueAccounts, tick } from '../src/jobs/loop.ts';
import { balances, makeEmployee, testApp, type TestApp } from './helpers.ts';

let t: TestApp;
beforeAll(async () => void (t = await testApp()));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.clock.set('2027-01-15T06:00:00Z');
  t.sent.length = 0;
  t.mail.fails = false;
});

const queue = () =>
  t.db.pool.query(`INSERT INTO email_outbox (to_email, subject, body, next_attempt_at, created_at) VALUES ('a@example.com', 'Hi', 'Text', $1, $1)`, [t.clock.now()]);

test('on the 1st everyone is refilled once, however often the job runs', async () => {
  const ids = await Promise.all([makeEmployee(t.db.pool), makeEmployee(t.db.pool, { sodexo: true }), makeEmployee(t.db.pool)]);
  await refillDueAccounts(t.deps);
  t.clock.set('2027-01-31T18:30:00Z');
  await Promise.all([refillDueAccounts(t.deps), refillDueAccounts(t.deps)]);
  await refillDueAccounts(t.deps);
  expect(await balances(t.db.pool, ids[0]!)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });
  expect(await balances(t.db.pool, ids[1]!)).toEqual({ food: 0, tea: 60000, outstanding: 0 });
  const { rows } = await t.db.pool.query(`SELECT type, count(*) AS n FROM transactions GROUP BY type ORDER BY type`);
  expect(rows).toEqual([{ type: 'allowance', n: 6 }, { type: 'lapse', n: 3 }]);
});

test('an email that fails is tried again later, and sent once', async () => {
  await queue();
  t.mail.fails = true;
  await sendDueEmails(t.deps);
  await sendDueEmails(t.deps); // too soon for another try
  expect((await t.db.pool.query(`SELECT status, attempts, last_error FROM email_outbox`)).rows).toEqual([
    { status: 'pending', attempts: 1, last_error: 'mail server is down' },
  ]);
  t.mail.fails = false;
  t.clock.set('2027-01-15T07:00:00Z');
  await Promise.all([sendDueEmails(t.deps), sendDueEmails(t.deps)]);
  expect(t.sent).toEqual([{ to: 'a@example.com', subject: 'Hi', text: 'Text' }]);
});

test('a mail server that is down is tried once per run, so it cannot hold up the next debits', async () => {
  await queue();
  await queue();
  await queue();
  t.mail.fails = true;
  await sendDueEmails(t.deps);
  expect((await t.db.pool.query(`SELECT sum(attempts) AS n FROM email_outbox`)).rows[0].n).toBe(1);
  t.mail.fails = false;
  await sendDueEmails(t.deps); // the other two don't wait for the failed one
  expect(t.sent).toHaveLength(2);
});

test('one tick refills, checks balances once a day and clears old logins', async () => {
  const id = await makeEmployee(t.db.pool);
  await t.as(id);
  await t.db.pool.query(`INSERT INTO captchas VALUES (gen_random_uuid(), 'abc', '2027-01-15T05:00:00Z')`);
  await tick(t.deps);
  await tick(t.deps);
  expect((await balances(t.db.pool, id)).food).toBe(100000);
  expect((await t.db.pool.query(`SELECT mismatches FROM balance_checks`)).rows).toEqual([{ mismatches: 0 }]);
  expect((await t.db.pool.query(`SELECT 1 FROM captchas`)).rowCount).toBe(0);
  expect((await t.db.pool.query(`SELECT 1 FROM sessions`)).rowCount).toBe(1);
  t.clock.set('2027-02-20T06:00:00Z');
  await tick(t.deps);
  expect((await t.db.pool.query(`SELECT 1 FROM sessions`)).rowCount).toBe(0);
});
