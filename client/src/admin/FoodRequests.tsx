import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ClipboardCheck } from 'lucide-react';
import { useState } from 'react';
import { formatINR, type MenuRequest } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { Button, Choice } from '../ui/controls.tsx';
import { ReasonDialog, useAction } from '../ui/dialog.tsx';
import { Badge, Card, CategoryBadge, Empty, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { showWhen } from '../ui/format.ts';
import { useToast } from '../ui/toast.tsx';
import { usePendingRequests } from './index.tsx';

const KIND = { add: { text: 'New item', tone: 'teal' }, edit: { text: 'Change', tone: 'wait' }, remove: { text: 'Removal', tone: 'due' } } as const;

export function FoodRequests() {
  const [tab, setTab] = useState<'pending' | 'decided'>('pending');
  const pending = usePendingRequests();
  const decided = useQuery({ queryKey: ['menuRequests', 'decided'], queryFn: () => api<MenuRequest[]>('/admin/menu-requests?status=decided'), enabled: tab === 'decided' });
  return (
    <div className="mx-auto max-w-3xl">
      <PageTitle title="Food requests" note="Items caterers want to add, change or remove" />
      <Choice label="Show" className="mb-5 max-w-sm" value={tab} onChange={(id) => setTab(id)} options={[{ id: 'pending', label: 'Waiting' }, { id: 'decided', label: 'Decided' }]} />
      <Loaded query={tab === 'pending' ? pending : decided}>
        {(requests) => (requests.length === 0
          ? <Empty icon={ClipboardCheck} title={tab === 'pending' ? 'Nothing waiting for you' : 'No decisions yet'}>{tab === 'pending' && 'New requests from caterers appear here by themselves.'}</Empty>
          : <div className="space-y-4">{requests.map((request) => <RequestCard key={request.id} request={request} />)}</div>)}
      </Loaded>
    </div>
  );
}

function RequestCard({ request }: { request: MenuRequest }) {
  const client = useQueryClient();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [rejecting, setRejecting] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: ['menuRequests'] });
  const { current } = request;
  const approve = async () => {
    const ok = await run(() => post(`/admin/menu-requests/${request.id}/approve`));
    void refresh();
    if (ok) toast(`${request.name}: approved.`);
  };
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Badge tone={KIND[request.kind].tone}>{KIND[request.kind].text}</Badge>
          <p className="mt-1.5 text-sm text-muted">{request.catererName} · {showWhen(request.createdAt)}</p>
        </div>
        {request.status !== 'pending' && <Badge tone={request.status === 'approved' ? 'food' : 'due'}>{request.status === 'approved' ? 'Approved' : 'Rejected'}</Badge>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {request.kind === 'edit' && current && (
          <>
            <ItemLine item={current} old />
            <ArrowRight className="size-5 text-muted" aria-label="changes to" />
          </>
        )}
        <ItemLine item={request} />
      </div>
      {request.decisionReason && <p className="mt-2 text-sm">Reason: {request.decisionReason}</p>}
      {error && <Notice tone="due" className="mt-3">{error.message}</Notice>}
      {request.status === 'pending' && (
        <div className="mt-4 flex gap-3">
          <Button className="flex-1 sm:flex-none sm:px-8" busy={busy} onClick={approve}>Approve</Button>
          <Button kind="danger" className="flex-1 sm:flex-none sm:px-8" onClick={() => setRejecting(true)}>Reject</Button>
        </div>
      )}
      {rejecting && (
        <ReasonDialog
          title={`Reject ${request.name}?`} note={`${request.catererName} will see your reason.`} action="Reject" placeholder="For example: the price is too high"
          onSubmit={async (reason) => { await post(`/admin/menu-requests/${request.id}/reject`, { reason }); void refresh(); }} onClose={() => setRejecting(false)}
        />
      )}
    </Card>
  );
}

const ItemLine = ({ item, old }: { item: Pick<MenuRequest, 'name' | 'category' | 'pricePaise'>; old?: boolean }) => (
  <p className={`flex items-center gap-2 text-lg font-bold ${old ? 'text-muted' : ''}`}><span className="break-words">{item.name}</span> {formatINR(item.pricePaise)} <CategoryBadge category={item.category} /></p>
);
