import { expect, test } from 'vitest';
import { shownAmounts } from '../src/admin/shownAmounts.ts';

const rate = (month: string, food: number, tea: number) => ({ month, foodPaise: food * 100, teaPaise: tea * 100 });
const settings = { current: rate('2026-12-01', 1000, 600), scheduled: [rate('2027-01-01', 1200, 700)] };

test('new employees are shown this month\'s amounts, and Sodexo gets Tea only', () => {
  expect(shownAmounts(settings, false, false)).toEqual({ food: 100000, tea: 60000 });
  expect(shownAmounts(settings, true, false)).toEqual({ food: 0, tea: 60000 });
});

test('a Sodexo change is shown with next month\'s amounts', () => {
  expect(shownAmounts(settings, false, true)).toEqual({ food: 120000, tea: 70000 });
  expect(shownAmounts(settings, true, true)).toEqual({ food: 0, tea: 70000 });
});

test('a change that starts later than next month is not used yet', () => {
  const later = { ...settings, scheduled: [rate('2027-02-01', 1500, 800)] };
  expect(shownAmounts(later, false, true)).toEqual({ food: 100000, tea: 60000 });
});
