import type { Page } from '@playwright/test';
import { expect, test } from './cafe.ts';

// Setting up the café from nothing, in order: people, vendor, menu, and closing an account again.
test.describe.configure({ mode: 'serial' });

let hr: Page;
let caterer: Page;

test.beforeAll(async ({ cafe, browser }) => {
  [hr, caterer] = await Promise.all([cafe.open(browser), cafe.open(browser)]);
});

const dialog = (page: Page) => page.getByRole('dialog');

test('nobody gets in without logging in, and HR changes the default password and adds an email', async ({ cafe }) => {
  await hr.goto('/admin/employees');
  await expect(hr).toHaveURL(/\/login\?next=%2Fadmin%2Femployees/);
  await cafe.look(hr, 'login');
  await hr.getByLabel('Username').fill('admin');
  await hr.getByLabel('Password', { exact: true }).fill('admin');
  await hr.getByLabel('Type the text shown above').fill('nope');
  await hr.getByRole('button', { name: 'Log in' }).click();
  await expect(hr.getByRole('alert')).toContainText('did not match');

  await cafe.login(hr, 'Super Admin', 'admin', 'admin');
  await expect(hr).toHaveURL(/\/admin\/employees/);
  await expect(hr.getByText('You are still using the default password')).toBeVisible();
  await cafe.look(hr, 'hr-employees-empty');
  await hr.getByRole('button', { name: 'Change password' }).click();
  await hr.getByLabel('Current password').fill('admin');
  await hr.getByLabel('New password').fill('hr-strong-pass');
  await cafe.look(hr, 'account');
  await dialog(hr).getByRole('button', { name: 'Change password' }).click();
  await expect(hr.getByText('You are still using the default password')).toHaveCount(0);

  await hr.getByRole('button', { name: 'Add email' }).click();
  await hr.getByLabel('Your email').fill('hr@example.com');
  await dialog(hr).getByRole('button', { name: 'Save email' }).click();
  await expect(hr.getByRole('button', { name: 'Add email' })).toHaveCount(0);
});

test('HR adds employees and a vendor', async ({ cafe }) => {
  await hr.getByRole('button', { name: 'Add employee' }).click();
  await hr.getByLabel('Name', { exact: true }).fill('Asha Patil');
  await hr.getByLabel('Designation').fill('Manager');
  await hr.getByLabel('Department').selectOption('Finance');
  await hr.getByLabel('Employee ID').fill('M-101');
  await hr.getByLabel('Email').fill('asha@example.com');
  await hr.getByLabel('Username').fill('asha');
  await hr.getByLabel('Password').fill('short');
  await hr.getByRole('button', { name: /Add employee and credit ₹1,600/ }).click();
  await expect(hr.getByLabel('Password')).toHaveAttribute('aria-invalid', 'true');
  await cafe.look(hr, 'hr-employee-form');
  await hr.getByLabel('Password').fill('asha-pass-1');
  await hr.getByRole('button', { name: /Add employee and credit ₹1,600/ }).click();
  await expect(hr.getByText('Login: asha')).toBeVisible();

  await hr.getByRole('button', { name: 'Add employee' }).click();
  await hr.getByLabel('Name', { exact: true }).fill('Ravi Kumar Venkatasubramanian Iyer');
  await hr.getByLabel('Designation').fill('Deputy General Manager');
  await hr.getByLabel('Department').selectOption('Systems/O&M');
  await hr.getByLabel('No MMRC ID').check();
  await expect(hr.getByLabel('Employee ID')).toHaveValue('ravi.iyer');
  await hr.getByLabel('Email').fill('ravi@example.com');
  await hr.getByLabel('Has Sodexo').check();
  await hr.getByLabel('Username').fill('ravi');
  await hr.getByLabel('Password').fill('ravi-pass-1');
  await hr.getByRole('button', { name: /Add employee and credit ₹600/ }).click();
  await expect(hr.getByText('Login: ravi')).toBeVisible();
  await cafe.look(hr, 'hr-employees');

  await hr.goto('/admin/vendors');
  await hr.getByRole('button', { name: 'Add vendor' }).click();
  await hr.getByLabel('Business name').fill('Metro Foods');
  await hr.getByLabel('Contact person').fill('Suresh Naik');
  await hr.getByLabel('Phone').fill('98200 00000');
  await hr.getByLabel('Email').fill('accounts@metrofoods.example');
  await hr.getByLabel('Username').fill('metrofoods');
  await hr.getByLabel('Password').fill('metro-pass-1');
  await dialog(hr).getByRole('button', { name: 'Add vendor' }).click();
  await expect(hr.getByText('Login: metrofoods')).toBeVisible();
  await cafe.look(hr, 'hr-vendors');
});

