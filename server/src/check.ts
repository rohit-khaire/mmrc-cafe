import { loadConfig } from './config.ts';
import { createPool } from './db.ts';
import { runBalanceCheck } from './money/balanceCheck.ts';

// Compares every balance with its transactions, for example after restoring a backup.
const pool = createPool(loadConfig(process.env).databaseUrl);
const { accountsChecked, mismatches, details } = await runBalanceCheck(pool, new Date());
console.log(mismatches === 0 ? `OK: all ${accountsChecked} accounts match their transactions.` : JSON.stringify(details, null, 2));
await pool.end();
process.exitCode = mismatches === 0 ? 0 : 1;
