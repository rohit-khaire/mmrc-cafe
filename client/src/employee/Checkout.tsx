import { ShoppingBag, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatINR, type EmployeeMenu } from '@mmrc/shared';
import { Button, Field, Stepper } from '../ui/controls.tsx';
import { Card, Empty, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { useToast } from '../ui/toast.tsx';
import { readCart, useCart } from './cart.tsx';
import { useMenu } from './Home.tsx';
import { PayBreakdown, readyToPay, usePayment, useWallet } from './wallet.tsx';

/** The cart of every open caterer. Each caterer gets a separate order. */
export function Checkout({ menus }: { menus: EmployeeMenu[] }) {
  const { lines } = useCart();
  const filled = menus.filter((menu) => {
    const cart = readCart(lines, menu);
    return cart.count + cart.gone.length > 0;
  });
  if (filled.length === 0) {
    return <Empty icon={ShoppingBag} title="Your cart is empty">Add something from today's menu to order it to your cabin.</Empty>;
  }
  return <div className="space-y-5">{filled.map((menu) => <CatererCart key={menu.catererId} menu={menu} named={menus.length > 1} />)}</div>;
}

function CatererCart({ menu, named }: { menu: EmployeeMenu; named: boolean }) {
  const cart = useCart();
  const wallet = useWallet().data;
  const navigate = useNavigate();
  const toast = useToast();
  const { busy, message, agreed, setAgreed, meetingName, setMeetingName, pay } = usePayment();
  const { available, gone, amounts, total } = readCart(cart.lines, menu);
  const [typedPlace, setPlace] = useState<string | null>(null);
  const place = typedPlace ?? wallet?.lastDeliverTo ?? '';

  const order = async () => {
    const receipt = await pay('/employee/orders', {
      catererId: menu.catererId, deliverTo: place, expectedTotalPaise: total,
      items: available.map(({ item, quantity }) => ({ menuItemId: item.id, quantity })),
    }, menu.catererId);
    if (!receipt) return;
    cart.clear(menu.catererId);
    toast(`Order placed. ${formatINR(receipt.foodPaise + receipt.teaPaise)} paid.`);
    navigate('/orders');
  };

  return (
    <Card className="p-5">
      <h2 className="mb-3 text-lg font-bold">{named ? menu.catererName : 'Your cart'}</h2>
      <ul className="divide-y divide-line">
        {available.map(({ item, quantity }) => (
          <li key={item.id} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="font-semibold break-words">{item.name}</p>
              <p className="text-sm text-muted">{formatINR(item.pricePaise * quantity)}</p>
            </div>
            <Stepper name={item.name} value={quantity} onChange={(next) => cart.set(item, menu.catererId, next)} />
          </li>
        ))}
        {gone.map((item) => (
          <li key={item.id} className="flex items-center gap-3 py-2.5 text-due">
            <p className="flex-1 font-semibold">{item.name} is no longer on the menu</p>
            <button type="button" aria-label={`Remove ${item.name}`} onClick={() => cart.set(item, menu.catererId, 0)} className="flex size-11 items-center justify-center rounded-xl hover:bg-due-wash"><X className="size-5" /></button>
          </li>
        ))}
      </ul>
      {available.length > 0 && wallet && (
        <div className="mt-4 space-y-4">
          <Field label="Deliver to" placeholder="Cabin or desk, and floor" maxLength={120} value={place} onChange={(e) => setPlace(e.target.value)} />
          <PayBreakdown wallet={wallet} amounts={amounts} agreed={agreed} onAgree={setAgreed} meetingName={meetingName} onMeetingName={setMeetingName} />
          {message}
          <Button wide className="min-h-12 text-base" busy={busy} disabled={!place.trim() || !readyToPay(wallet, amounts, agreed, meetingName)} onClick={order}>Pay {formatINR(total)}</Button>
          {!place.trim() && <p className="text-center text-sm text-muted">Enter where to deliver before paying.</p>}
        </div>
      )}
    </Card>
  );
}

export function CartPage() {
  const menus = useMenu();
  return (
    <div className="mx-auto max-w-lg">
      <PageTitle title="Your cart"><Link to="/" className="flex min-h-11 items-center font-semibold text-teal-deep">Add more items</Link></PageTitle>
      <Loaded query={menus}>
        {(data) => (data.length === 0 ? <Notice tone="wait">The café is closed right now, so orders can't be placed.</Notice> : <Checkout menus={data} />)}
      </Loaded>
    </div>
  );
}
