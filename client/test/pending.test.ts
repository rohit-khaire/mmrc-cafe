import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { PaymentResult } from '@mmrc/shared';
import { afterFailure, findEarlier, pending } from '../src/employee/pending.ts';

test('a clear refusal charged nothing, so the next try gets a new one-time key', () => {
  for (const status of [400, 404, 409]) expect(afterFailure(status)).toBe('start-again');
});

test('when it is unclear whether the payment went through, the same key is kept', () => {
  for (const status of [0, 500, 502, 503, 504]) expect(afterFailure(status)).toBe('keep-key');
});

test('a session that ended charged nothing', () => {
  expect(afterFailure(401)).toBe('start-again');
});

const receipt = { orderId: 7, foodPaise: 5000, teaPaise: 0 } as PaymentResult;
const NOW = 1_800_000_000_000;

describe('a payment whose reply never arrived', () => {
  beforeEach(() => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (name: string) => saved.get(name) ?? null, setItem: (name: string, value: string) => saved.set(name, value), removeItem: (name: string) => saved.delete(name),
    });
  });

  test('nothing is asked when no payment is waiting', async () => {
    const find = vi.fn();
    expect(await findEarlier(find, NOW)).toBe('none');
    expect(find).not.toHaveBeenCalled();
  });

  test('one that went through is reported once, with the cart it paid for', async () => {
    pending.save({ key: 'a', at: NOW, catererId: 3 });
    const find = async (key: string) => (key === 'a' ? receipt : null);
    expect(await findEarlier(find, NOW)).toEqual({ receipt, catererId: 3 });
    expect(await findEarlier(find, NOW)).toBe('none');
  });

  test('two checks at the same time report it once', async () => {
    pending.save({ key: 'a', at: NOW });
    const found = await Promise.all([findEarlier(async () => receipt, NOW), findEarlier(async () => receipt, NOW)]);
    expect(found.filter((result) => result !== 'none')).toHaveLength(1);
  });

  test('one the server has not seen may still be on its way, so it is not forgotten', async () => {
    pending.save({ key: 'a', at: NOW });
    expect(await findEarlier(async () => null, NOW + 29_000)).toBe('on-its-way');
    expect(pending.read()?.key).toBe('a');
    expect(await findEarlier(async () => null, NOW + 31_000)).toBe('none');
  });

  test('without a connection the question stays open', async () => {
    pending.save({ key: 'a', at: NOW });
    await expect(findEarlier(() => Promise.reject(new Error('offline')), NOW)).rejects.toThrow('offline');
    expect(pending.read()?.key).toBe('a');
  });

  test('a damaged note is ignored', () => {
    localStorage.setItem('mmrc-pending-payment', 'not json');
    expect(pending.read()).toBeNull();
  });
});
