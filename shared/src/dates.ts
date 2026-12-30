import { AUTO_DEBIT_HOUR } from './constants.ts';

// India has one time zone and no daylight saving, so a fixed offset is exact.
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** The date in India, as 'YYYY-MM-DD'. */
export function istDate(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The first day of the month in India, as 'YYYY-MM-01'. */
export function istMonth(at: Date): string {
  return `${istDate(at).slice(0, 7)}-01`;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The last day of the month that starts on `month` ('YYYY-MM-01'). */
export function monthEnd(month: string): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

/** The first day of the month after `month` ('YYYY-MM-01'). */
export function nextMonth(month: string): string {
  return addDays(monthEnd(month), 1);
}

/** 7 PM today in India, or 7 PM tomorrow once today's has passed. */
export function autoDebitDeadline(now: Date): Date {
  const midnight = Date.parse(istDate(now)) - IST_OFFSET_MS;
  const today = new Date(midnight + AUTO_DEBIT_HOUR * 3_600_000);
  return now < today ? today : new Date(today.getTime() + DAY_MS);
}
