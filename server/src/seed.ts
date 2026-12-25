import { hash } from '@node-rs/argon2';
import type { Pool } from './db.ts';

/** Creates admin / admin on a new system. It must be changed before real use, and the site says so. */
export async function seedAdmin(pool: Pool): Promise<void> {
  const { rowCount } = await pool.query(`SELECT 1 FROM users WHERE role = 'super_admin'`);
  if (rowCount) return;
  await pool.query(
    `INSERT INTO users (role, username, password_hash, must_change_password)
     VALUES ('super_admin', 'admin', $1, true) ON CONFLICT DO NOTHING`,
    [await hash('admin')],
  );
}
