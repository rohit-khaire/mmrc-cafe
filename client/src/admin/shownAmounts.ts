import type { AllowanceSettings, Amounts } from '@mmrc/shared';

/**
 * The monthly amounts the employee form shows. A Sodexo change on an existing employee counts from
 * next month, so `fromNextMonth` uses a change that starts then, if there is one.
 */
export function shownAmounts({ current, scheduled }: AllowanceSettings, isSodexo: boolean, fromNextMonth: boolean): Amounts {
  const [year, month] = current.month.split('-').map(Number) as [number, number];
  const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const rate = (fromNextMonth && scheduled.find((change) => change.month === next)) || current;
  return { food: isSodexo ? 0 : rate.foodPaise, tea: rate.teaPaise };
}
