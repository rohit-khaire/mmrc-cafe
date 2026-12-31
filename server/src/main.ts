import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createPool } from './db.ts';
import type { Deps } from './deps.ts';
import { EventHub } from './events.ts';
import { startLoop } from './jobs/loop.ts';
import { createMailer } from './jobs/mailer.ts';
import { migrate } from './migrate.ts';
import { seedAdmin } from './seed.ts';

const config = loadConfig(process.env);
const pool = createPool(config.databaseUrl);
await migrate(pool);
await seedAdmin(pool);

const deps: Deps = { pool, config, clock: { now: () => new Date() }, events: new EventHub(), mailer: createMailer(config) };
if (!/^(https:|http:\/\/localhost)/.test(config.publicUrl)) {
  console.warn(`PUBLIC_URL is ${config.publicUrl}. Without https, logins are not protected and phones refuse to open the camera.`);
}
if (!deps.mailer) console.warn('SMTP_URL is not set: auto-accept emails are recorded but not sent.');

const server = createApp(deps).listen(config.port, (error) => {
  if (error) throw error;
  console.log(`MMRC Café is running on port ${config.port}. Employees open ${config.publicUrl}`);
});
const stopLoop = startLoop(deps);

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  // Payments in progress finish first. Anything still open after 10 seconds is cut off.
  const closed = new Promise((done) => server.close(done));
  deps.events.closeAll();
  setTimeout(() => server.closeAllConnections(), 10_000).unref();
  await Promise.all([closed, stopLoop()]);
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
