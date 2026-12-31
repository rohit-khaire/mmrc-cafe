import { chromium, type Browser, type Page } from '@playwright/test';
import { readSheet } from 'read-excel-file/node';
import { runBalanceCheck } from '../server/src/money/balanceCheck.ts';
import { openCafe } from '../server/test/helpers.ts';
import { expect, qrVideo, test } from './cafe.ts';

// One day at an open café, in order. HR, the caterer and two employees each have their own browser window.
test.describe.configure({ mode: 'serial' });

let hr: Page;
let caterer: Page;
let asha: Page;
let ravi: Page;
let payPath: string;

test.beforeAll(async ({ cafe, browser }) => {
  const { rows } = await cafe.db.pool.query(`SELECT id FROM users WHERE username = 'admin'`);
  const admin = await cafe.as(rows[0].id);
  await admin.post('/admin/employees', { name: 'Asha Patil', designation: 'Manager', department: 'Finance', email: 'asha@example.com', username: 'asha', password: 'asha-pass-1', isSodexo: false });
  await admin.post('/admin/employees', { name: 'Ravi Kumar Venkatasubramanian Iyer', designation: 'Deputy General Manager', department: 'Systems/O&M', email: 'ravi@example.com', username: 'ravi', password: 'ravi-pass-1', isSodexo: true });
  const vendor = await admin.post('/admin/caterers', { businessName: 'Metro Foods', email: 'metro@example.com', username: 'metrofoods', password: 'metro-pass-1' });
  await openCafe(cafe, vendor.body.id, [
    { name: 'Poha', category: 'food', price: 2500 }, { name: 'Veg Thali', category: 'food', price: 12_000, meal: 'lunch' }, { name: 'Masala Tea', category: 'tea', price: 1000 },
  ]);

  [hr, caterer, asha, ravi] = await Promise.all([cafe.open(browser), cafe.open(browser), cafe.open(browser), cafe.open(browser)]);
  await cafe.login(caterer, 'Caterer', 'metrofoods', 'metro-pass-1');
  await cafe.login(hr, 'Super Admin', 'admin', 'admin');
});

const wallet = (page: Page, name: 'Food' | 'Tea') => page.locator('header dl > div').filter({ hasText: name });
const dialog = (page: Page) => page.getByRole('dialog');
/** Picks inside the form, because the wallet balances at the top also say Food and Tea. */
const payFor = (page: Page, what: 'Tea' | 'Both') => page.getByRole('group', { name: 'What are you paying for?' }).getByText(what, { exact: true }).click();

test('an employee orders to the cabin and both sides follow the delivery', async ({ cafe, isMobile }) => {
  await caterer.goto('/caterer');
  await cafe.login(asha, 'Employee', 'asha', 'asha-pass-1');
  await expect(wallet(asha, 'Food')).toContainText('₹1,000');
  await expect(wallet(asha, 'Tea')).toContainText('₹600');

  // Other people's pages lead back to one's own.
  await asha.goto('/admin/reports');
  await expect(asha).toHaveURL(`${cafe.url}/`);

  await asha.getByRole('button', { name: 'Add Poha' }).first().click();
  await asha.getByRole('button', { name: 'One more Poha' }).first().click();
  await asha.getByRole('button', { name: 'Add Masala Tea' }).click();
  await cafe.look(asha, 'employee-menu');
  if (isMobile) await asha.getByRole('link', { name: /3 items · ₹60/ }).click();
  await asha.getByLabel('Deliver to').fill('Cabin 4, 3rd floor');
  if (isMobile) await cafe.look(asha, 'employee-cart');
  await asha.getByRole('button', { name: 'Pay ₹60' }).click();
  await expect(asha).toHaveURL(/\/orders/);
  await expect(wallet(asha, 'Food')).toContainText('₹950');
  await expect(wallet(asha, 'Tea')).toContainText('₹590');

  await expect(caterer.getByText('Cabin 4, 3rd floor')).toBeVisible();
  await cafe.look(caterer, 'caterer-orders');
  await caterer.getByRole('button', { name: 'Out for Delivery' }).click();
  await expect(asha.getByRole('button', { name: 'I have received it' })).toBeVisible();
  await cafe.look(asha, 'employee-orders');
  await asha.getByRole('button', { name: 'I have received it' }).click();
  await expect(caterer.getByText('No orders waiting')).toBeVisible();
  await caterer.getByText('Completed', { exact: true }).click();
  await expect(caterer.getByText('Online · Delivered', { exact: true })).toBeVisible();
  await cafe.look(caterer, 'caterer-finished');
});

