import type { PaymentResult } from '@mmrc/shared';
import { GIVE_UP_MS } from '../limits.ts';

/**
 * Every Pay tap carries a one-time key. While its result is unknown, the key is kept on this device,
 * so tapping again on the same page can never charge twice, and any later payment first asks what
 * became of this one. It is not kept per tab, because a phone's own camera opens the QR in a new tab.
 */
export interface Pending {
  key: string;
  /** When Pay was tapped. */
  at: number;
  /** For a cabin order: whose cart it pays for. */
  catererId?: number;
}
export type AfterFailure = 'keep-key' | 'start-again';

/** Status 0 means the network failed. The payment may or may not have reached the server. */
export function afterFailure(status: number): AfterFailure {
  return status === 0 || status >= 500 ? 'keep-key' : 'start-again';
}

const STORE = 'mmrc-pending-payment';

export const pending = {
  read(): Pending | null {
    try {
      return JSON.parse(localStorage.getItem(STORE) ?? 'null') as Pending | null;
    } catch {
      return null;
    }
  },
  save: (payment: Pending) => localStorage.setItem(STORE, JSON.stringify(payment)),
  /** Forgets this payment. A newer one is left alone. */
  clear(key: string): boolean {
    if (pending.read()?.key !== key) return false;
    localStorage.removeItem(STORE);
    return true;
  },
};

export type Earlier = 'none' | 'on-its-way' | { receipt: PaymentResult; catererId?: number };

/** Finds out what became of a payment whose reply never arrived. `find` gives null when the server has not seen it. */
export async function findEarlier(find: (key: string) => Promise<PaymentResult | null>, now = Date.now()): Promise<Earlier> {
  const saved = pending.read();
  if (!saved) return 'none';
  const receipt = await find(saved.key);
  if (!receipt) return now - saved.at < GIVE_UP_MS ? 'on-its-way' : 'none';
  // Only the first of two checks at the same time reports it.
  return pending.clear(saved.key) ? { receipt, catererId: saved.catererId } : 'none';
}
