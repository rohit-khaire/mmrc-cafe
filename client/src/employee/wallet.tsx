import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { formatINR, splitPayment, type Amounts, type PaymentResult, type Wallet } from '@mmrc/shared';
import { api, ApiFailure, post } from '../api.ts';
import { Checkbox } from '../ui/controls.tsx';
import { useAction } from '../ui/dialog.tsx';
import { Notice } from '../ui/display.tsx';
import { useToast } from '../ui/toast.tsx';
import { newKey } from '../ui/uuid.ts';
import { useCart } from './cart.tsx';
import { afterFailure, findEarlier, pending } from './pending.ts';

export const useWallet = () => useQuery({ queryKey: ['wallet'], queryFn: () => api<Wallet>('/employee/wallet') });

/** Balances at the top right of every employee or meeting page. */
export function WalletChips() {
  const { data } = useWallet();
  if (!data) return null;
  const chip = 'flex flex-col rounded-xl px-2.5 py-1 leading-tight sm:px-3.5';
  if (data.isMeeting) {
    return (
      <dl className="flex items-stretch gap-1.5 text-sm font-bold sm:gap-2 sm:text-base">
        <div className={`${chip} border border-teal/40 bg-wash text-teal-press`}>
          <dt className="text-[11px] font-semibold sm:text-xs">Payable by MMRC</dt>
          <dd>{formatINR(data.meetingTotalPaise)}</dd>
        </div>
      </dl>
    );
  }
  // A Sodexo employee has no Food wallet, but keeps seeing it while money from before the change remains.
  const showFood = !data.isSodexo || data.foodPaise > 0;
  return (
    <dl className="flex items-stretch gap-1.5 text-sm font-bold sm:gap-2 sm:text-base">
      {showFood && <div className={`${chip} bg-food text-white`}><dt className="text-[11px] font-semibold sm:text-xs">Food</dt><dd>{formatINR(data.foodPaise)}</dd></div>}
      <div className={`${chip} bg-tea text-white`}><dt className="text-[11px] font-semibold sm:text-xs">Tea</dt><dd>{formatINR(data.teaPaise)}</dd></div>
      {data.outstandingPaise !== 0 && (
        <div className={`${chip} border ${data.outstandingPaise > 0 ? 'border-due/30 bg-due-wash text-due' : 'border-line bg-white text-ink'}`}>
          <dt className="text-[11px] font-semibold sm:text-xs"><span className="sm:hidden">{data.outstandingPaise > 0 ? 'Owed' : 'Credit'}</span><span className="hidden sm:inline">{data.outstandingPaise > 0 ? 'Outstanding' : 'Credit'}</span></dt>
          <dd>{formatINR(Math.abs(data.outstandingPaise))}</dd>
        </div>
      )}
    </dl>
  );
}

