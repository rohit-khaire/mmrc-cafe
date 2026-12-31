import { z } from 'zod';
import { MAX_AMOUNT_PAISE, officialDepartment } from './constants.ts';

const required = (label: string, max: number) =>
  z.string({ error: `${label} is required` }).trim().min(1, `${label} is required`).max(max, `${label} is too long`);
const optional = (label: string, max: number) =>
  z.string().trim().max(max, `${label} is too long`).nullish().transform((value) => value || null);
const text = (label: string, max: number) => z.string().trim().max(max, `${label} is too long`).default('');

// Must be on the official list, and is saved as spelled there.
const department = required('Department', 80).transform((value, ctx) => {
  const official = value && officialDepartment(value); // empty is already reported as required
  if (official !== null) return official;
  ctx.addIssue({ code: 'custom', message: `"${value}" is not on the department list` });
  return z.NEVER;
});

const id = z.number().int().positive();
const clientKey = z.uuid();
const meetingName = z.string().trim().max(120, 'Meeting name is too long').optional();
const reason = required('A reason', 300);
const amount = z
  .number()
  .int()
  .min(0)
  .max(MAX_AMOUNT_PAISE, 'The most you can enter is ₹10,000');
const quantity = z.number().int().min(0).max(99, 'The most you can order of one item is 99');
const price = z
  .number({ error: 'Enter a price, such as 25 or 12.50' })
  .int()
  .positive('The price must be more than ₹0')
  .max(MAX_AMOUNT_PAISE, 'The price can be at most ₹10,000');
const category = z.enum(['food', 'tea'], { error: 'Choose Food or Tea' });

const username = z
  .string({ error: 'Username is required' })
  .trim()
  .min(1, 'Username is required')
  .min(3, 'Username needs at least 3 characters')
  .max(60, 'Username is too long')
  .regex(/^[A-Za-z0-9._@-]+$/, 'Username can use letters, numbers and . _ - @');
const password = z
  .string({ error: 'Password is required' })
  .min(1, 'Password is required')
  .min(8, 'Password needs at least 8 characters')
  .max(128, 'Password is too long');
const email = z
  .string({ error: 'Email is required' })
  .trim()
  .min(1, 'Email is required')
  .max(200, 'Email is too long')
  .pipe(z.email('Enter a valid email address'));

const monthlyAmount = z
  .number({ error: 'Enter an amount, such as 1000 or 0' })
  .int()
  .min(0)
  .max(MAX_AMOUNT_PAISE, 'The most you can enter is ₹10,000');
export const allowanceMonth = z.string({ error: 'Choose a month' }).regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, 'Choose a month');
/** The monthly Food and Tea amounts from a future month ('YYYY-MM') on. */
export const allowanceBody = z.object({ month: allowanceMonth, foodPaise: monthlyAmount, teaPaise: monthlyAmount });

export const loginBody = z.object({
  role: z.enum(['employee', 'caterer', 'super_admin']),
  username: required('Username', 60),
  password: z.string({ error: 'Password is required' }).min(1, 'Password is required').max(128),
  captchaId: z.uuid(),
  captchaText: required('The captcha', 20),
});
export const changePasswordBody = z.object({ current: z.string().min(1, 'Enter your current password').max(128), next: password });
export const changeEmailBody = z.object({ email });

const employeeFields = z.object({
  name: required('Name', 120),
  employeeCode: optional('Employee ID', 40),
  /** "No MMRC ID" is ticked: the server makes the ID from the name and ignores employeeCode. */
  noMmrcId: z.boolean().default(false),
  designation: required('Designation', 80),
  department,
  email,
  isSodexo: z.boolean().default(false),
  username,
  password,
});
const hasCode = (body: { noMmrcId: boolean; employeeCode: string | null }) => body.noMmrcId || Boolean(body.employeeCode);
const codeRule = {
  path: ['employeeCode'], error: 'Employee ID is required',
  // Also checked when other fields are wrong, so every fault is listed together.
  when: ({ value }: { value: unknown }) => typeof value === 'object' && value !== null,
};
/** When adding only: what HR gives a new joinee as the first credit, in place of the monthly amounts. */
const newJoinee = z.object({ foodPaise: monthlyAmount, teaPaise: monthlyAmount }).optional();
export const employeeCreateBody = employeeFields
  .extend({
    newJoinee,
    /** A meeting refreshment account. Chosen when it is created and never changed. */
    isMeeting: z.boolean().default(false),
  })
  .refine(hasCode, codeRule)
  .refine((body) => !body.isMeeting || (!body.isSodexo && !body.newJoinee), { path: ['isMeeting'], error: 'A meeting account gets no wallet money' })
  .refine((body) => !body.isSodexo || !body.newJoinee?.foodPaise, { path: ['newJoinee', 'foodPaise'], error: 'Food is ₹0 for Sodexo' });
export const employeeUpdateBody = employeeFields.extend({ password: password.optional() }).refine(hasCode, codeRule);

export const catererCreateBody = z.object({
  businessName: required('Business name', 120),
  contactPerson: text('Contact person', 120),
  phone: text('Phone', 30),
  email,
  username,
  password,
});
export const catererUpdateBody = catererCreateBody.extend({ password: password.optional() });

export const menuChangeBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('add'), name: required('Item name', 80), category, pricePaise: price }),
  z.object({ kind: z.literal('edit'), itemId: id, name: required('Item name', 80), category, pricePaise: price }),
  z.object({ kind: z.literal('remove'), itemId: id }),
]);
export const todayMenuBody = z.object({
  open: z.boolean(),
  items: z.array(z.object({ itemId: id, meal: z.enum(['breakfast', 'lunch', 'snacks', 'all_day']) })).max(500),
});

const orderLines = z
  .array(z.object({ menuItemId: id, quantity: quantity.min(1) }))
  .min(1, 'Add at least one item')
  .max(50)
  .refine((lines) => new Set(lines.map((line) => line.menuItemId)).size === lines.length, 'Each item can be listed once');
export const orderBody = z.object({
  catererId: id,
  items: orderLines,
  deliverTo: required('Where to deliver', 120),
  /** The total shown to the employee. The server refuses to charge anything else. */
  expectedTotalPaise: z.number().int().positive(),
  agreedOutstandingPaise: z.number().int().min(0),
  meetingName,
  clientKey,
});
export const counterPayBody = z
  .object({ foodPaise: amount, teaPaise: amount, agreedOutstandingPaise: z.number().int().min(0), meetingName, clientKey })
  .refine((body) => body.foodPaise + body.teaPaise > 0, { error: 'Enter an amount', path: ['foodPaise'] });

export const requestCreateBody = z.object({
  employeeId: id,
  items: orderLines,
  clientKey,
  peonName: required('Peon name', 60),
});
// Blank boxes are dropped, and the same name is kept once.
export const helperNamesBody = z.object({
  names: z.array(z.string().trim().max(60, 'Name is too long'))
    .max(2, 'You can save up to 2 names')
    .transform((names) => [...new Set(names.filter(Boolean))]),
});
export const requestAcceptBody = z.object({
  expectedTotalPaise: z.number().int().positive(),
  agreedOutstandingPaise: z.number().int().min(0),
  meetingName,
});
export const requestModifyBody = z.object({ reason, items: z.array(z.object({ id, quantity })).min(1).max(50) });
export const reasonBody = z.object({ reason });

export const collectBody = z.object({
  amountPaise: z.number({ error: 'Enter an amount' }).int().positive('Enter an amount'),
  clientKey,
});
