import React, { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';

const TEXT: Record<string, string> = {
  WRONG_PIN: 'Wrong PIN. After 5 wrong tries, wait 15 minutes.',
  PIN_LOCKED: 'Too many wrong PINs. Wait 15 minutes.',
  NO_COUNTER: 'No open counter has that code.',
  PRICE_CHANGED: 'A price changed. Open the menu again.',
  ITEM_GONE: 'An item is no longer sold. Open the menu again.',
  LIMIT_BLOCKED: 'Tea/coffee limit reached. Nothing was taken.',
  ALREADY_DECIDED: 'This item was already approved.',
  WRONG_LOGIN: 'Wrong User ID or password. After 5 wrong tries, wait 15 minutes.',
  ALREADY_EXISTS: 'That User ID already exists.',
  SIGN_IN: '',
  SIGNED_IN_ELSEWHERE: 'Signed in on another device. If this was not you, tell HR.',
  BAD_OR_EXPIRED_CODE: 'That code is wrong or has expired. Ask HR for a new one.',
  BAD_INPUT: 'Check what you typed. A User ID needs 3+ characters and a new password 8+.',
};

async function api(url: string, body?: object, extra?: Record<string, string>) {
  const res = await fetch(url, body && {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'x-requested-with': 'mmrc-cafe', ...extra },
  });
  const data = await res.json().catch(() => ({ error: 'Too many tries. Wait a minute.' }));
  if (!res.ok) throw new Error(TEXT[data.error] ?? data.error);
  return data;
}

type Props = { title: string; button: string; fields: string[][]; send: (v: any) => Promise<string | void> };
function Form({ title, button, fields, send }: Props) {
  const [message, setMessage] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      setMessage((await send(Object.fromEntries(new FormData(form)))) || '');
      form.reset();
    } catch (err) { setMessage((err as Error).message); }
  }
  return (
    <form onSubmit={submit}>
      <h2>{title}</h2>
      {fields.map(([name, label, type]) => (
        <label key={name}>{label}{type === 'category'
          ? <select name={name}><option value="FOOD">Food</option><option value="BEVERAGE">Tea/Coffee</option></select>
          : <input name={name} type={type || 'text'} step="any" required={type !== 'checkbox'} />}</label>
      ))}
      <button>{button}</button>
      <p role="status">{message}</p>
    </form>
  );
}

function Tabs({ items }: { items: [string, React.ReactNode][] }) {
  const [at, setAt] = useState(items[0][0]);
  return (
    <>
      {items.length > 1 && <nav>{items.map(([n]) => <button key={n} aria-current={n === at} onClick={() => setAt(n)}>{n}</button>)}</nav>}
      <div key={at}>{items.find(([n]) => n === at)?.[1]}</div>
    </>
  );
}

function Menu() {
  const { list, load, error } = useList('/api/vendor/menu');
  const [failed, setFailed] = useState('');
  const send = (url: string, body: object) => api(url, body).then(() => { setFailed(''); load(); }, (e) => setFailed(e.message));
  return (
    <>
      <h2>Today’s menu</h2>
      <button onClick={() => send('/api/vendor/menu/copy', {})}>Copy yesterday</button>
      <p role="status">{failed || error || (list.length ? '' : 'No approved items yet. Add them under Items.')}</p>
      <ul>{list.map((i) => (
        <li key={i.id}>
          <span>{i.name}<small>{i.available ? 'Selling today' : 'Not selling today'}</small></span>
          <form onSubmit={(e) => { e.preventDefault(); send('/api/vendor/menu', { itemId: i.id, price: Number(new FormData(e.currentTarget).get('price')), available: true }); }}>
            ₹<input name="price" aria-label={`Price of ${i.name}`} type="number" min="1" step="any" required defaultValue={i.price_paise / 100} />
            <button>{i.available ? 'Save price' : 'Publish'}</button>
            {i.available && <button type="button" onClick={() => send('/api/vendor/menu', { itemId: i.id, price: i.price_paise / 100, available: false })}>Sold out</button>}
          </form>
        </li>
      ))}</ul>
    </>
  );
}

