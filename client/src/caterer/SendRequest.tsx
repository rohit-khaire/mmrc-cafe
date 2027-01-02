import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Send, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { autoDebitDeadline, formatINR, istDate, MEALS, type TodayMenu, type PersonSummary, type RequestStatus, type RequestView } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { Button, Field, Stepper } from '../ui/controls.tsx';
import { ConfirmDialog, useAction } from '../ui/dialog.tsx';
import { AmountBlocks, Badge, Card, CategoryBadge, Empty, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { showWhen } from '../ui/format.ts';
import { useToast } from '../ui/toast.tsx';
import { useDebounced } from '../ui/useDebounced.ts';
import { newKey } from '../ui/uuid.ts';
import { useMenu } from '../employee/Home.tsx';
import { useUser } from '../auth.tsx';
import { useToday } from './Today.tsx';

const roleOf = (person: PersonSummary) => [person.designation, person.department].filter(Boolean).join(', ');

const requestsPath = (peer: boolean) => peer ? '/employee/sent-requests' : '/caterer/requests';

export function SendRequest() {
  const peer = useUser().role === 'employee';
  const [person, setPerson] = useState<PersonSummary | null>(null);
  return (
    <>
      <PageTitle title="Send Request on Behalf of" note="For food or tea collected on behalf of the employee by a peon or staff member." />
      <div className="grid items-start gap-8 lg:grid-cols-[1fr_24rem]">
        {person ? <ChooseMenu peer={peer} person={person} onDone={() => setPerson(null)} /> : <FindEmployee onPick={setPerson} />}
        <SentRequests />
      </div>
    </>
  );
}

function FindEmployee({ onPick }: { onPick(person: PersonSummary): void }) {
  const peer = useUser().role === 'employee';
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const people = useQuery({
    queryKey: ['people', peer, q], queryFn: () => api<PersonSummary[]>(`${peer ? '/employee/colleagues' : '/caterer/employees'}?q=${encodeURIComponent(q)}`), placeholderData: (old) => old,
  });
  return (
    <section aria-label="Choose the Employee">
      <Field label="Who is this for?" type="search" autoFocus placeholder="Name, designation or department" value={search} onChange={(e) => setSearch(e.target.value)} className="mb-3" />
      <Loaded query={people}>
        {(list) => (list.length === 0
          ? <Empty icon={UserRound} title="No employee found">Check the spelling, or search by department.</Empty>
          : (
            <Card className="divide-y divide-line">
              {list.map((person) => (
                <button key={person.id} type="button" onClick={() => onPick(person)} className="flex min-h-15 w-full items-center gap-3 px-4 py-2 text-left hover:bg-ground">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 font-semibold">{person.name} {person.isMeeting && <Badge tone="teal">Meeting</Badge>}</span>
                    <span className="block text-sm text-muted">{roleOf(person)}</span>
                  </span>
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

type Recipient = { person: PersonSummary; onDone(): void };

function ChooseMenu({ peer, ...props }: Recipient & { peer: boolean }) {
  return peer ? <EmployeeBill {...props} /> : <CatererBill {...props} />;
}

function CatererBill(props: Recipient) {
  const today = useToday();
  return <Loaded query={today}>{(menu) => <Bill {...props} menu={menu} />}</Loaded>;
}

function EmployeeBill(props: Recipient) {
  const menus = useMenu();
  const [id, setId] = useState<number>();
  return <Loaded query={menus}>{(list) => {
    const vendor = list.find((m) => m.catererId === id) ?? list[0];
    if (!vendor) return <Notice tone="wait">No caterer is open. <button onClick={props.onDone}>Go back</button></Notice>;
    return <div>
      <label className="mb-4 block font-semibold">Caterer
        <select className="mt-2 block w-full rounded-xl border border-line bg-white p-3"
          value={vendor.catererId} onChange={(event) => setId(Number(event.target.value))}>
          {list.map((m) => <option key={m.catererId} value={m.catererId}>{m.catererName}</option>)}
        </select>
      </label>
      <Bill key={vendor.catererId} {...props} catererId={vendor.catererId} menu={{ open: true, items: vendor.items }} />
    </div>;
  }}</Loaded>;
}

function Bill({ person, onDone, menu, catererId }: Recipient & { menu: TodayMenu; catererId?: number }) {
  const client = useQueryClient();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [key] = useState(newKey); // one bill, one key: a double tap sends one request
  const [peonName, setPeonName] = useState('');
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const deadline = istDate(autoDebitDeadline(new Date())) === istDate(new Date()) ? 'today' : 'tomorrow';
  function renderMenu() {
    if (!menu.open) return <Notice tone="wait">Open the café first. Requests use the items on <Link to="/caterer/today" className="underline">today's menu</Link>.</Notice>;
    const chosen = menu.items.filter((item) => (quantities[item.id] ?? 0) > 0);
    const sum = (category: 'food' | 'tea') => chosen.filter((item) => item.category === category).reduce((n, item) => n + item.pricePaise * quantities[item.id]!, 0);
    const send = async () => {
      const items = chosen.map((item) => ({ menuItemId: item.id, quantity: quantities[item.id] }));
      const ok = await run(() => post(requestsPath(!!catererId), { catererId, employeeId: person.id, peonName: peonName.trim(), items, clientKey: key }));
      void client.invalidateQueries({ queryKey: ['requests'] });
      if (!ok) return;
      toast(`Request sent to ${person.name}.`);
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
        <Field
          label={catererId ? "Collected by (Peon or Staff Member)" : "Peon Name (who collected)"}
          placeholder="For example: Ramesh"
          maxLength={120}
          value={peonName}
          onChange={(e) => setPeonName(e.target.value)}
          error={error?.fields.peonName}
          required
        />
        {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
        <Button wide className="min-h-12 text-base wrap-anywhere" busy={busy} disabled={chosen.length === 0 || !peonName.trim()} onClick={send}>
          <Send className="size-5" aria-hidden /> {chosen.length === 0 ? 'Add items to send a request' : !peonName.trim() ? 'Enter the collector’s name' : `Send Request on Behalf of ${person.name} – ${formatINR(sum('food') + sum('tea'))}`}
        </Button>
        <p className="text-center text-sm text-muted">If {person.name} doesn't answer, the request is auto-accepted at 7 PM {deadline}.</p>
      </div>
    );
  }
  return (
    <section aria-label="Bill">
      <Card className="mb-4 flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-lg font-bold">{person.name} {person.isMeeting && <Badge tone="teal">Meeting</Badge>}</p>
          <p className="text-sm text-muted">{person.isMeeting ? 'Payable by MMRC' : roleOf(person)}</p>
        </div>
        <Button kind="plain" onClick={onDone}>Change</Button>
      </Card>
      {renderMenu()}
    </section>
  );
}

const STATUS: Record<RequestStatus, { text: string; tone: 'wait' | 'food' | 'due' | 'plain' }> = {
  pending: { text: 'Waiting', tone: 'wait' }, accepted: { text: 'Accepted', tone: 'food' }, auto_debited: { text: 'Auto-Accepted', tone: 'food' },
  declined: { text: 'Declined', tone: 'due' }, withdrawn: { text: 'Withdrawn', tone: 'plain' },
};

function SentRequests() {
  const peer = useUser().role === 'employee';
  const path = requestsPath(peer);
  const requests = useQuery({ queryKey: peer ? ['requests', 'sent'] : ['requests'], queryFn: () => api<RequestView[]>(path) });
  const client = useQueryClient();
  const [withdrawing, setWithdrawing] = useState<RequestView | null>(null);
  return (
    <section aria-label="Sent Requests">
      <h2 className="mb-2.5 text-lg font-bold">Sent Requests</h2>
      <Loaded query={requests}>
        {(list) => (list.length === 0
          ? <p className="text-muted">Requests you send, and the answers, are listed here.</p>
          : (
            <Card className="divide-y divide-line">
              {list.map((request) => (
                <div key={request.id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">{request.employee.name} {request.employee.isMeeting && <Badge tone="teal">Meeting</Badge>}</p>
                    <Badge tone={STATUS[request.status].tone}>{STATUS[request.status].text}</Badge>
                  </div>
                  <p className="text-sm">
                    {request.items.map((item, i) => (
                      <span key={item.id}>{i > 0 && ', '}{item.name} × {item.quantity !== item.originalQuantity ? <><s className="text-muted">{item.originalQuantity}</s> <b>{item.quantity}</b></> : item.quantity}</span>
                    ))}
                  </p>
                  {request.requestedByName && <p className="text-sm">Requested by {request.requestedByName} · {request.catererName}</p>}
                  {request.peonName && <p className="text-sm text-muted">Collected by: <b className="text-ink">{request.peonName}</b></p>}
                  <p className="text-sm text-muted">
                    {request.originalTotalPaise !== request.foodPaise + request.teaPaise && <s>{formatINR(request.originalTotalPaise)}</s>} <b className="text-ink">{formatINR(request.foodPaise + request.teaPaise)}</b> · {showWhen(request.createdAt)}
                  </p>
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
          onConfirm={async () => { await post(`${path}/${withdrawing.id}/withdraw`); void client.invalidateQueries({ queryKey: ['requests'] }); }}
        >{withdrawing.employee.name} will not be charged {formatINR(withdrawing.foodPaise + withdrawing.teaPaise)}. Use this if it was sent to the wrong person.</ConfirmDialog>
      )}
    </section>
  );
}
