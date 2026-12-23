const [userId, password] = process.argv.slice(2);
const base = 'http://localhost:3000';
const login = await fetch(`${base}/auth/login`, {
  method: 'POST', body: JSON.stringify({ userId, password }),
  headers: { 'content-type': 'application/json', 'x-requested-with': 'mmrc-cafe' },
});
if (!login.ok) throw new Error('Sign-in failed. Check the User ID and password.');
const cookie = login.headers.getSetCookie()[0].split(';')[0];
const start = Date.now();
const results = await Promise.all(Array.from({ length: 500 }, () =>
  fetch(`${base}/api/me`, { headers: { cookie } }).then((r) => r.ok, () => false)));
console.log(`${results.filter(Boolean).length} of 500 requests succeeded in ${Date.now() - start} ms`);
