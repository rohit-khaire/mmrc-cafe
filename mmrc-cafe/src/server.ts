import { app } from './app';
import { ensureWallets } from './wallet';
await ensureWallets(); // fills any wallets missed while the server was off
app.listen(3000, () => console.log('MMRC Café API on http://localhost:3000'));