function History() {
  const { list, error } = useList('/api/orders');
  return (
    <>
      <h2>Your orders</h2>
      <p role="status">{error || (list.length ? '' : 'No orders yet.')}</p>
      <ul>{list.map((o) => (
        <li key={o.id}>
          <span>{o.items.map((i: any) => `${i.qty} × ${i.name}`).join(', ')}
            <small>{new Date(o.created_at).toLocaleString('en-IN')}, token {o.token_no}, {o.txn_id}</small></span>
          <b>{rupees(o.total_paise)}</b>
        </li>
      ))}</ul>
    </>
  );
}

function Wallets() {
  const [list, setList] = useState<any[]>();
  const [error, setError] = useState('');
  useEffect(() => { api('/api/wallets').then(setList, (e) => setError(e.message)); }, []);
  if (!list) return <p role="status">{error || 'Loading balances…'}</p>;
  return (
    <div className="wallets">
      {list.map((w) => (
        <div key={w.category} className={w.category}>
          {w.category === 'FOOD' ? '🍽️ Food' : '☕ Tea/Coffee'}
          <b>₹{(w.available / 100).toLocaleString('en-IN')}</b>
        </div>
      ))}
    </div>
  );
}

const CAT: Record<string, string> = { FOOD: 'Food', BEVERAGE: 'Tea/Coffee' };
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;

function useList(url: string) {
  const [list, setList] = useState<any[]>([]);
  const [error, setError] = useState('');
  const load = () => api(url).then((d) => { setList(d); setError(''); }, (e) => setError(e.message));
  useEffect(() => { load(); }, []);
  return { list, load, error };
}

function Caterer() {
  const { list, load, error } = useList('/api/vendor/items');
  return (
    <>
      <Form title="Add an item" button="Send to HR"
        fields={[['name', 'Item name'], ['category', 'Type', 'category'], ['price', 'Price (₹)', 'number']]}
        send={async (v) => { await api('/api/vendor/items', v); await load(); return 'Sent to HR for approval.'; }} />
      <h2>Your items</h2>
      <button onClick={load}>Refresh</button>
      <p role="status">{error}</p>
      <ul>{list.map((i) => (
        <li key={i.id}>
          <span>{i.name}<small>{({ APPROVED: 'Approved', PENDING: 'Waiting for HR', RETIRED: 'Not approved' } as any)[i.approval]}</small></span>
          <b>{rupees(i.price_paise)}</b>
        </li>
      ))}</ul>
    </>
  );
}

function Approvals() {
  const { list, load, error } = useList('/api/admin/items');
  const approve = (id: string, category: string) =>
    api(`/api/admin/items/${id}/approve`, { category }).catch(() => {}).then(load);
  return (
    <>
      <h2>Items waiting for approval</h2>
      <button onClick={load}>Check for new items</button>
      <p role="status">{error || (list.length ? '' : 'Nothing is waiting.')}</p>
      <ul>{list.map((i) => (
        <li key={i.id}>
          <span>{i.name} {rupees(i.price_paise)}<small>Caterer says: {CAT[i.category]}</small></span>
          <span>{Object.keys(CAT).map((c) => <button key={c} onClick={() => approve(i.id, c)}>Approve as {CAT[c]}</button>)}<button onClick={() => api(`/api/admin/items/${i.id}/reject`, {}).catch(() => {}).then(load)}>Reject</button></span>
        </li>
      ))}</ul>
    </>
  );
}

const TITLE: Record<string, string> = { FOOD: '🍽️ FOOD', BEVERAGE: '☕ TEA / COFFEE', MIXED: '🍽️☕ MIXED' };

function Card({ o, children }: { o: any; children?: React.ReactNode }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const done = o.served_at || now - Date.parse(o.created_at) > 15 * 60_000;
  return (
    <div className={`card ${done ? 'done' : o.basket_type}`}>
      <h2>{TITLE[o.basket_type]}{done && (o.served_at ? ' (served)' : ' (expired)')}</h2>
      {o.items.map((i: any, n: number) => <p key={n}>{i.qty} × {i.name}</p>)}
      <p><b>{rupees(o.total_paise)}, Token {o.token_no}</b></p>
      <small>{o.name}, {o.txn_id}, {new Date(now).toLocaleTimeString()}</small>
      {o.flagged && <small>Large order: serve only these items</small>}
      {!done && children}
    </div>
  );
}