test('the caterer asks for items, HR decides, and the café opens', async ({ cafe }) => {
  await cafe.login(caterer, 'Caterer', 'metrofoods', 'metro-pass-1');
  await cafe.look(caterer, 'caterer-notifications-empty');
  await caterer.goto('/caterer/today');
  await caterer.getByRole('link', { name: 'Go to Change menu' }).click();
  await hr.goto('/admin/food-requests');
  await expect(hr.getByText('Nothing waiting for you')).toBeVisible();

  const items = [['Poha', '25', 'Food'], ['Veg Thali', '120', 'Food'], ['Masala Tea', '10', 'Tea'], ['Gold Coffee', '500', 'Tea']] as const;
  for (const [name, price, category] of items) {
    await caterer.getByRole('button', { name: 'Add item' }).click();
    await caterer.getByLabel('Item name').fill(name);
    await caterer.getByLabel('Price').fill(price);
    await dialog(caterer).getByText(category, { exact: true }).click();
    if (name === 'Poha') await cafe.look(caterer, 'caterer-add-item');
    await caterer.getByRole('button', { name: 'Send to HR for approval' }).click();
    await expect(dialog(caterer)).toHaveCount(0);
  }

  // The requests reach HR's open page without a reload.
  await expect(hr.getByRole('button', { name: 'Approve' })).toHaveCount(4);
  await cafe.look(hr, 'hr-food-requests');
  const card = (name: string) => hr.locator('div.rounded-2xl').filter({ hasText: name });
  await card('Gold Coffee').getByRole('button', { name: 'Reject' }).click();
  await hr.getByLabel('Reason').fill('The price is too high');
  await cafe.look(hr, 'hr-reject');
  await dialog(hr).getByRole('button', { name: 'Reject' }).click();
  for (const left of [3, 2, 1]) {
    await expect(hr.getByRole('button', { name: 'Approve' })).toHaveCount(left);
    await hr.getByRole('button', { name: 'Approve' }).first().click();
  }
  await expect(hr.getByText('Nothing waiting for you')).toBeVisible();

  await expect(caterer.getByText('HR: The price is too high')).toBeVisible();
  await expect(caterer.getByRole('button', { name: 'Edit Masala Tea' })).toBeVisible();
  await cafe.look(caterer, 'caterer-change-menu');

  await caterer.goto('/caterer/today');
  const meals = (name: string) => caterer.getByRole('group', { name });
  await meals('Poha').getByText('Breakfast').click();
  await meals('Poha').getByText('Snacks').click();
  await meals('Veg Thali').getByText('Lunch').click();
  await meals('Masala Tea').getByText('All day').click();
  await caterer.getByRole('button', { name: 'Open café' }).click();
  await expect(caterer.getByText('Open', { exact: true })).toBeVisible();
  await cafe.look(caterer, 'caterer-today');
});

test('a deleted employee is signed out at once', async ({ cafe, browser }) => {
  const ravi = await cafe.open(browser);
  await cafe.login(ravi, 'Employee', 'ravi', 'ravi-pass-1');
  await hr.goto('/admin/employees');
  await hr.getByRole('button', { name: 'Delete Ravi Kumar Venkatasubramanian Iyer' }).click();
  await cafe.look(hr, 'hr-delete');
  await dialog(hr).getByRole('button', { name: 'Delete employee' }).click();
  await expect(ravi).toHaveURL(/\/login/);
  await hr.getByText('Deleted', { exact: true }).click();
  await expect(hr.getByRole('button', { name: 'Bring back' })).toBeVisible();
  await cafe.look(hr, 'hr-employees-deleted');
});

test('logging out leaves nothing behind for the Back button', async () => {
  await caterer.goto('/caterer/history');
  await caterer.getByRole('button', { name: 'account of Metro Foods' }).click();
  await caterer.getByRole('button', { name: 'Log out' }).click();
  await expect(caterer).toHaveURL(/\/login$/);
  await caterer.goBack();
  await expect(caterer).toHaveURL(/\/login/);
});

test('every page fits the screen and passes the accessibility checks', async ({ cafe }) => {
  expect(cafe.problems).toEqual([]);
});

test('a flagged import row opens the Add employee form with its values', async ({ cafe }) => {
  await hr.goto('/admin/employees');
  await hr.getByRole('button', { name: 'Import employees' }).click();
  await hr.getByLabel('Employee file').setInputFiles({
    name: 'employees.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Name,Employee ID,Designation,Department,Email,Has Sodexo,Username,Password\nMeena Rao,M-900,,FINANCE,meena@example.com,No,meena,meena-pass-1'),
  });
  await cafe.look(hr, 'hr-import-flagged');
  await hr.getByRole('button', { name: 'Fill details for row 2' }).click();
  const form = hr.getByRole('dialog', { name: 'Add employee' });
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Meena Rao');
  await expect(form.getByLabel('Department')).toHaveValue('Finance');
  await expect(form.getByLabel('Username')).toHaveValue('meena');
  await expect(form).toContainText('Designation is required');
  await cafe.look(hr, 'hr-import-fill');
  await form.getByLabel('Designation').fill('Clerk');
  await form.getByRole('button', { name: /Add employee and credit/ }).click();
  await expect(form).toHaveCount(0);
  await expect(dialog(hr)).toContainText('Created');
  await expect(hr.getByRole('button', { name: 'Fill details for row 2' })).toHaveCount(0);
  expect(cafe.problems).toEqual([]);
});
