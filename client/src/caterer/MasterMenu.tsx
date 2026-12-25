import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenText, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { formatINR, parseRupees, type Category, type MenuItem, type MenuRequest } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { Button, Choice, Field } from '../ui/controls.tsx';
import { ConfirmDialog, Dialog, useAction } from '../ui/dialog.tsx';
import { Badge, Card, CategoryBadge, Empty, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { showWhen } from '../ui/format.ts';
import { useToast } from '../ui/toast.tsx';

export const useMasterMenu = () =>
  useQuery({ queryKey: ['masterMenu'], queryFn: () => api<{ items: MenuItem[]; requests: MenuRequest[] }>('/caterer/menu') });

const KIND = { add: 'New item', edit: 'Change', remove: 'Removal' };
const CATEGORIES = [{ id: 'food', label: 'Food' }, { id: 'tea', label: 'Tea' }] as const;

export function MasterMenu() {
  const menu = useMasterMenu();
  const client = useQueryClient();
  const [editing, setEditing] = useState<MenuItem | 'new' | null>(null);
  const [removing, setRemoving] = useState<MenuItem | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ['masterMenu'] });
  return (
    <>
      <PageTitle title="Change menu" note="HR approves every new item, change and removal">
        <Button onClick={() => setEditing('new')}><Plus className="size-5" aria-hidden /> Add item</Button>
      </PageTitle>
      <Loaded query={menu}>
        {({ items, requests }) => {
          const waiting = new Set(requests.filter((request) => request.status === 'pending').map((request) => request.itemId));
          return (
            <div className="grid items-start gap-6 lg:grid-cols-[1fr_22rem]">
              <section aria-label="Master menu">
                {items.length === 0
                  ? <Empty icon={BookOpenText} title="Your menu is empty">Add your first item. Once HR approves it, you can put it on today's menu.</Empty>
                  : (
                    <Card className="divide-y divide-line">
                      {items.map((item) => (
                        <div key={item.id} className="flex items-center gap-2 py-2 pr-2 pl-4">
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold break-words">{item.name}</p>
                            <p className="mt-0.5 flex items-center gap-2"><span className="font-bold">{formatINR(item.pricePaise)}</span> <CategoryBadge category={item.category} /></p>
                          </div>
                          {waiting.has(item.id)
                            ? <span className="pr-2"><Badge tone="wait">Waiting for HR</Badge></span>
                            : (
                              <>
                                <Button kind="quiet" className="w-11 px-0!" aria-label={`Edit ${item.name}`} onClick={() => setEditing(item)}><Pencil className="size-5" /></Button>
                                <Button kind="quiet" className="w-11 px-0! text-due!" aria-label={`Remove ${item.name}`} onClick={() => setRemoving(item)}><Trash2 className="size-5" /></Button>
                              </>
                            )}
                        </div>
                      ))}
                    </Card>
                  )}
              </section>
              <section aria-label="Requests to HR">
                <h2 className="mb-2.5 text-lg font-bold">Requests to HR</h2>
                {requests.length === 0
                  ? <p className="text-muted">Items you send for approval are listed here.</p>
                  : (
                    <Card className="divide-y divide-line">
                      {requests.map((request) => (
                        <div key={request.id} className="px-4 py-3">
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold">{request.name} <span className="font-normal text-muted">· {formatINR(request.pricePaise)}</span></p>
                            <Badge tone={request.status === 'pending' ? 'wait' : request.status === 'approved' ? 'food' : 'due'}>
                              {request.status === 'pending' ? 'Waiting' : request.status === 'approved' ? 'Approved' : 'Rejected'}
                            </Badge>
                          </div>
                          <p className="text-sm text-muted">{KIND[request.kind]} · {showWhen(request.createdAt)}</p>
                          {request.decisionReason && <p className="mt-1 text-sm">HR: {request.decisionReason}</p>}
                        </div>
                      ))}
                    </Card>
                  )}
              </section>
            </div>
          );
        }}
      </Loaded>
      {editing && <ItemDialog item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={refresh} />}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name}?`} action="Ask HR to remove" danger onClose={() => setRemoving(null)}
          onConfirm={async () => { await post('/caterer/menu/requests', { kind: 'remove', itemId: removing.id }); void refresh(); }}
        >It stays on your menu until HR approves. Past orders keep it in their history.</ConfirmDialog>
      )}
    </>
  );
}

function ItemDialog({ item, onClose, onDone }: { item: MenuItem | null; onClose(): void; onDone(): void }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [name, setName] = useState(item?.name ?? '');
  const [price, setPrice] = useState(item ? String(item.pricePaise / 100) : '');
  const [category, setCategory] = useState<Category>(item?.category ?? 'food');
  const paise = parseRupees(price);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const change = { name, category, pricePaise: paise };
    if (!(await run(() => post('/caterer/menu/requests', item ? { kind: 'edit', itemId: item.id, ...change } : { kind: 'add', ...change })))) return;
    toast('Sent to HR for approval.');
    onDone();
    onClose();
  };
  return (
    <Dialog title={item ? `Change ${item.name}` : 'Add an item'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Item name" placeholder="For example: Poha" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} error={error?.fields.name} />
        <Field label="Price" prefix="₹" inputMode="decimal" autoComplete="off" placeholder="0" value={price} onChange={(e) => setPrice(e.target.value)} error={error?.fields.pricePaise ?? (price && paise === null ? 'Enter a price such as 25 or 12.50' : undefined)} />
        <div>
          <p className="mb-1.5 text-sm font-semibold">Category</p>
          <Choice label="Category" options={CATEGORIES} value={category} onChange={(id) => setCategory(id)} />
          <p className="mt-1.5 text-sm text-muted">{category === 'food' ? 'Paid from the Food wallet.' : 'Paid from the Tea wallet, and available all day.'}</p>
        </div>
        {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" wide busy={busy} disabled={!name.trim() || paise === null}>Send to HR for approval</Button>
      </form>
    </Dialog>
  );
}
