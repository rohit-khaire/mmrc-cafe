import { useQueryClient } from '@tanstack/react-query';
import { BellOff } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { formatINR, istDate, type PaymentResult, type RequestStatus, type RequestView } from '@mmrc/shared';
import { post } from '../api.ts';
import { Button, Field, Stepper } from '../ui/controls.tsx';
import { Dialog, ReasonDialog, useAction } from '../ui/dialog.tsx';
import { AmountBlocks, Badge, Card, Empty, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { showWhen } from '../ui/format.ts';
import { useToast } from '../ui/toast.tsx';
import { useRequests } from './Layout.tsx';
import { owedFor, PayBreakdown, useWallet } from './wallet.tsx';

const RESULT: Record<Exclude<RequestStatus, 'pending'>, { tone: 'food' | 'due' | 'wait' | 'plain'; text: string }> = {
  accepted: { tone: 'food', text: 'Accepted' },
  declined: { tone: 'due', text: 'Declined' },
  auto_debited: { tone: 'wait', text: 'Auto-Accepted at 7 PM' },
  withdrawn: { tone: 'plain', text: 'Withdrawn by the Caterer' },
};

export function Notifications() {
  const requests = useRequests();
  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle title="Notifications" note="Food and tea requests from caterers and colleagues" />
      <Loaded query={requests}>
        {(data) => {
          const waiting = data.filter((request) => request.status === 'pending');
          const settled = data.filter((request) => request.status !== 'pending');
          return data.length === 0
            ? <Empty icon={BellOff} title="Nothing to approve">When you send someone to collect your food, the caterer's request appears here.</Empty>
            : (
              <div className="space-y-4">
                {waiting.map((request) => <OpenRequest key={request.id} request={request} />)}
                {settled.length > 0 && <h2 className="pt-4 text-lg font-bold">Earlier Requests</h2>}
                {settled.map((request) => {
                  const result = RESULT[request.status as keyof typeof RESULT];
                  return (
                    <Card key={request.id} className="px-5 py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <Badge tone={result.tone}>{result.text}</Badge>
                          <p className="mt-1.5">{request.items.filter((item) => item.quantity > 0).map((item) => `${item.name} × ${item.quantity}`).join(', ')}</p>
                          <p className="text-sm text-muted">
                            {request.requestedByName && request.requestedByName + ' via '}{request.catererName} · {showWhen(request.createdAt)}
                            {request.peonName && ` · Collected by ${request.peonName}`}
                          </p>
                          {request.declineReason && <p className="text-sm text-muted">Your reason: {request.declineReason}</p>}
                        </div>
                        <p className={`text-lg font-bold ${request.status === 'declined' || request.status === 'withdrawn' ? 'text-muted line-through' : ''}`}>{formatINR(request.foodPaise + request.teaPaise)}</p>
                      </div>
                    </Card>
                  );
                })}
              </div>
            );
        }}
      </Loaded>
    </div>
  );
}

