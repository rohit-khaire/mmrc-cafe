import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Role } from '@mmrc/shared';
import { routes } from '../src/app.ts';
import { makeAdmin, makeCaterer, makeEmployee, testApp, type ApiClient, type TestApp } from './helpers.ts';

let t: TestApp;
let nobody: ApiClient;
const users = {} as Record<Role, ApiClient>;
beforeAll(async () => {
  t = await testApp();
  nobody = await t.as(null);
  users.employee = await t.as(await makeEmployee(t.db.pool));
  users.caterer = await t.as(await makeCaterer(t.db.pool));
  users.super_admin = await t.as(await makeAdmin(t.db.pool));
});
afterAll(() => t.db.close());

const guarded = routes.filter((route) => route.access !== 'public');
const address = (path: string) => path.replaceAll(/:\w+/g, '1');

test('only login pages and the health check are public', () => {
  expect(routes.filter((route) => route.access === 'public').map((route) => route.path)).toEqual(['/auth/captcha', '/auth/login', '/auth/me',
    '/auth/options', '/auth/microsoft/start', '/auth/microsoft/callback', '/auth/microsoft/demo', '/health']);
});

test('the health check says only whether the app and database work', async () => {
  const res = await nobody.get('/health');
  expect([res.status, res.body]).toEqual([200, { ok: true }]);
});

test('each address matches the role in its name', () => {
  for (const { path, access } of guarded) {
    const area = path.split('/')[1]!;
    const owner = { admin: 'super_admin', caterer: 'caterer', employee: 'employee' }[area] ?? 'signed_in';
    expect(access, path).toBe(owner);
  }
});

test.each(guarded.map((route) => [route.method, route.path, route.access] as const))('%s %s refuses strangers and other roles', async (method, path, access) => {
  const res = await nobody[method](address(path));
  expect([res.status, res.body.code]).toEqual([401, 'SIGNED_OUT']);
  if (access === 'signed_in') return;
  for (const role of Object.keys(users) as Role[]) {
    if (role === access) continue;
    const other = await users[role][method](address(path));
    expect([other.status, other.body.code], role).toEqual([403, 'NOT_ALLOWED']);
  }
});
