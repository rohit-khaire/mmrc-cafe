export type Role = 'employee' | 'meeting' | 'caterer' | 'super_admin';
export type Category = 'food' | 'tea';
export type Meal = 'breakfast' | 'lunch' | 'snacks' | 'all_day';

/** An amount for each wallet, in paise. */
export interface Amounts {
  food: number;
  tea: number;
}

/** Credited on the 1st of each month, and in full when an employee joins. */
export const ALLOWANCE = {
  normal: { food: 1000_00, tea: 600_00 },
  sodexo: { food: 0, tea: 600_00 },
} as const satisfies Record<string, Amounts>;

/** Requests still pending at this hour (India time) are debited automatically. */
export const AUTO_DEBIT_HOUR = 19;

/** The largest price or single Scan & Pay amount. It catches typing mistakes. */
export const MAX_AMOUNT_PAISE = 10_000_00;

export const MEALS: readonly { id: Meal; label: string }[] = [
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'lunch', label: 'Lunch' },
  { id: 'snacks', label: 'Evening Snacks' },
  { id: 'all_day', label: 'Tea' },
];

export const DEPARTMENTS = [
  'Administration',
  'Finance',
  'Planning',
  'Projects',
  'Systems',
  'Systems/O&M',
  'Vigilance',
  'Outsource Agency Staff (HR)',
  'Maintainance Staff (Vendor)',
  'IT & ERP Agency Staff (IT)',
  'House - Keeping Agency',
  'Security',
  'Others',
] as const;
export type Department = (typeof DEPARTMENTS)[number];