test('the QR code prints on one page, and scanning it with a camera pays for food and tea', async ({ cafe }, info) => {
  await caterer.goto('/caterer/qr');
  await expect(caterer.getByAltText('QR code for paying Metro Foods')).toBeVisible();
  await cafe.look(caterer, 'caterer-qr');
  const pdf = (await caterer.pdf({ preferCSSPageSize: true, path: info.outputPath('qr.pdf') })).toString('latin1');
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  payPath = new URL((await caterer.getByText(/^Opens http/).textContent())!.replace('Opens ', '')).pathname;

  await caterer.goto('/caterer');
  await caterer.getByText('Counter Orders', { exact: true }).click();
  await expect(caterer.getByText('No counter payments today')).toBeVisible();

  const video = info.outputPath('qr.y4m');
  qrVideo(cafe.url + payPath, video);
  const camera: Browser = await chromium.launch({
    channel: info.project.use.channel, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
  });
  try {
    const phone = await cafe.open(camera);
    await cafe.login(phone, 'Employee', 'asha', 'asha-pass-1');
    await phone.getByRole('link', { name: 'Scan & Order' }).first().click();
    await expect(phone).toHaveURL(cafe.url + payPath, { timeout: 15_000 });
    await expect(phone.getByRole('heading', { name: 'Pay Metro Foods' })).toBeVisible();
    await payFor(phone, 'Both');
    await phone.getByLabel('Food amount').fill('920');
    await phone.getByLabel('Tea amount').fill('20');
    await cafe.look(phone, 'employee-pay');
    await phone.getByRole('button', { name: 'Pay ₹940' }).click();
    await expect(phone.getByRole('heading', { name: 'Paid to Metro Foods' })).toBeVisible();
    await expect(phone.getByText('Asha Patil')).toBeVisible();
    await cafe.look(phone, 'employee-paid');
  } finally {
    await camera.close();
  }
  await expect(caterer.getByText('₹920')).toBeVisible();
  await cafe.look(caterer, 'caterer-counter');
});

test('without a camera, the scan page says what to do', async ({ cafe }) => {
  await asha.goto('/scan');
  await expect(asha.getByText("The camera can't be used here")).toBeVisible();
  await cafe.look(asha, 'employee-scan-no-camera');
});

test('paying more than the wallet holds needs a clear yes', async ({ cafe }) => {
  await asha.goto(payPath);
  await expect(wallet(asha, 'Food')).toContainText('₹30');
  await asha.getByLabel('Food amount').fill('50');
  await expect(asha.getByRole('button', { name: 'Pay ₹50' })).toBeDisabled();
  await cafe.look(asha, 'employee-pay-outstanding');
  await asha.getByLabel('I agree to pay ₹20').check();
  await asha.getByRole('button', { name: 'Pay ₹50' }).click();
  await expect(asha.getByText('₹20 was added to your outstanding')).toBeVisible();
  await asha.getByRole('link', { name: 'Done' }).click();
  await expect(asha.locator('header dl')).toContainText('₹20');
  await cafe.look(asha, 'employee-menu-owing');
});

/** The server does the payment, and the phone never hears about it. */
const loseReplies = (page: Page, address: string) => page.route(address, async (route) => {
  if (route.request().method() !== 'POST') return route.fallback();
  await route.fetch();
  await route.abort();
});

