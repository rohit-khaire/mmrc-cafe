import type { Amounts } from './constants.ts';

export interface Split {
  wallet: Amounts;
  outstanding: Amounts;
  outstandingTotal: number;
}

/** Food and Tea never mix: whatever one wallet can't cover becomes outstanding. */
export function splitPayment(balances: Amounts, amounts: Amounts): Split {
  const wallet = {
    food: Math.min(balances.food, amounts.food),
    tea: Math.min(balances.tea, amounts.tea),
  };
  const outstanding = { food: amounts.food - wallet.food, tea: amounts.tea - wallet.tea };
  return { wallet, outstanding, outstandingTotal: outstanding.food + outstanding.tea };
}

const RUPEES = /^(\d{1,9}|\d{1,3}(?:,\d{2,3})+)(?:\.(\d{1,2}))?$/;

/** Reads a typed rupee amount as paise. Returns null unless it is a clear, positive amount. */
export function parseRupees(input: string): number | null {
  const match = RUPEES.exec(input.trim().replace(/^₹\s*/, ''));
  if (!match) return null;
  const paise = Number(match[1]!.replaceAll(',', '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return paise > 0 ? paise : null;
}

const whole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const withPaise = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatINR(paise: number): string {
  const rupees = Math.abs(paise) / 100;
  const text = (Number.isInteger(rupees) ? whole : withPaise).format(rupees);
  return `${paise < 0 ? '-' : ''}₹${text}`;
}
