import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { demoSignIn, microsoftSignIn } from '../src/auth/microsoft.ts';
import { loadConfig } from '../src/config.ts';
import { apiClient, makeAdmin, makeCaterer, makeEmployee, testApp, type TestApp } from './helpers.ts';

const TENANT = '11111111-2222-3333-4444-555555555555';
const CLIENT = 'mmrc-cafe-client';
const ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;
const REDIRECT = 'https://cafe.example/api/auth/microsoft/callback';

// ---------------------------------------------------------------- a stand-in for Microsoft's servers

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
const base64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const sha256 = (text: string) => createHash('sha256').update(text).digest('base64url');

const microsoft = { claims: {} as Record<string, unknown>, challenge: '', key: keys.privateKey, tokenCalls: 0 };
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function fakeFetch(url: string, options: { body?: unknown }): Promise<Response> {
  if (url === `${ISSUER}/.well-known/openid-configuration`) {
    return json({
      issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/keys`,
      response_types_supported: ['code'], subject_types_supported: ['pairwise'], id_token_signing_alg_values_supported: ['RS256'],
    });
  }
  if (url === `${ISSUER}/keys`) {
    return json({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] });
  }
  microsoft.tokenCalls += 1;
  const form = new URLSearchParams(String(options.body));
  if (form.get('client_secret') !== 'secret' || sha256(form.get('code_verifier') ?? '') !== microsoft.challenge) {
    return json({ error: 'invalid_grant' }, 400);
  }
  const data = `${base64({ alg: 'RS256', kid: 'k1' })}.${base64(microsoft.claims)}`;
  const idToken = `${data}.${sign('sha256', Buffer.from(data), microsoft.key).toString('base64url')}`;
  return json({ access_token: 'x', token_type: 'Bearer', id_token: idToken });
}

// ---------------------------------------------------------------- the app

let t: TestApp;
let asha: number;
beforeAll(async () => void (t = await testApp()));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.deps.microsoft = microsoftSignIn({ tenantId: TENANT, clientId: CLIENT, clientSecret: 'secret' }, REDIRECT, fakeFetch);
  microsoft.key = keys.privateKey;
  microsoft.tokenCalls = 0;
  asha = await makeEmployee(t.db.pool, { username: 'asha' });
  await t.db.pool.query(`UPDATE users SET email = 'Asha@mmrc.example', password_hash = $2 WHERE id = $1`, [asha, await hash('correct-horse')]);
});

const cookiesOf = (res: { headers: Record<string, unknown> }) => ((res.headers['set-cookie'] ?? []) as string[]).map((c) => c.split(';')[0]!);
const sessionOf = (res: { headers: Record<string, unknown> }) => cookiesOf(res).find((c) => c.startsWith('mmrc_session='));
const person = (email: string, oid = 'oid-asha') => ({ preferred_username: email, oid });

/** Presses the button, "signs in" at Microsoft with these claims, and comes back. */
async function signIn(claims: Record<string, unknown>, { query = '', state = undefined as string | undefined, back = '' } = {}) {
  const nobody = await t.as(null);
  const start = await nobody.get(`/auth/microsoft/start${query}`).expect(302);
  const url = new URL(start.headers.location!);
  const now = Math.floor(Date.now() / 1000);
  microsoft.challenge = url.searchParams.get('code_challenge')!;
  microsoft.claims = { iss: ISSUER, aud: CLIENT, tid: TENANT, sub: 's', iat: now, exp: now + 600, nonce: url.searchParams.get('nonce'), ...claims };
  const browser = apiClient(t.app, cookiesOf(start)[0]!);
  const answer = back || 'code=abc';
  const res = await browser.get(`/auth/microsoft/callback?${answer}&state=${state ?? url.searchParams.get('state')}`).expect(302);
  return { start, url, res, location: res.headers.location as string };
}

const whoIs = async (cookie: string) => (await apiClient(t.app, cookie).get('/auth/me')).body.user;
const linkedId = async (id: number) => (await t.db.pool.query(`SELECT microsoft_id FROM users WHERE id = $1`, [id])).rows[0].microsoft_id;

describe('sign in with Microsoft 365', () => {
  test('is off until it is set up', async () => {
    t.deps.microsoft = null;
    const nobody = await t.as(null);
    expect((await nobody.get('/auth/options')).body).toEqual({ microsoft: null });
    await nobody.get('/auth/microsoft/start').expect(404);
    await nobody.get('/auth/microsoft/callback?code=a&state=b').expect(404);
  });

  test('a known work email signs the employee in and links the account', async () => {
    const { url, res, location } = await signIn(person('asha@mmrc.example'), { query: '?next=%2Fpay%2Fabc' });
    expect(url.origin + url.pathname).toBe(`${ISSUER}/authorize`);
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(location).toBe('/pay/abc');
    expect((await whoIs(sessionOf(res)!)).id).toBe(asha);
    expect(await linkedId(asha)).toBe('oid-asha');
  });

  test('the mail address is used when the sign-in name is different', async () => {
    const { res } = await signIn({ preferred_username: 'a.patil@mmrc.onmicrosoft.com', email: 'asha@mmrc.example', oid: 'oid-asha' });
    expect((await whoIs(sessionOf(res)!)).id).toBe(asha);
  });

  test('after linking, a changed Microsoft email still opens the same login', async () => {
    await signIn(person('asha@mmrc.example'));
    const { res } = await signIn(person('asha.new@mmrc.example'));
    expect((await whoIs(sessionOf(res)!)).id).toBe(asha);
  });

  test('a different Microsoft account with a linked email is refused', async () => {
    await signIn(person('asha@mmrc.example'));
    const { res, location } = await signIn(person('asha@mmrc.example', 'oid-someone-else'));
    expect(location).toBe('/login?sso=other_account');
    expect(sessionOf(res)).toBeUndefined();
  });

  test('an unknown email or a deleted employee gets no session', async () => {
    const unknown = await signIn(person('nobody@mmrc.example'));
    await t.db.pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [asha]);
    const deleted = await signIn(person('asha@mmrc.example'));
    for (const { res, location } of [unknown, deleted]) {
      expect(location).toBe('/login?sso=no_account');
      expect(sessionOf(res)).toBeUndefined();
    }
  });

  test('HR signs in as Super Admin only by choosing it, and is asked for the password again', async () => {
    const hr = await makeAdmin(t.db.pool);
    await t.db.pool.query(`UPDATE users SET email = 'asha@mmrc.example' WHERE id = $1`, [hr]);
    const employee = await signIn(person('asha@mmrc.example'));
    expect((await whoIs(sessionOf(employee.res)!)).id).toBe(asha);
    const admin = await signIn(person('asha@mmrc.example'), { query: '?role=super_admin' });
    expect(admin.url.searchParams.get('prompt')).toBe('login');
    expect(admin.location).toBe('/admin');
    expect((await whoIs(sessionOf(admin.res)!)).id).toBe(hr);
  });

  test('a caterer cannot sign in with Microsoft', async () => {
    const caterer = await makeCaterer(t.db.pool);
    await t.db.pool.query(`UPDATE users SET email = 'food@vendor.example' WHERE id = $1`, [caterer]);
    const { location } = await signIn(person('food@vendor.example'), { query: '?role=caterer' });
    expect(location).toBe('/login?sso=no_account');
  });

  test.each([
    ['another organisation', { tid: '99999999-2222-3333-4444-555555555555' }],
    ['a token meant for another app', { aud: 'other-app' }],
    ['a replayed token', { nonce: 'old' }],
    ['an expired token', { exp: 1000 }],
  ])('refuses %s', async (_name, wrong) => {
    const { res, location } = await signIn({ ...person('asha@mmrc.example'), ...wrong });
    expect(location).toBe('/login?sso=failed');
    expect(sessionOf(res)).toBeUndefined();
  });

  test('refuses a token that Microsoft did not sign', async () => {
    microsoft.key = stranger.privateKey;
    const { location } = await signIn(person('asha@mmrc.example'));
    expect(location).toBe('/login?sso=failed');
  });

  test('refuses an answer that does not belong to this browser', async () => {
    const { location } = await signIn(person('asha@mmrc.example'), { state: 'forged' });
    expect(location).toBe('/login?sso=failed');
    expect(microsoft.tokenCalls).toBe(0);
  });

  test('cancelling at Microsoft returns to the login page', async () => {
    const { location } = await signIn(person('asha@mmrc.example'), { back: 'error=access_denied' });
    expect(location).toBe('/login?sso=cancelled');
  });

  test('a return address on another website is ignored', async () => {
    const { location } = await signIn(person('asha@mmrc.example'), { query: `?next=${encodeURIComponent('//evil.example')}` });
    expect(location).toBe('/');
  });

  test('when HR changes the email, the link goes and the employee is signed out', async () => {
    const { res } = await signIn(person('asha@mmrc.example'));
    const hr = await t.as(await makeAdmin(t.db.pool));
    const record = { name: 'Asha Patil', username: 'asha', employeeCode: 'E1', designation: 'Manager', department: 'Finance', isSodexo: false };
    await hr.patch(`/admin/employees/${asha}`, { ...record, email: 'ASHA@mmrc.example' }).expect(200);
    expect(await linkedId(asha)).toBe('oid-asha'); // only the capitals changed
    await hr.patch(`/admin/employees/${asha}`, { ...record, email: 'asha.patil@mmrc.example' }).expect(200);
    expect(await linkedId(asha)).toBeNull();
    expect(await whoIs(sessionOf(res)!)).toBeNull();
  });
});

describe('demo mode', () => {
  beforeEach(() => void (t.deps.microsoft = demoSignIn()));

  test('shows a stand-in page and signs in the chosen account without linking it', async () => {
    await t.db.pool.query(`UPDATE employees SET name = 'Asha <b>' WHERE user_id = $1`, [asha]);
    const nobody = await t.as(null);
    const start = await nobody.get('/auth/microsoft/start').expect(302);
    expect(start.headers.location).toBe('/api/auth/microsoft/demo');
    const browser = apiClient(t.app, cookiesOf(start)[0]!);
    const page = await browser.get('/auth/microsoft/demo').expect(200);
    expect(page.text).toContain('value="Asha@mmrc.example"');
    expect(page.text).toContain('Asha &#60;b&#62;');
    const state = /name="state" value="([^"]+)"/.exec(page.text)![1];
    const res = await browser.get(`/auth/microsoft/callback?code=asha%40mmrc.example&state=${state}`).expect(302);
    expect((await whoIs(sessionOf(res)!)).id).toBe(asha);
    expect(await linkedId(asha)).toBeNull();
  });

  test('can only be switched on for localhost', () => {
    expect(loadConfig({ MS_DEMO: '1' }).microsoft).toEqual({ demo: true });
    expect(() => loadConfig({ MS_DEMO: '1', PUBLIC_URL: 'https://cafe.example.com' })).toThrow(/localhost/);
  });
});

test('half-filled or unsafe settings stop the app at start', () => {
  const all = { MS_TENANT_ID: TENANT, MS_CLIENT_ID: CLIENT, MS_CLIENT_SECRET: 'secret' };
  expect(loadConfig({}).microsoft).toBeNull();
  expect(loadConfig({ MS_TENANT_ID: '', MS_CLIENT_ID: '' }).microsoft).toBeNull();
  expect(loadConfig(all).microsoft).toMatchObject({ demo: false, tenantId: TENANT });
  expect(() => loadConfig({ ...all, MS_CLIENT_SECRET: '' })).toThrow(/all of/);
  expect(() => loadConfig({ ...all, MS_TENANT_ID: 'common' })).toThrow(/Directory/);
  expect(() => loadConfig({ ...all, MS_DEMO: '1' })).toThrow(/not both/);
});
