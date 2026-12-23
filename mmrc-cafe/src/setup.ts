import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import argon2 from 'argon2';
import pg from 'pg';

async function connect(url: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

if (!existsSync('.env')) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const pw = encodeURIComponent(await rl.question('Type your PostgreSQL password, then press Enter: '));
  rl.close();
  await (await connect(`postgres://postgres:${pw}@localhost:5432/postgres`)).end(); // stops here if wrong
  const app = randomBytes(12).toString('hex');
  writeFileSync('.env', `NODE_ENV=development
UV_THREADPOOL_SIZE=8
ENABLE_TEST_LOGIN=true
MIGRATE_URL=postgres://postgres:${pw}@localhost:5432/cafe
DATABASE_URL=postgres://cafe_app:${app}@localhost:5432/cafe
APP_DB_PASSWORD=${app}
HASH_SECRET=${randomBytes(32).toString('hex')}
`);
}
process.loadEnvFile();

const url = process.env.MIGRATE_URL!;
const server = await connect(url.replace(/\/cafe$/, '/postgres'));
if (!(await server.query(`SELECT 1 FROM pg_database WHERE datname = 'cafe'`)).rowCount) await server.query('CREATE DATABASE cafe');
await server.end();

const db = await connect(url);
await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
for (const name of readdirSync('migrations').sort()) {
  if ((await db.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name])).rowCount) continue;
  await db.query('BEGIN');
  await db.query(readFileSync(`migrations/${name}`, 'utf8'));
  await db.query('INSERT INTO schema_migrations VALUES ($1)', [name]);
  await db.query('COMMIT');
}
await db.query(`ALTER ROLE cafe_app PASSWORD ${db.escapeLiteral(process.env.APP_DB_PASSWORD!)}`);

if (process.argv.includes('--keep-admin')) { await db.end(); console.log('Database updated'); process.exit(0); }
// running setup again gives admin a new temporary password (use this if it is lost)
const temp = randomBytes(6).toString('hex');
const hash = await argon2.hash(temp, { secret: Buffer.from(process.env.HASH_SECRET!), memoryCost: 19456, timeCost: 2, parallelism: 1 });
const { rows } = await db.query(
  `INSERT INTO users (account_type, name, username, password_hash, must_change) VALUES ('LOCAL', 'HR Admin', 'admin', $1, true)
   ON CONFLICT (username) DO UPDATE SET password_hash = $1, must_change = true, pw_fails = 0, pw_locked_until = NULL
   RETURNING id`, [hash]);
await db.query(`INSERT INTO user_roles VALUES ($1,'ADMIN'), ($1,'EMPLOYEE') ON CONFLICT DO NOTHING`, [rows[0].id]);
await db.end();
console.log(`\nDONE\nUser ID: admin\nTemporary password: ${temp}\n`);
