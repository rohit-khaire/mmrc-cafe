import { expect, test } from 'vitest';
import { formatINR, parseRupees, splitPayment } from '../src/index.ts';

test('an empty Food wallet sends food to outstanding even when Tea has money', () => {
  expect(splitPayment({ food: 0, tea: 40000 }, { food: 5000, tea: 0 })).toEqual({
    wallet: { food: 0, tea: 0 },
    outstanding: { food: 5000, tea: 0 },
    outstandingTotal: 5000,
  });
});

test('each wallet is used up before its own remainder becomes outstanding', () => {
  expect(splitPayment({ food: 3000, tea: 500 }, { food: 5000, tea: 1000 })).toEqual({
    wallet: { food: 3000, tea: 500 },
    outstanding: { food: 2000, tea: 500 },
    outstandingTotal: 2500,
  });
});

test('enough balance means nothing is outstanding', () => {
  expect(splitPayment({ food: 5000, tea: 1000 }, { food: 5000, tea: 1000 }).outstandingTotal).toBe(0);
});

test.each([
  ['50', 5000],
  ['50.5', 5050],
  ['₹1,000', 100000],
  ['1,00,000', 10000000],
  [' 7.25 ', 725],
])('reads %j as %i paise', (input, paise) => {
  expect(parseRupees(input)).toBe(paise);
});

test.each(['', '0', '0.00', '-5', '1e3', '50.555', 'abc', '5 0', '.', '1,0', '99999999999'])('refuses %j', (input) => {
  expect(parseRupees(input)).toBeNull();
});

test.each([
  [160000, '₹1,600'],
  [725, '₹7.25'],
  [750, '₹7.50'],
  [0, '₹0'],
  [-5000, '-₹50'],
  [10000000, '₹1,00,000'],
])('shows %i paise as %s', (paise, shown) => {
  expect(formatINR(paise)).toBe(shown);
});
