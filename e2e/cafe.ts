import { mkdirSync, writeFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Browser, type Page } from '@playwright/test';
import { create } from 'qrcode';
import { seedAdmin } from '../server/src/seed.ts';
import { testApp, type TestApp } from '../server/test/helpers.ts';

export interface Cafe extends TestApp {
  url: string;
  /** A separate browser window with its own login. */
  open(browser: Browser): Promise<Page>;
  login(page: Page, role: 'Employee' | 'Caterer' | 'Super Admin', username: string, password: string): Promise<void>;
  /** Checks the page for sideways scrolling and accessibility problems, and keeps a picture of it. */
  look(page: Page, name: string): Promise<void>;
  /** What `look` found. The last test expects it to be empty. */
  problems: string[];
}

/** A real server with its own throwaway database, one for each screen size. */
export const test = base.extend<object, { cafe: Cafe }>({
  cafe: [async ({}, use, info) => {
    const port = 4110 + info.parallelIndex;
    const url = `http://localhost:${port}`;
    const t = await testApp('2027-01-15T06:00:00Z', url); // 11:30 in Mumbai
    const start = t.clock.now().getTime() - Date.now();
    t.clock.now = () => new Date(Date.now() + start); // the time moves on, as it does for real
    await seedAdmin(t.db.pool);
    const server = t.app.listen(port);
    const shots = `e2e/shots/${info.project.name}`;
    mkdirSync(shots, { recursive: true });
    const { viewport, deviceScaleFactor, isMobile, hasTouch, locale, timezoneId } = info.project.use;

    const problems: string[] = [];

    await use({
      ...t, url, problems,
      async open(browser) {
        const context = await browser.newContext({ baseURL: url, viewport, deviceScaleFactor, isMobile, hasTouch, locale, timezoneId, permissions: ['camera'] });
        await context.clock.install({ time: t.clock.now() });
        const page = await context.newPage();
        page.on('pageerror', (error) => { throw error; });
        return page;
      },
      async login(page, role, username, password) {
        await page.goto(page.url().includes('/login') ? page.url() : '/login');
        await expect(page.getByAltText(/^Captcha/)).toBeVisible();
        const { rows } = await t.db.pool.query(`SELECT answer FROM captchas ORDER BY expires_at DESC LIMIT 1`);
        await page.getByText(role, { exact: true }).click();
        await page.getByLabel('Username').fill(username);
        await page.getByLabel('Password', { exact: true }).fill(password);
        await page.getByLabel('Type the text shown above').fill(rows[0].answer);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).not.toHaveURL(/login/);
      },
      async look(page, name) {
        await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toHaveCount(0);
        await page.evaluate(() => Promise.all(document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => null))));
        await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
        const { page: wide, screen } = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, screen: innerWidth }));
        if (wide > screen) problems.push(`${name} scrolls sideways: ${wide} > ${screen}`);
        const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
        problems.push(...violations.map((v) => `${name}, ${v.id}: ${v.nodes.map((node) => node.target.join(' ')).join(' | ')}`));
      },
    });
    t.deps.events.closeAll();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await t.db.close();
  }, { scope: 'worker' }],
});

/** A short video of a QR code, which the browser uses as its camera. */
export function qrVideo(text: string, path: string): void {
  const { modules } = create(text, { errorCorrectionLevel: 'Q' });
  const [width, height, dot] = [640, 480, Math.floor(400 / modules.size)];
  const luma = Buffer.alloc(width * height, 235);
  const left = Math.floor((width - modules.size * dot) / 2);
  const top = Math.floor((height - modules.size * dot) / 2);
  for (let y = 0; y < modules.size * dot; y += 1) {
    for (let x = 0; x < modules.size * dot; x += 1) {
      if (modules.get(Math.floor(y / dot), Math.floor(x / dot))) luma[(top + y) * width + left + x] = 16;
    }
  }
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, Buffer.alloc((width * height) / 2, 128)]);
  writeFileSync(path, Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`), frame, frame, frame]));
}

export { expect };
