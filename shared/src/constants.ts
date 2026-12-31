export type Role = 'employee' | 'caterer' | 'super_admin';
export type Category = 'food' | 'tea';
export type Meal = 'breakfast' | 'lunch' | 'snacks' | 'all_day';

/** An amount for each wallet, in paise. */
export interface Amounts {
  food: number;
  tea: number;
}

/**
 * Credited on the 1st of each month, and in full when an employee joins (unless HR gives a new joinee
 * other amounts), until HR's own monthly amounts (table allowance_rates) start.
 */
export const ALLOWANCE = {
  normal: { food: 1000_00, tea: 600_00 },
  sodexo: { food: 0, tea: 600_00 },
} as const satisfies Record<string, Amounts>;

/** The official departments. HR picks one from this list and cannot type a new one. */
export const DEPARTMENTS = [
  'Administration',
  'Finance',
  'Planning',
  'Projects',
  'Systems',
  'Systems/O&M',
  'Vigilance',
  'Outsource Agency Staff (HR)',
  'Maintenance Staff (Vendor)',
  'IT & ERP Agency Staff (IT)',
  'House-Keeping Agency',
  'Security',
  'Others',
] as const;

// Other spellings that also mean one of the departments above. Migration 004 has the same list.
const departmentKey = (value: string) => value.toLowerCase().replace(/[\s-]/g, '');
const DEPARTMENT_NAMES = new Map<string, string>(
  [
    ...DEPARTMENTS.map((name) => [name, name] as const),
    ['Maintainance Staff (Vendor)', 'Maintenance Staff (Vendor)'] as const,
    ...['Auditor', 'Auditors', 'Intern', 'Interns'].map((name) => [name, 'Others'] as const),
  ].map(([typed, official]) => [departmentKey(typed), official]),
);

/** The official spelling, or null. Ignores capitals, spaces and hyphens; the whole name must match. */
export const officialDepartment = (value: string): string | null => DEPARTMENT_NAMES.get(departmentKey(value)) ?? null;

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
