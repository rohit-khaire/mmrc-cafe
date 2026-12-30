import { z } from 'zod';
import { ALLOWANCE, DEPARTMENTS, MAX_AMOUNT_PAISE, type Department } from './constants.ts';
import { formatINR } from './money.ts';

const required = (label: string, max: number) =>
  z.string({ error: `${label} is required` }).trim().min(1, `${label} is required`).max(max, `${label} is too long`);
const optional = (label: string, max: number) =>
  z.string().trim().max(max, `${label} is too long`).nullish().transform((value) => value || null);
const text = (label: string, max: number) => z.string().trim().max(max, `${label} is too long`).default('');

const id = z.number().int().positive();
const clientKey = z.uuid();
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
  .min(3, 'Username needs at least 3 characters')
  .max(60, 'Username is too long')
  .regex(/^[A-Za-z0-9._@-]+$/, 'Username can use letters, numbers and . _ - @');
const password = z
  .string({ error: 'Password is required' })
  .min(8, 'Password needs at least 8 characters')
  .max(128, 'Password is too long');
const email = z
  .string({ error: 'Email is required' })
  .trim()
  .min(1, 'Email is required')
  .max(200, 'Email is too long')
  .pipe(z.email('Enter a valid email address'));

export const loginBody = z.object({
  role: z.enum(['employee', 'caterer', 'super_admin']),
  username: required('Username', 60),
  password: z.string({ error: 'Password is required' }).min(1, 'Password is required').max(128),
  captchaId: z.uuid(),
  captchaText: required('The captcha', 20),
});
export const changePasswordBody = z.object({ current: z.string().min(1, 'Enter your current password').max(128), next: password });

const DEPARTMENT_LOOKUP = new Map<string, Department>(
  DEPARTMENTS.map((dept) => [dept.toLowerCase(), dept]),
);
const department = z
  .string({ error: 'Department is required' })
  .trim()
  .transform((value, ctx) => {
    if (!value) {
      ctx.addIssue({ code: 'custom', message: 'Department is required' });
      return z.NEVER;
    }
    const match = DEPARTMENT_LOOKUP.get(value.toLowerCase());
    if (!match) {
      ctx.addIssue({ code: 'custom', message: `Invalid department "${value}". Choose one of the allowed departments.` });
      return z.NEVER;
    }
    return match;
  });

const employeeBaseBody = z.object({
  name: required('Name', 120),
  employeeCode: optional('Employee ID', 40),
  designation: text('Designation', 80),
  department,
  email,
  isSodexo: z.boolean().default(false),
  username,
  password,
});
export const employeeCreateBody = employeeBaseBody
  .extend({
    initialAllowance: z.object({ foodPaise: amount, teaPaise: amount }).optional(),
  })
  .superRefine((body, ctx) => {
    if (!body.initialAllowance) return;
    const max = body.isSodexo ? ALLOWANCE.sodexo : ALLOWANCE.normal;
    if (body.initialAllowance.foodPaise > max.food) {
      ctx.addIssue({
        code: 'custom',
        path: ['initialAllowance', 'foodPaise'],
        message: body.isSodexo
          ? 'Sodexo employees receive Tea allowance only (Food must be ₹0)'
          : `Cannot exceed normal monthly Food allowance (${formatINR(max.food)})`,
      });
    }
    if (body.initialAllowance.teaPaise > max.tea) {
      ctx.addIssue({
        code: 'custom',
        path: ['initialAllowance', 'teaPaise'],
        message: `Cannot exceed normal monthly Tea allowance (${formatINR(max.tea)})`,
      });
    }
  });
export const employeeUpdateBody = employeeBaseBody.extend({ password: password.optional() });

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
  clientKey,
});
export const counterPayBody = z
  .object({ foodPaise: amount, teaPaise: amount, agreedOutstandingPaise: z.number().int().min(0), clientKey })
  .refine((body) => body.foodPaise + body.teaPaise > 0, { error: 'Enter an amount', path: ['foodPaise'] });

export const requestCreateBody = z.object({
  employeeId: id,
  items: orderLines,
  clientKey,
});
export const requestAcceptBody = z.object({
  expectedTotalPaise: z.number().int().positive(),
  agreedOutstandingPaise: z.number().int().min(0),
});
export const requestModifyBody = z.object({ reason, items: z.array(z.object({ id, quantity })).min(1).max(50) });
export const reasonBody = z.object({ reason });

export const collectBody = z.object({
  amountPaise: z.number({ error: 'Enter an amount' }).int().positive('Enter an amount'),
  clientKey,
});
