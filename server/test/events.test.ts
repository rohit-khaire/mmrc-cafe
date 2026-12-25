import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { makeAdmin, makeCaterer, makeEmployee, testApp, type ApiClient, type TestApp } from './helpers.ts';

let t: TestApp;
let server: Server;
beforeAll(async () => {
  t = await testApp();
  server = t.app.listen(0);
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await t.db.close();
});

/** Opens a user's live stream and collects what arrives. */
async function listen(client: ApiClient) {
  const stop = new AbortController();
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/events`, { headers: { Cookie: client.cookie }, signal: stop.signal });
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  const topics: string[] = [];
  let closed = false;
  const reading = (async () => {
    const decoder = new TextDecoder();
    for await (const part of res.body!) {
      for (const [, json] of decoder.decode(part).matchAll(/^data: (.*)$/gm)) topics.push(...JSON.parse(json!));
    }
    closed = true;
  })().catch(() => undefined);
  return { topics, isClosed: () => closed, close: () => (stop.abort(), reading) };
}
const settle = () => new Promise((done) => setTimeout(done, 150));

test('a counter payment reaches that caterer’s screen and no other', async () => {
  const caterer = await t.as(await makeCaterer(t.db.pool));
  const other = await t.as(await makeCaterer(t.db.pool, 'Other'));
  const asha = await t.as(await makeEmployee(t.db.pool));
  const ravi = await t.as(await makeEmployee(t.db.pool));
  const streams = await Promise.all([caterer, other, asha, ravi].map(listen));
  const token = (await caterer.get('/caterer/qr')).body.payUrl.split('/pay/')[1];
  await asha.post(`/employee/pay/${token}`, { foodPaise: 100, teaPaise: 0, agreedOutstandingPaise: 0, clientKey: randomUUID() }).expect(200);
  await settle();
  expect(streams.map((stream) => stream.topics)).toEqual([['counter', 'outstanding'], [], ['wallet', 'orders'], []]);
  await Promise.all(streams.map((stream) => stream.close()));
});

test('deleting an employee closes their open screen', async () => {
  const id = await makeEmployee(t.db.pool);
  const stream = await listen(await t.as(id));
  const hr = await t.as(await makeAdmin(t.db.pool));
  await hr.delete(`/admin/employees/${id}`).expect(204);
  await settle();
  expect(stream.isClosed()).toBe(true);
});
