import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

let api: typeof import('../src/api.ts').api;
const reply = (work: (signal?: AbortSignal | null) => Promise<Response>) =>
  vi.stubGlobal('fetch', (_url: string, options: RequestInit) => work(options.signal));

beforeAll(async () => {
  vi.stubGlobal('addEventListener', () => {});
  ({ api } = await import('../src/api.ts'));
});
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test('a reply that is cut short counts as no reply, never as an empty success', async () => {
  for (const body of ['', '{"orderId": 4', '<html>Log in to the Wi-Fi</html>']) {
    reply(async () => new Response(body, { status: 200 }));
    await expect(api('/employee/pay/x'), body).rejects.toMatchObject({ status: 0 });
  }
});

test('an answer of nothing is still an answer', async () => {
  reply(async () => new Response('null', { status: 200 }));
  expect(await api('/admin/reports/balance-check')).toBeNull();
  reply(async () => new Response(null, { status: 204 }));
  expect(await api('/auth/logout')).toBeUndefined();
});

test('a request that gets no answer gives up after 30 seconds', async () => {
  reply((signal) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason))));
  let failure: unknown = 'still waiting';
  api('/employee/wallet').catch((error: unknown) => (failure = error));
  await vi.advanceTimersByTimeAsync(29_000);
  expect(failure).toBe('still waiting');
  await vi.advanceTimersByTimeAsync(1_000);
  expect(failure).toMatchObject({ status: 0 });
});