test('a payment whose reply is lost is charged once, whether the person taps again or reloads', async ({}) => {
  const loseReply = () => loseReplies(asha, '**/api/employee/pay/**');
  await asha.goto(payPath);
  await payFor(asha, 'Tea');
  await asha.getByLabel('Tea amount').fill('10');
  await loseReply();
  await asha.getByRole('button', { name: 'Pay ₹10' }).click();
  await expect(asha.getByRole('alert')).toContainText('you will not be charged twice');
  await asha.unroute('**/api/employee/pay/**');
  await asha.getByRole('button', { name: 'Pay ₹10' }).click();
  await expect(asha.getByRole('heading', { name: 'Paid to Metro Foods' })).toBeVisible();
  await asha.getByRole('link', { name: 'Done' }).click();
  await expect(wallet(asha, 'Tea')).toContainText('₹560');

  await asha.goto(payPath);
  await payFor(asha, 'Tea');
  await asha.getByLabel('Tea amount').fill('10');
  await loseReply();
  await asha.getByRole('button', { name: 'Pay ₹10' }).click();
  await expect(asha.getByRole('alert')).toBeVisible();
  await asha.unroute('**/api/employee/pay/**');
  await asha.reload();
  await expect(asha.getByText('Your last payment of ₹10 did go through.')).toBeVisible();
  await expect(wallet(asha, 'Tea')).toContainText('₹550');
});

test('someone who leaves before the reply comes is told about that payment before they can pay again', async ({}) => {
  const fillTen = async () => {
    await asha.goto(payPath);
    await payFor(asha, 'Tea');
    await asha.getByLabel('Tea amount').fill('10');
  };
  const pay = asha.getByRole('button', { name: 'Pay ₹10' });
  // The connection is so bad that asking about the payment fails too.
  await asha.route('**/api/employee/receipts/**', (route) => route.abort());
  await loseReplies(asha, '**/api/employee/pay/**');
  await fillTen();
  await pay.click();
  await expect(asha.getByRole('alert')).toBeVisible();
  await fillTen(); // scans again, as if nothing had happened
  await asha.unroute('**/api/employee/pay/**');
  await asha.unroute('**/api/employee/receipts/**');
  await pay.click();
  await expect(asha.getByRole('alert')).toContainText('Your last payment of ₹10 to Metro Foods did go through, so nothing was charged now');
  await expect(wallet(asha, 'Tea')).toContainText('₹540');

  // Next, the reply is only slow, and the person moves to another page without waiting.
  const wentThrough = asha.getByText('Your last payment of ₹10 did go through.');
  await expect(wentThrough).toHaveCount(0); // the message above has left the screen
  await asha.route('**/api/employee/receipts/**', (route) => route.abort());
  await asha.route('**/api/employee/pay/**', async (route) => {
    const response = await route.fetch();
    await new Promise((done) => setTimeout(done, 1500));
    await route.fulfill({ response });
  });
  await pay.click();
  await asha.getByRole('link', { name: 'All Transactions' }).locator('visible=true').click();
  await expect(wentThrough).toBeVisible();
  await expect(wallet(asha, 'Tea')).toContainText('₹530');
  await asha.unroute('**/api/employee/pay/**');
  await asha.unroute('**/api/employee/receipts/**');
});