/** Shows where the money will come from, and asks for agreement when part of it becomes outstanding. */
export function PayBreakdown({ wallet, amounts, agreed, onAgree }: {
  wallet: Wallet; amounts: Amounts; agreed: number; onAgree(outstandingPaise: number): void;
}) {
  const rows = (['food', 'tea'] as const).filter((category) => amounts[category] > 0);
  if (rows.length === 0) return null;
  if (wallet.isMeeting) {
    return (
      <div className="space-y-2 rounded-xl border border-teal/40 bg-wash px-4 py-3">
        <dl className="divide-y divide-teal/20">
          {rows.map((category) => (
            <div key={category} className="flex items-center justify-between gap-3 py-1.5">
              <dt className="flex items-center gap-2 font-semibold">
                <span aria-hidden className={`size-3 rounded-full ${category === 'food' ? 'bg-food' : 'bg-tea'}`} />
                {category === 'food' ? 'Food' : 'Tea'}
              </dt>
              <dd className="font-bold">{formatINR(amounts[category])}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-teal-press"><b>Payable by MMRC</b> — billed directly to MMRC (meeting account, no coupon limit).</p>
      </div>
    );
  }
  const split = splitPayment({ food: wallet.foodPaise, tea: wallet.teaPaise }, amounts);
  const owed = split.outstandingTotal;
  return (
    <div className="space-y-3">
      <dl className="divide-y divide-line rounded-xl border border-line">
        {rows.map((category) => (
          <div key={category} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <dt className="flex items-center gap-2 font-semibold">
              <span aria-hidden className={`size-3 rounded-full ${category === 'food' ? 'bg-food' : 'bg-tea'}`} />
              {category === 'food' ? 'Food' : 'Tea'} Coupons
            </dt>
            <dd className="font-bold">{formatINR(split.wallet[category])}</dd>
          </div>
        ))}
        {owed > 0 && (
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-due">
            <dt className="font-semibold">Added to Outstanding</dt><dd className="font-bold">{formatINR(owed)}</dd>
          </div>
        )}
      </dl>
      {owed > 0 && (
        <div className="rounded-xl bg-due-wash px-4 pt-3 pb-1">
          <p className="text-sm">Your {rows.filter((category) => split.outstanding[category] > 0).map((category) => (category === 'food' ? 'Food' : 'Tea')).join(' and ')} coupons are insufficient to cover this amount. Please pay the remaining amount directly to the caterer.</p>
          <Checkbox checked={agreed === owed} onChange={(yes) => onAgree(yes ? owed : 0)} className="mt-2 font-bold">I agree to pay {formatINR(owed)}</Checkbox>
        </div>
      )}
    </div>
  );
}

export const owedFor = (wallet: Wallet, amounts: Amounts) =>
  wallet.isMeeting ? 0 : splitPayment({ food: wallet.foodPaise, tea: wallet.teaPaise }, amounts).outstandingTotal;

const findReceipt = (key: string) => api<PaymentResult>(`/employee/receipts/${key}`).catch((failure: unknown) => {
  if (failure instanceof ApiFailure && failure.status === 404) return null;
  throw failure;
});

/** Tells the person that a payment they lost sight of went through, and empties the cart it paid for. */
function useAnnounce() {
  const client = useQueryClient();
  const toast = useToast();
  const { clear } = useCart();
  return useCallback((receipt: PaymentResult, catererId?: number) => {
    if (catererId) clear(catererId);
    toast(`Your last payment of ${formatINR(receipt.foodPaise + receipt.teaPaise)} did go through.`);
    void client.invalidateQueries();
  }, [client, toast, clear]);
}

/** One Pay button. Its one-time key changes only when it is certain that nothing was charged. */
export function usePayment() {
  const client = useQueryClient();
  const toast = useToast();
  const announce = useAnnounce();
  const left = useRef(false); // the person moved to another page before the reply came
  useEffect(() => {
    left.current = false;
    return () => { left.current = true; };
  }, []);
  const { busy, error, setError, run } = useAction();
  const [key, setKey] = useState(newKey);
  const [agreed, setAgreed] = useState(0);

  /** An earlier payment with no reply is cleared up first, so that no one pays twice for the same food. */
  async function settleEarlier(): Promise<void> {
    if ((pending.read()?.key ?? key) === key) return;
    const earlier = await findEarlier(findReceipt);
    if (earlier === 'none') return;
    if (earlier === 'on-its-way') {
      throw new ApiFailure(409, { code: 'STILL_PAYING', message: 'Your last payment may still be on its way, so nothing was charged now. Please try again in half a minute.' });
    }
    announce(earlier.receipt, earlier.catererId);
    const { foodPaise, teaPaise, catererName } = earlier.receipt;
    throw new ApiFailure(409, {
      code: 'EARLIER_PAID', message: `Your last payment of ${formatINR(foodPaise + teaPaise)} to ${catererName} did go through, so nothing was charged now. Tap Pay again only if you want to pay once more.`,
    });
  }

  /** Gives the receipt, or null when nothing was charged, the result is unknown, or the person has left the page. */
  async function pay(path: string, body: object, cartOf?: number): Promise<PaymentResult | null> {
    let receipt: PaymentResult | null = null;
    await run(async () => {
      await settleEarlier();
      pending.save({ key, at: Date.now(), catererId: cartOf });
      try {
        const paid = await post<PaymentResult>(path, { ...body, clientKey: key, agreedOutstandingPaise: agreed });
        const unreported = pending.clear(key);
        if (left.current) {
          if (unreported) announce(paid, cartOf);
          return;
        }
        receipt = paid;
        setKey(newKey());
        setAgreed(0);
      } catch (failure) {
        if (failure instanceof ApiFailure && afterFailure(failure.status) === 'start-again') {
          pending.clear(key);
          setKey(newKey());
          if (left.current) toast(failure.message, 'bad');
        }
        throw failure;
      } finally {
        for (const queryKey of [['wallet'], ['menu'], ['history'], ['orders']]) void client.invalidateQueries({ queryKey });
      }
    });
    return receipt;
  }
  const unsure = error !== null && afterFailure(error.status) === 'keep-key';
  const message = error && (
    <Notice tone="due">
      {error.message}
      {unsure && <p className="mt-1">We could not confirm this payment. It is safe to tap Pay again: you will not be charged twice.</p>}
    </Notice>
  );
  return { busy, message, clearError: () => setError(null), agreed, setAgreed, pay };
}

/** After a reload or a change of page, finds out what happened to a payment whose result never arrived. */
export function PendingCheck() {
  const { pathname } = useLocation();
  const announce = useAnnounce();
  useEffect(() => {
    findEarlier(findReceipt).then(
      (earlier) => { if (typeof earlier === 'object') announce(earlier.receipt, earlier.catererId); },
      () => {}, // no connection: asked again on the next page, and before the next payment
    );
  }, [pathname, announce]);
  return null;
}
