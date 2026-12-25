import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { makeAdmin, makeCaterer, makeEmployee, openCafe, testApp, type ApiClient, type TestApp } from './helpers.ts';

let t: TestApp;
let hr: ApiClient, caterer: ApiClient, employee: ApiClient;
let catererId: number;
beforeAll(async () => void (t = await testApp()));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.clock.set('2027-01-15T06:00:00Z');
  catererId = await makeCaterer(t.db.pool);
  hr = await t.as(await makeAdmin(t.db.pool));
  caterer = await t.as(catererId);
  employee = await t.as(await makeEmployee(t.db.pool));
});

const poha = { kind: 'add', name: 'Poha', category: 'food', pricePaise: 2500 };
async function approved(body: object) {
  const { body: made } = await caterer.post('/caterer/menu/requests', body).expect(200);
  await hr.post(`/admin/menu-requests/${made.id}/approve`).expect(204);
  return (await caterer.get('/caterer/menu')).body.items;
}
const today = async () => (await employee.get('/employee/menu')).body;

test('an item joins the master menu only after HR approves it', async () => {
  const { body: made } = await caterer.post('/caterer/menu/requests', poha).expect(200);
  expect((await caterer.get('/caterer/menu')).body.items).toEqual([]);
  expect((await hr.get('/admin/menu-requests')).body[0]).toMatchObject({ name: 'Poha', pricePaise: 2500, catererName: 'Metro Foods', current: null });
  await hr.post(`/admin/menu-requests/${made.id}/approve`).expect(204);
  expect((await caterer.get('/caterer/menu')).body.items).toMatchObject([{ name: 'Poha', category: 'food', pricePaise: 2500 }]);
  expect((await hr.post(`/admin/menu-requests/${made.id}/approve`)).body.code).toBe('ALREADY_DECIDED');
});

test('a rejection needs a reason, and the caterer sees it', async () => {
  const { body: made } = await caterer.post('/caterer/menu/requests', poha);
  expect((await hr.post(`/admin/menu-requests/${made.id}/reject`, { reason: ' ' })).status).toBe(400);
  await hr.post(`/admin/menu-requests/${made.id}/reject`, { reason: 'Price too high' }).expect(204);
  const { body } = await caterer.get('/caterer/menu');
  expect(body.items).toEqual([]);
  expect(body.requests[0]).toMatchObject({ status: 'rejected', decisionReason: 'Price too high' });
});

test('an item can have only one change waiting', async () => {
  const [item] = await approved(poha);
  await caterer.post('/caterer/menu/requests', { ...poha, kind: 'edit', itemId: item.id, pricePaise: 3000 }).expect(200);
  expect((await caterer.post('/caterer/menu/requests', { kind: 'remove', itemId: item.id })).body.code).toBe('CHANGE_WAITING');
});

test('two items cannot share a name', async () => {
  await approved(poha);
  expect((await caterer.post('/caterer/menu/requests', { ...poha, name: 'POHA' })).body.code).toBe('NAME_USED');
});

test("today's prices stay fixed when HR approves a new price, and tomorrow uses the new one", async () => {
  const [item] = await approved(poha);
  const choose = { open: true, items: [{ itemId: item.id, meal: 'breakfast' }] };
  await caterer.put('/caterer/today', choose).expect(200);
  await approved({ ...poha, kind: 'edit', itemId: item.id, pricePaise: 3000 });
  await caterer.put('/caterer/today', { open: true, items: [{ itemId: item.id, meal: 'breakfast' }, { itemId: item.id, meal: 'lunch' }] }).expect(200);
  expect((await today())[0].items.map((i: { pricePaise: number }) => i.pricePaise)).toEqual([2500, 2500]);
  t.clock.set('2027-01-15T18:31:00Z'); // just after midnight in India
  expect(await today()).toEqual([]);
  caterer = await t.as(catererId);
  await caterer.put('/caterer/today', choose).expect(200);
  expect((await today())[0].items[0].pricePaise).toBe(3000);
});

test('employees see the menu only while the café is open, and never an unticked item', async () => {
  await openCafe(t, catererId, [{ name: 'Poha', category: 'food', price: 2500 }, { name: 'Tea', category: 'tea', price: 1000 }]);
  expect((await today())[0]).toMatchObject({ catererName: 'Metro Foods', items: [{ name: 'Poha', meal: 'breakfast' }, { name: 'Tea', meal: 'all_day' }] });
  const { items } = (await caterer.get('/caterer/today')).body;
  const tea = items.find((i: { name: string }) => i.name === 'Tea');
  await caterer.put('/caterer/today', { open: true, items: [{ itemId: tea.itemId, meal: 'all_day' }] }).expect(200);
  expect((await today())[0].items.map((i: { name: string }) => i.name)).toEqual(['Tea']);
  await caterer.put('/caterer/today', { open: false, items: [{ itemId: tea.itemId, meal: 'all_day' }] }).expect(200);
  expect(await today()).toEqual([]);
});

test('the café cannot open with an empty menu, a wrong meal or another caterer’s item', async () => {
  expect((await caterer.put('/caterer/today', { open: true, items: [] })).body.code).toBe('EMPTY_MENU');
  const [item] = await approved(poha);
  expect((await caterer.put('/caterer/today', { open: true, items: [{ itemId: item.id, meal: 'all_day' }] })).body.code).toBe('WRONG_MEAL');
  const other = await t.as(await makeCaterer(t.db.pool, 'Other'));
  expect((await other.put('/caterer/today', { open: true, items: [{ itemId: item.id, meal: 'lunch' }] })).body.code).toBe('NOT_FOUND');
});

test('a deleted vendor’s menu disappears', async () => {
  await openCafe(t, catererId, [{ name: 'Poha', category: 'food', price: 2500 }]);
  await hr.delete(`/admin/caterers/${catererId}`).expect(204);
  expect(await today()).toEqual([]);
});