test('a request to an employee can be changed, accepted, declined and withdrawn', async ({ cafe }) => {
  const send = async (teas: number) => {
    await caterer.goto('/caterer/request');
    await caterer.getByLabel('Who is this for?').fill('asha');
    await caterer.getByRole('button', { name: /Asha Patil/ }).click();
    for (let i = 0; i < teas; i += 1) await caterer.getByRole('button', { name: 'One more Masala Tea' }).click();
    await caterer.getByLabel('Peon Name (who collected)').fill('Ramesh');
    if (teas === 3) await cafe.look(caterer, 'caterer-send-request');
    await caterer.getByRole('button', { name: `Send Request on Behalf of Asha Patil – ₹${teas * 10}` }).click();
    await expect(caterer.getByText('Request sent to Asha Patil')).toBeVisible();
  };
  await asha.goto('/notifications');
  await cafe.look(asha, 'employee-notifications-empty');
  await send(3);
  await expect(asha.getByText('Metro Foods asks for ₹30')).toBeVisible();
  await cafe.look(asha, 'employee-notifications');
  await asha.getByRole('button', { name: 'Modify' }).click();
  await asha.getByRole('button', { name: 'One less Masala Tea' }).click();
  await asha.getByLabel('Reason').fill('Only two were ordered');
  await cafe.look(asha, 'employee-modify');
  await asha.getByRole('button', { name: 'Save Changes' }).click();
  await asha.getByRole('button', { name: 'Accept and pay ₹20' }).click();
  await expect(asha.getByText('Accepted', { exact: true })).toBeVisible();
  await expect(wallet(asha, 'Tea')).toContainText('₹510');

  await send(1);
  await asha.getByRole('button', { name: 'Decline' }).click();
  await asha.getByLabel('Reason').fill('I did not send anyone');
  await dialog(asha).getByRole('button', { name: 'Decline' }).click();
  await expect(asha.getByText('Your reason: I did not send anyone')).toBeVisible();

  await send(2);
  await caterer.getByRole('button', { name: 'Withdraw' }).click();
  await dialog(caterer).getByRole('button', { name: 'Withdraw' }).click();
  await expect(caterer.getByText('Withdrawn', { exact: true })).toBeVisible();
  await cafe.look(caterer, 'caterer-requests');
  await expect(asha.getByText('Withdrawn by the Caterer')).toBeVisible();
  await cafe.look(asha, 'employee-notifications-past');
  await expect(wallet(asha, 'Tea')).toContainText('₹510');
});

test('the caterer cancels an order and the money comes back', async ({ cafe, isMobile }) => {
  await caterer.goto('/caterer');
  await cafe.login(ravi, 'Employee', 'ravi', 'ravi-pass-1');
  await expect(wallet(ravi, 'Tea')).toContainText('₹600');
  await expect(wallet(ravi, 'Food')).toHaveCount(0);
  await ravi.getByRole('button', { name: 'Add Masala Tea' }).click();
  if (isMobile) await ravi.getByRole('link', { name: /View Cart/ }).click();
  await ravi.getByLabel('Deliver to').fill('Depot office, Aarey, second building behind the workshop');
  // The reply is lost here too. After a reload the cart is empty, so the same order isn't placed again.
  await loseReplies(ravi, '**/api/employee/orders');
  await ravi.getByRole('button', { name: 'Pay ₹10' }).click();
  await expect(ravi.getByRole('alert')).toContainText('you will not be charged twice');
  await ravi.unroute('**/api/employee/orders');
  await ravi.reload();
  await expect(ravi.getByText('Your last payment of ₹10 did go through.')).toBeVisible();
  await expect(ravi.getByText('Your cart is empty').locator('visible=true')).toBeVisible();
  await ravi.goto('/orders');
  await caterer.getByRole('button', { name: 'Cancel' }).click();
  await caterer.getByLabel('Reason').fill('The milk is finished');
  await cafe.look(caterer, 'caterer-cancel');
  await caterer.getByRole('button', { name: 'Cancel Order' }).click();
  await expect(ravi.getByText('Cancelled by Metro Foods: The milk is finished')).toBeVisible();
  await expect(wallet(ravi, 'Tea')).toContainText('₹600');
  await cafe.look(ravi, 'employee-orders-cancelled');
});

