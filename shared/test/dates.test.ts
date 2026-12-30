import { expect, test } from 'vitest';
import { addDays, autoDebitDeadline, istDate, istMonth, monthEnd, nextMonth } from '../src/index.ts';

test('the India date changes at 18:30 UTC', () => {
  expect(istDate(new Date('2027-01-31T18:29:59Z'))).toBe('2027-01-31');
  expect(istDate(new Date('2027-01-31T18:30:00Z'))).toBe('2027-02-01');
  expect(istMonth(new Date('2027-01-31T18:30:00Z'))).toBe('2027-02-01');
});

test('a request sent before 7 PM is due at 7 PM the same day', () => {
  expect(autoDebitDeadline(new Date('2027-01-05T13:29:59Z')).toISOString()).toBe('2027-01-05T13:30:00.000Z');
});

test('a request sent at or after 7 PM is due the next day', () => {
  expect(autoDebitDeadline(new Date('2027-01-05T13:30:00Z')).toISOString()).toBe('2027-01-06T13:30:00.000Z');
  // 00:30 India time on the 6th is still the 5th in UTC.
  expect(autoDebitDeadline(new Date('2027-01-05T19:00:00Z')).toISOString()).toBe('2027-01-06T13:30:00.000Z');
});

test('date helpers handle month and leap-year ends', () => {
  expect(monthEnd('2028-02-01')).toBe('2028-02-29');
  expect(monthEnd('2027-12-01')).toBe('2027-12-31');
  expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
  expect(addDays('2027-02-01', -1)).toBe('2027-01-31');
  expect(nextMonth('2026-12-01')).toBe('2027-01-01');
  expect(nextMonth('2028-02-01')).toBe('2028-03-01');
  expect(nextMonth('2027-01-01')).toBe('2027-02-01');
});