function OpenRequest({ request }: { request: RequestView }) {
  const wallet = useWallet().data;
  const client = useQueryClient();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [agreed, setAgreed] = useState(0);
  const [open, setOpen] = useState<'modify' | 'decline' | null>(null);
  const amounts = { food: request.foodPaise, tea: request.teaPaise };
  const total = amounts.food + amounts.tea;
  const refresh = () => { for (const queryKey of [['requests'], ['wallet'], ['history']]) void client.invalidateQueries({ queryKey }); };

  const accept = async () => {
    const ok = await run(() => post<PaymentResult>(`/employee/requests/${request.id}/accept`, { expectedTotalPaise: total, agreedOutstandingPaise: agreed }));
    refresh();
    if (ok) toast(`${formatINR(total)} paid to ${request.catererName}.`);
  };
  const dueToday = istDate(new Date(request.dueAt)) === istDate(new Date());

  return (
    <Card className="border-teal/50! p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-lg font-bold">{request.requestedByName && request.requestedByName + ' via '}{request.catererName} asks for {formatINR(total)}</p>
          <p className="text-sm text-muted">{showWhen(request.createdAt)}</p>
          {request.peonName && <p className="mt-1 text-sm">Ordered/collected by: <b>{request.peonName}</b></p>}
        </div>
        <AmountBlocks food={amounts.food} tea={amounts.tea} />
      </div>
      <ul className="mb-3 divide-y divide-line">
        {request.items.map((item) => (
          <li key={item.id} className="flex justify-between gap-3 py-2">
            <span className={item.quantity === 0 ? 'text-muted line-through' : ''}>
              {item.name} × {item.quantity === 0 ? item.originalQuantity : item.quantity}
              {item.quantity !== item.originalQuantity && item.quantity > 0 && <span className="text-sm text-muted"> (was {item.originalQuantity})</span>}
            </span>
            <span className="font-semibold">{formatINR(item.unitPricePaise * item.quantity)}</span>
          </li>
        ))}
      </ul>
      {request.modifyReason && (
        <p className="mb-3 rounded-xl bg-wash px-4 py-2.5 text-sm">You changed this from {formatINR(request.originalTotalPaise)} to <b>{formatINR(total)}</b>: “{request.modifyReason}”. Accept it to pay the new amount.</p>
      )}
      <Notice tone="wait" className="mb-4">If you don't answer, the request for {formatINR(total)} is auto-accepted at 7:00 PM {dueToday ? 'today' : 'tomorrow'}. Payment is processed automatically.</Notice>
      {wallet && <PayBreakdown wallet={wallet} amounts={amounts} agreed={agreed} onAgree={setAgreed} />}
      {error && <Notice tone="due" className="mt-3">{error.message}</Notice>}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Button className="col-span-2" busy={busy} disabled={!wallet || agreed < owedFor(wallet, amounts)} onClick={accept}>Accept and pay {formatINR(total)}</Button>
        <Button kind="plain" onClick={() => setOpen('modify')}>Modify</Button>
        <Button kind="danger" onClick={() => setOpen('decline')}>Decline</Button>
      </div>
      {open === 'modify' && <ModifyDialog request={request} onClose={() => setOpen(null)} onDone={refresh} />}
      {open === 'decline' && (
        <ReasonDialog
          title="Decline this request?" action="Decline" placeholder="For example: I did not order this"
          note={<>Nothing will be debited. {request.requestedByName ? 'The sender and caterer see' : request.catererName + ' sees'} your reason, and you settle it with them in person.</>}
          onSubmit={async (reason) => { await post(`/employee/requests/${request.id}/decline`, { reason }); refresh(); }} onClose={() => setOpen(null)}
        />
      )}
    </Card>
  );
}

function ModifyDialog({ request, onClose, onDone }: { request: RequestView; onClose(): void; onDone(): void }) {
  const [items, setItems] = useState(() => request.items.map(({ id, quantity }) => ({ id, quantity })));
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const total = request.items.reduce((sum, item, i) => sum + item.unitPricePaise * items[i]!.quantity, 0);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!(await run(() => post(`/employee/requests/${request.id}/modify`, { reason, items })))) return;
    onDone();
    onClose();
  };
  return (
    <Dialog title="Modify the request" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ul className="divide-y divide-line">
          {request.items.map((item, i) => (
            <li key={item.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1"><p className="font-semibold">{item.name}</p><p className="text-sm text-muted">{formatINR(item.unitPricePaise)} each</p></div>
              <Stepper name={item.name} value={items[i]!.quantity} onChange={(quantity) => setItems(items.map((line, n) => (n === i ? { ...line, quantity } : line)))} />
            </li>
          ))}
        </ul>
        <p className="flex justify-between text-lg font-bold"><span>New Amount</span><span>{formatINR(total)}</span></p>
        <Field label="Reason" placeholder="For example: only one poha was ordered" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        {total === 0 && <Notice tone="wait">To remove every item, decline the request instead.</Notice>}
        {error && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" wide busy={busy} disabled={total === 0 || !reason.trim()}>Save Changes</Button>
      </form>
    </Dialog>
  );
}