test('the caterer collects the outstanding in two parts', async ({ cafe }) => {
  await caterer.goto('/caterer/dashboard');
  await cafe.look(caterer, 'caterer-dashboard');
  await caterer.getByRole('button', { name: 'Mark as Collected' }).click();
  await caterer.getByLabel('Amount Collected').fill('25');
  await expect(caterer.getByText('This is more than the ₹20 owed')).toBeVisible();
  await caterer.getByLabel('Amount Collected').fill('5');
  await cafe.look(caterer, 'caterer-collect');
  await caterer.getByRole('button', { name: 'Record ₹5 as collected' }).click();
  await expect(caterer.getByText('₹15').first()).toBeVisible();
  await caterer.getByRole('button', { name: 'Mark as Collected' }).click();
  await caterer.getByRole('button', { name: 'Record ₹15 as collected' }).click();
  await expect(caterer.getByText('Nothing to collect')).toBeVisible();

  await caterer.goto('/caterer/history');
  await caterer.getByText('Outstanding Collected').first().click();
  await cafe.look(caterer, 'caterer-history');
  await asha.goto('/history');
  await asha.getByText('Cabin Order', { exact: false }).first().click();
  await cafe.look(asha, 'employee-history');
});

test('HR sees exactly what to pay, and every report agrees', async ({ cafe }) => {
  // Wallets paid 50 + 10 (order), 920 + 20, 30 (of 50), 10, 10, 10, 10, 20 and 10, of which 10 was refunded.
  await hr.goto('/admin/reports');
  await expect(hr.getByText('MMRC owes Metro Foods')).toBeVisible();
  await expect(hr.getByText('₹1,090', { exact: true }).first()).toBeVisible();
  await hr.getByRole('button', { name: /Check Now/ }).click({ timeout: 2_000 }).catch(() => undefined); // shown once a check has run
  await cafe.look(hr, 'hr-report-payable');

  const [file] = await Promise.all([hr.waitForEvent('download'), hr.getByRole('link', { name: 'Excel' }).click()]);
  const rows = (await readSheet(await file.path())).flat();
  expect(rows).toContain(1090);

  for (const [tab, name] of [['Employee Usage', 'usage'], ['Monthly Summary', 'summary'], ['Outstanding', 'outstanding'], ['Transactions', 'transactions']] as const) {
    await hr.getByRole('tab', { name: tab }).click();
    await expect(hr.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
    await cafe.look(hr, `hr-report-${name}`);
  }
  await hr.getByRole('tab', { name: 'Monthly Summary' }).click();
  await expect(hr.getByText('Totals Agree', { exact: true }).locator('visible=true')).toBeVisible();
  await hr.getByRole('button', { name: 'January 2027' }).locator('visible=true').click();
  await expect(hr.getByRole('tab', { name: 'Transactions' })).toHaveAttribute('aria-selected', 'true');

  await hr.getByRole('tab', { name: 'Caterer Payable' }).click();
  await hr.getByRole('button', { name: '15 Jan 2027' }).locator('visible=true').click();
  await expect(hr.getByRole('tab', { name: 'Transactions' })).toHaveAttribute('aria-selected', 'true');
  await hr.goBack();
  await expect(hr.getByText('MMRC owes Metro Foods')).toBeVisible();

  const check = await runBalanceCheck(cafe.db.pool, cafe.clock.now());
  expect(check.mismatches).toBe(0);
  await hr.reload();
  await expect(hr.getByText(/accounts match their transactions/)).toBeVisible();
});

test('a balance that does not match its transactions is shown in red', async ({ cafe }) => {
  await cafe.db.pool.query(`UPDATE employee_accounts SET tea_paise = tea_paise + 500 WHERE employee_id = (SELECT id FROM users WHERE username = 'asha')`);
  await hr.getByRole('button', { name: 'Check Now' }).click();
  await expect(hr.getByRole('alert')).toContainText('1 balance does not match');
  await cafe.look(hr, 'hr-report-mismatch');
});

test('every page fits the screen and passes the accessibility checks', async ({ cafe }) => {
  expect(cafe.problems).toEqual([]);
});