function Latest() {
  const { list, load } = useList('/api/orders/latest');
  useEffect(() => {
    if (!list?.id || list.served_at) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [list?.id, list?.served_at]);
  return list?.id ? <Card o={list} /> : null;
}

function Pay({ onPaid }: { onPaid: () => void }) {
  const [shop, setShop] = useState<any>();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [key, setKey] = useState('');
  const [only, setOnly] = useState('MIXED');
  const change = (id: string, n: number) => {
    setQty({ ...qty, [id]: Math.max(0, Math.min(20, (qty[id] || 0) + n)) });
    setKey(`${Date.now()}-${Math.random()}`);
  };
  if (!shop) return <Form key="code" title="Pay at the counter" button="Open menu" fields={[['code', 'Counter code']]}
    send={async (v) => { setShop({ ...(await api(`/api/counters/${v.code}`)), code: v.code }); setQty({}); }} />;
  const total = shop.items.reduce((s: number, i: any) => s + i.price_paise * (qty[i.id] || 0), 0);
  return (
    <>
      <h2>{shop.vendor}</h2>
      <nav>{Object.entries({ ...CAT, MIXED: 'Mixed' }).map(([k, label]) => <button key={k} aria-current={only === k} onClick={() => setOnly(k)}>{label}</button>)}</nav>
      {!shop.items.length && <p>Today’s menu is not published yet.</p>}
      <ul>{shop.items.filter((i: any) => only === 'MIXED' || i.category === only).map((i: any) => (
        <li key={i.id} className={i.eligible ? '' : 'off'}>
          <span>{i.name}<small>{rupees(i.price_paise)}{i.eligible ? '' : ' (not in your plan)'}</small></span>
          <span>
            <button disabled={!i.eligible} onClick={() => change(i.id, -1)}>−</button>
            {qty[i.id] || 0}{' '}
            <button disabled={!i.eligible} onClick={() => change(i.id, 1)}>+</button>
          </span>
        </li>
      ))}</ul>
      {total > 0 && <p>{Object.keys(CAT).map((k) => {
        const part = shop.items.reduce((s: number, i: any) => s + (i.category === k ? i.price_paise * (qty[i.id] || 0) : 0), 0);
        return part ? <b key={k} className="split">{CAT[k]} {rupees(part)}</b> : null;
      })}</p>}
      {total > 0 && <Form key="pin" title={`Pay ${rupees(total)}`} button="Pay" fields={[['pin', '4-digit PIN', 'password']]}
        send={async (v) => {
          const items = Object.entries(qty).filter(([, n]) => n).map(([id, n]) => ({ id, qty: n }));
          await api('/api/orders', { code: shop.code, pin: v.pin, expectedTotalPaise: total, items }, { 'idempotency-key': key });
          setShop(undefined);
          onPaid();
        }} />}
      <button onClick={() => setShop(undefined)}>Cancel</button>
    </>
  );
}

function Employee({ hasPin, reload }: { hasPin: boolean; reload: () => Promise<void> }) {
  const [paying, setPaying] = useState(false);
  if (!hasPin) return <Form title="Set your payment PIN" button="Save PIN" fields={[['pin', 'New 4-digit PIN', 'password']]}
    send={async (v) => { await api('/api/me/pin', v); await reload(); }} />;
  if (paying) return <><Pay onPaid={() => setPaying(false)} /><button onClick={() => setPaying(false)}>Back to home</button></>;
  return <><Wallets /><Latest /><button className="big" onClick={() => setPaying(true)}>Pay at the counter</button></>;
}

function Counter() {
  const { list, load, error } = useList('/api/vendor/counter');
  useEffect(() => { const t = setInterval(load, 3000); return () => clearInterval(t); }, []);
  return (
    <>
      <h2>{list.code ? `Counter code: ${list.code}` : 'Ask HR to put you at the counter'}</h2>
      <p role="status">{error}</p>
      {list.orders?.map((o: any) => (
        <Card key={o.id} o={o}>
          <button onClick={() => api(`/api/vendor/orders/${o.id}/served`, {}).catch(() => {}).then(load)}>Served</button>
        </Card>
      ))}
    </>
  );
}

function Vendors() {
  const { list, load, error } = useList('/api/admin/vendors');
  return (
    <>
      <h2>Caterers</h2>
      <button onClick={load}>Refresh caterers</button>
      <p role="status">{error}</p>
      <ul>{list.map((v: any) => (
        <li key={v.id}>
          <span>{v.name}<small>{v.code ? `At the counter, code ${v.code}` : 'Not at the counter'}</small></span>
          {!v.code && <button onClick={() => api(`/api/admin/vendors/${v.id}/go-live`, {}).catch(() => {}).then(load)}>Put at counter</button>}
        </li>
      ))}</ul>
    </>
  );
}

function App() {
  const [me, setMe] = useState<any>();
  const [why, setWhy] = useState('');
  const load = () => api('/api/me').then(setMe, (e) => { setWhy(e.message); setMe(null); });
  useEffect(() => { load(); }, []);
  const signOut = async () => { await api('/auth/logout', {}).catch(() => {}); await load(); };

  if (me === undefined) return <p>Loading…</p>;
  if (!me) return (
    <>
      <p role="status">{why}</p>
      <Tabs items={[
        ['Sign in', <Form title="Sign in" button="Sign in" fields={[['userId', 'User ID'], ['password', 'Password', 'password']]}
          send={async (v) => { await api('/auth/login', v); await load(); }} />],
        ['Activation code', <Form title="Support staff first sign-in" button="Activate"
          fields={[['empCode', 'Staff code'], ['code', 'Code on your slip'], ['pin', 'Choose a 4-digit PIN', 'password']]}
          send={async (v) => { await api('/auth/activate', v); await load(); }} />],
      ]} />
    </>
  );
  if (me.mustChange) return <Form key="new" title="Set your new password" button="Save password"
    fields={[['password', 'New password (8 or more characters)', 'password']]}
    send={async (v) => { await api('/api/change-password', v); await load(); }} />;
  const has = (r: string) => me.roles.includes(r);
  const areas: [string, React.ReactNode][] = [];
  if (has('CATERER')) areas.push(['Counter', <Tabs items={[['Live orders', <Counter />], ['Today’s menu', <Menu />], ['Items', <Caterer />]]} />]);
  if (has('ADMIN')) areas.push(['HR desk', <Tabs items={[
    ['Approvals', <Approvals />],
    ['Employees', <Form title="Add an employee" button="Add employee"
      fields={[['name', 'Full name'], ['userId', 'User ID (employee code)'], ['sodexo', 'Sodexo / Pluxee holder', 'checkbox']]}
      send={async (v) => `Added. Temporary password: ${(await api('/api/admin/employees', v)).password} (shown only once)`} />],
    ['Support staff', <Form title="Add support staff" button="Add and get code"
      fields={[['name', 'Full name'], ['empCode', 'Staff code'], ['mobile', 'Mobile number'], ['worksFor', 'Works for']]}
      send={async (v) => `Added. Activation code: ${(await api('/api/admin/staff', v)).code} (valid 48 hours, shown only once)`} />],
    ['Caterers', <><Vendors /><Form title="Add a caterer" button="Add caterer" fields={[['vendor', 'Caterer name'], ['userId', 'Caterer User ID']]}
      send={async (v) => `Added. Temporary password: ${(await api('/api/admin/caterers', v)).password} (shown only once)`} /></>],
  ]} />]);
  if (has('EMPLOYEE')) areas.push(['My café', <Tabs items={[['Home', <Employee hasPin={me.hasPin} reload={load} />], ['History', <History />]]} />]);
  return (
    <>
      <p>Welcome, <b>{me.name}</b> <button className="out" onClick={signOut}>Sign out</button></p>
      <Tabs items={areas} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
