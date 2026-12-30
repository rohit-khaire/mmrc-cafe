import { istDate, parseRupees } from '@mmrc/shared';

const inIndia = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options });
const time = inIndia({ hour: 'numeric', minute: '2-digit', hour12: true });
const day = inIndia({ day: 'numeric', month: 'short' });
const fullDay = inIndia({ day: 'numeric', month: 'short', year: 'numeric' });
const month = inIndia({ month: 'long', year: 'numeric' });
const plainDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

export const showTime = (iso: string) => time.format(new Date(iso)).toUpperCase();
export const showDateTime = (iso: string) => `${fullDay.format(new Date(iso))}, ${showTime(iso)}`;
/** Shows a 'YYYY-MM-DD' business date. */
export const showDate = (date: string) => plainDay.format(new Date(date));
export const showMonth = (date: string) => month.format(new Date(`${date.slice(0, 7)}-15T00:00:00Z`));

/** "Today, 1:04 PM", or "3 Jan, 1:04 PM" for another day. */
export function showWhen(iso: string): string {
  const at = new Date(iso);
  const label = istDate(at) === istDate(new Date()) ? 'Today' : day.format(at);
  return `${label}, ${showTime(iso)}`;
}

export function showDayHeading(date: string): string {
  const today = istDate(new Date());
  if (date === today) return 'Today';
  if (Date.parse(today) - Date.parse(date) === 86_400_000) return 'Yesterday';
  return showDate(date);
}

/** Reads a typed rupee amount including 0 as paise. Returns null if blank or invalid. */
export function parseNonNegativeRupees(input: string): number | null {
  const trimmed = input.trim().replace(/^₹\s*/, '');
  if (trimmed === '') return null;
  if (/^0+(?:\.0{1,2})?$/.test(trimmed)) return 0;
  return parseRupees(trimmed);
}
