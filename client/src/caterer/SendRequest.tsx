import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Send, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { autoDebitDeadline, formatINR, istDate, MEALS, type HelperNames, type PersonSummary, type RequestStatus, type RequestView } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { Button, Field, Stepper } from '../ui/controls.tsx';
import { ConfirmDialog, useAction } from '../ui/dialog.tsx';
import { AmountBlocks, Badge, Card, CategoryBadge, Empty, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { showWhen } from '../ui/format.ts';
import { useToast } from '../ui/toast.tsx';
import { useDebounced } from '../ui/useDebounced.ts';
import { newKey } from '../ui/uuid.ts';
import { useToday } from './Today.tsx';

const roleOf = (person: PersonSummary) => [person.designation, person.department].filter(Boolean).join(', ');

export function SendRequest() {
  const [person, setPerson] = useState<PersonSummary | null>(null);
  return (
    <>
      <PageTitle title="Send request to employee" note="For food or tea collected by someone the employee sent" />
      <div className="grid items-start gap-8 lg:grid-cols-[1fr_24rem]">
        {person ? <Bill person={person} onDone={() => setPerson(null)} /> : <FindEmployee onPick={setPerson} />}
        <SentRequests />
      </div>
    </>
  );
}

function FindEmployee({ onPick }: { onPick(person: PersonSummary): void }) {
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const people = useQuery({
    queryKey: ['people', q], queryFn: () => api<PersonSummary[]>(`/caterer/employees?q=${encodeURIComponent(q)}`), placeholderData: (old) => old,
  });
  return (
    <section aria-label="Choose the employee">
      <Field label="Who is this for?" type="search" autoFocus placeholder="Name, designation or department" value={search} onChange={(e) => setSearch(e.target.value)} className="mb-3" />
      <Loaded query={people}>
        {(list) => (list.length === 0
          ? <Empty icon={UserRound} title="No employee found">Check the spelling, or search by department.</Empty>
          : (
            <Card className="divide-y divide-line">
              {list.map((person) => (
                <button key={person.id} type="button" onClick={() => onPick(person)} className="flex min-h-15 w-full items-center gap-3 px-4 py-2 text-left hover:bg-ground">
                  <span className="min-w-0 flex-1"><span className="block font-semibold">{person.name}</span><span className="block text-sm text-muted">{roleOf(person)}</span></span>
                  <ChevronRight className="size-5 text-muted" aria-hidden />
                </button>
              ))}
            </Card>
          ))}
      </Loaded>
      {people.data?.length === 50 && <p className="mt-2 text-sm text-muted">Showing the first 50. Type a name to narrow the list.</p>}
    </section>
  );
}

function Bill({ person, onDone }: { person: PersonSummary; onDone(): void }) {
  const today = useToday();
  const client = useQueryClient();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [key] = useState(newKey); // one bill, one key: a double tap sends one request
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [peonName, setPeonName] = useState('');
  const peon = peonName.trim();
  const helpers = useQuery({ queryKey: ['helpers', person.id], queryFn: () => api<HelperNames>(`/caterer/employees/${person.id}/helpers`) });
  const deadline = istDate(autoDebitDeadline(new Date())) === istDate(new Date()) ? 'today' : 'tomorrow';
  return (
    <section aria-label="Bill">
      <Card className="mb-4 flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0"><p className="text-lg font-bold">{person.name}</p><p className="text-sm text-muted">{roleOf(person)}</p></div>
        <Button kind="plain" onClick={onDone}>Change</Button>
      </Card>
      <Loaded query={today}>
        {(menu) => {
          if (!menu.open) return <Notice tone="wait">Open the café first. Requests use the items on <Link to="/caterer/today" className="underline">today's menu</Link>.</Notice>;
          const chosen = menu.items.filter((item) => (quantities[item.id] ?? 0) > 0);
          const sum = (category: 'food' | 'tea') => chosen.filter((item) => item.category === category).reduce((n, item) => n + item.pricePaise * quantities[item.id]!, 0);
          const send = async () => {
            const items = chosen.map((item) => ({ menuItemId: item.id, quantity: quantities[item.id] }));
            const ok = await run(() => post('/caterer/requests', { employeeId: person.id, items, peonName: peon, clientKey: key }));
            void client.invalidateQueries({ queryKey: ['requests'] });
            if (!ok) return;
            toast(`Request sent to ${person.name}. You can serve the order.`);
            onDone();
          };
          return (
            <div className="space-y-4">
              {MEALS.map((meal) => {
                const items = menu.items.filter((item) => item.meal === meal.id);
                return items.length > 0 && (
                  <div key={meal.id}>
                    <h2 className="mb-2 font-bold">{meal.label}</h2>
                    <Card className="divide-y divide-line">
                      {items.map((item) => (
                        <div key={item.id} className="flex items-center gap-3 px-4 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold break-words">{item.name}</p>
                            <p className="flex items-center gap-2 text-sm"><b>{formatINR(item.pricePaise)}</b> <CategoryBadge category={item.category} /></p>
                          </div>
                          <Stepper name={item.name} value={quantities[item.id] ?? 0} onChange={(n) => setQuantities({ ...quantities, [item.id]: n })} />
                        </div>
                      ))}
                    </Card>
                  </div>
                );
              })}
              {chosen.length > 0 && <AmountBlocks food={sum('food')} tea={sum('tea')} />}
              <div>
                <Field label="Peon name" hint="Who is collecting it?" autoComplete="off" maxLength={60} required value={peonName} onChange={(e) => setPeonName(e.target.value)} error={error?.fields.peonName} />
                {helpers.data && helpers.data.names.length > 0 && (
                  <div role="group" aria-label="Saved helpers" className="mt-2 flex flex-wrap gap-2">
                    {helpers.data.names.map((name) => <Button key={name} type="button" kind="plain" aria-pressed={peon === name} onClick={() => setPeonName(name)}>{name}</Button>)}
                  </div>
                )}
              </div>
              {error && <Notice tone="due">{error.message}</Notice>}
              <Button wide className="min-h-12 text-base" busy={busy} disabled={chosen.length === 0 || !peon} onClick={send}>
                <Send className="size-5" aria-hidden /> {chosen.length === 0 ? 'Add items to send a request' : !peon ? 'Enter the peon name' : `Send request for ${formatINR(sum('food') + sum('tea'))}`}
              </Button>
              <p className="text-center text-sm text-muted">If {person.name} doesn't answer, it is debited automatically at 7 PM {deadline}.</p>
            </div>
          );
        }}
      </Loaded>
    </section>
  );
}

const STATUS: Record<RequestStatus, { text: string; tone: 'wait' | 'food' | 'due' | 'plain' }> = {
  pending: { text: 'Waiting', tone: 'wait' }, accepted: { text: 'Accepted', tone: 'food' }, auto_debited: { text: 'Auto-debited', tone: 'food' },
  declined: { text: 'Declined', tone: 'due' }, withdrawn: { text: 'Withdrawn', tone: 'plain' },
};

function SentRequests() {
  const requests = useQuery({ queryKey: ['requests'], queryFn: () => api<RequestView[]>('/caterer/requests') });
  const client = useQueryClient();
  const [withdrawing, setWithdrawing] = useState<RequestView | null>(null);
  return (
    <section aria-label="Sent requests">
      <h2 className="mb-2.5 text-lg font-bold">Sent requests</h2>
      <Loaded query={requests}>
        {(list) => (list.length === 0
          ? <p className="text-muted">Requests you send, and the answers, are listed here.</p>
          : (
            <Card className="divide-y divide-line">
              {list.map((request) => (
                <div key={request.id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-semibold">{request.employee.name}</p>
                    <Badge tone={STATUS[request.status].tone}>{STATUS[request.status].text}</Badge>
                  </div>
                  <p className="text-sm">
                    {request.items.map((item, i) => (
                      <span key={item.id}>{i > 0 && ', '}{item.name} × {item.quantity !== item.originalQuantity ? <><s className="text-muted">{item.originalQuantity}</s> <b>{item.quantity}</b></> : item.quantity}</span>
                    ))}
                  </p>
                  <p className="text-sm text-muted">
                    {request.originalTotalPaise !== request.foodPaise + request.teaPaise && <s>{formatINR(request.originalTotalPaise)}</s>} <b className="text-ink">{formatINR(request.foodPaise + request.teaPaise)}</b> · {showWhen(request.createdAt)}
                  </p>
                  {request.peonName && <p className="text-sm break-words">Peon: {request.peonName}</p>}
                  {request.modifyReason && <p className="mt-1 text-sm">Changed: {request.modifyReason}</p>}
                  {request.declineReason && <p className="mt-1 text-sm text-due">Reason: {request.declineReason}</p>}
                  {request.status === 'pending' && <Button kind="quiet" className="-ml-4" onClick={() => setWithdrawing(request)}>Withdraw</Button>}
                </div>
              ))}
            </Card>
          ))}
      </Loaded>
      {withdrawing && (
        <ConfirmDialog
          title="Withdraw this request?" action="Withdraw" danger onClose={() => setWithdrawing(null)}
          onConfirm={async () => { await post(`/caterer/requests/${withdrawing.id}/withdraw`); void client.invalidateQueries({ queryKey: ['requests'] }); }}
        >{withdrawing.employee.name} will not be charged {formatINR(withdrawing.foodPaise + withdrawing.teaPaise)}. Use this if it was sent to the wrong person.</ConfirmDialog>
      )}
    </section>
  );
}
