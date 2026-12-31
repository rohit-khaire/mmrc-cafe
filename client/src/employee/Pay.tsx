import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { formatINR, MAX_AMOUNT_PAISE, parseRupees, type PaymentResult, type PayPoint } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button, Choice, Field } from '../ui/controls.tsx';
import { AmountBlocks, Card, Loaded, PageTitle } from '../ui/display.tsx';
import { showDateTime } from '../ui/format.ts';
import { PayBreakdown, readyToPay, usePayment, useWallet } from './wallet.tsx';

const WHAT = [{ id: 'food', label: 'Food' }, { id: 'tea', label: 'Tea' }, { id: 'both', label: 'Both' }] as const;

export function Pay() {
  const { token = '' } = useParams();
  const [receipt, setReceipt] = useState<PaymentResult | null>(null);
  const point = useQuery({ queryKey: ['payPoint', token], queryFn: () => api<PayPoint>(`/employee/pay/${encodeURIComponent(token)}`), staleTime: 60_000 });
  if (receipt) return <Paid receipt={receipt} />;
  return <div className="mx-auto max-w-md"><Loaded query={point}>{(data) => <PayForm point={data} token={token} onPaid={setReceipt} />}</Loaded></div>;
}

function PayForm({ point, token, onPaid }: { point: PayPoint; token: string; onPaid(receipt: PaymentResult): void }) {
  const wallet = useWallet().data;
  const [what, setWhat] = useState<(typeof WHAT)[number]['id']>('food');
  const [typed, setTyped] = useState({ food: '', tea: '' });
  const { busy, message, clearError, agreed, setAgreed, meetingName, setMeetingName, pay } = usePayment();

  const wanted = what === 'both' ? (['food', 'tea'] as const) : ([what] as const);
  const errors: Partial<Record<'food' | 'tea', string>> = {};
  const amounts = { food: 0, tea: 0 };
  for (const category of wanted) {
    const paise = parseRupees(typed[category]);
    if (typed[category].trim() && paise === null) errors[category] = 'Enter an amount such as 50 or 12.50';
    else if (paise !== null && paise > MAX_AMOUNT_PAISE) errors[category] = `The most you can enter is ${formatINR(MAX_AMOUNT_PAISE)}`;
    else amounts[category] = paise ?? 0;
  }
  const total = amounts.food + amounts.tea;
  const ready = wallet && total > 0 && Object.keys(errors).length === 0 && wanted.every((category) => amounts[category] > 0) && readyToPay(wallet, amounts, agreed, meetingName);

  const submit = async () => {
    const receipt = await pay(`/employee/pay/${encodeURIComponent(token)}`, { foodPaise: amounts.food, teaPaise: amounts.tea });
    if (receipt) onPaid(receipt);
  };
  return (
    <>
      <PageTitle title={`Pay ${point.catererName}`} note="At the café counter" />
      <Card className="p-5">
        <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); if (ready) void submit(); }}>
          <Choice label="What are you paying for?" options={WHAT} value={what} onChange={(next) => { setWhat(next); clearError(); }} />
          {wanted.map((category, i) => (
            <Field
              key={category} label={`${category === 'food' ? 'Food' : 'Tea'} amount`} prefix="₹" inputMode="decimal" autoComplete="off" placeholder="0" autoFocus={i === 0}
              value={typed[category]} error={errors[category]}
              onChange={(e) => { setTyped({ ...typed, [category]: e.target.value }); clearError(); }}
              className={`[&_input]:h-16 [&_input]:pl-10 [&_input]:text-3xl [&_input]:font-extrabold [&_span]:text-2xl ${category === 'food' ? '[&_label]:text-food' : '[&_label]:text-tea'}`}
            />
          ))}
          {wallet && Object.keys(errors).length === 0 && <PayBreakdown wallet={wallet} amounts={amounts} agreed={agreed} onAgree={setAgreed} meetingName={meetingName} onMeetingName={setMeetingName} />}
          {message}
          <Button type="submit" wide busy={busy} disabled={!ready} className="min-h-14 text-lg">{total > 0 ? `Pay ${formatINR(total)}` : 'Pay'}</Button>
          <p className="text-center text-sm text-muted">Check the amount first. A payment can't be reversed.</p>
        </form>
      </Card>
    </>
  );
}

/** What the employee shows at the counter. */
function Paid({ receipt }: { receipt: PaymentResult }) {
  const { employee, split } = receipt;
  const isMeeting = useWallet().data?.isMeeting;
  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-white">
      <div className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-6 p-5">
        <div className="text-center" role="status">
          <span className="animate-grow mx-auto flex size-20 items-center justify-center rounded-full bg-food text-white"><Check className="size-11" strokeWidth={3.5} aria-hidden /></span>
          <h1 className="mt-4 text-2xl font-bold">Paid to {receipt.catererName}</h1>
        </div>
        <AmountBlocks food={receipt.foodPaise} tea={receipt.teaPaise} size="large" />
        <div className="text-center">
          <p className="text-xl font-bold">{employee.name}</p>
          <p className="text-muted">{[employee.designation, employee.department].filter(Boolean).join(' · ')}</p>
          <p className="mt-2 font-semibold">{showDateTime(receipt.paidAt)}</p>
          <p className="text-sm text-muted">Transaction {receipt.transactionId}</p>
          {isMeeting
            ? <p className="mt-2 font-semibold">Meeting account: MMRC pays. Collect nothing.</p>
            : split.outstandingTotal > 0 && <p className="mt-2 font-semibold text-due">{formatINR(split.outstandingTotal)} was added to your outstanding</p>}
        </div>
        <Link to="/" replace className="flex min-h-13 items-center justify-center rounded-xl bg-teal-deep text-lg font-semibold text-white hover:bg-teal-press">Done</Link>
      </div>
    </div>
  );
}
