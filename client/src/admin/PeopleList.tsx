import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Pencil, Plus, RotateCcw, Trash2, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Page } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { Button, Choice, Field } from '../ui/controls.tsx';
import { ConfirmDialog } from '../ui/dialog.tsx';
import { Card, Empty, Loaded, PageTitle } from '../ui/display.tsx';
import { useToast } from '../ui/toast.tsx';
import { useDebounced } from '../ui/useDebounced.ts';

const PAGE_SIZE = 50;

/** The list, search, delete and bring-back that employees and vendors share. */
export function PeopleList<T extends { id: number; isActive: boolean }>({ title, one, path, icon, searchHint, nameOf, details, deleteNote, extra, form }: {
  title: string; one: string; path: string; icon: LucideIcon; searchHint: string;
  nameOf(row: T): string; details(row: T): ReactNode; deleteNote: string; extra?: ReactNode;
  form(row: T | null, close: (saved: boolean) => void): ReactNode;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<T | 'new' | null>(null);
  const [deleting, setDeleting] = useState<T | null>(null);
  const q = useDebounced(search.trim());
  const list = useQuery({
    queryKey: [path, status, q, page], placeholderData: keepPreviousData,
    queryFn: () => api<Page<T>>(`${path}?status=${status}&page=${page}&q=${encodeURIComponent(q)}`),
  });
  const refresh = () => client.invalidateQueries({ queryKey: [path] });
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / PAGE_SIZE));

  return (
    <>
      <PageTitle title={title} note={list.data && `${list.data.total} ${status === 'active' ? 'active' : 'deleted'}`}>
        <Button onClick={() => setEditing('new')}><Plus className="size-5" aria-hidden /> Add {one}</Button>
      </PageTitle>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        {extra}
        <Field label={`Find ${one === 'employee' ? 'an employee' : one === 'meeting' ? 'a meeting account' : 'a vendor'}`} type="search" placeholder={searchHint} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="min-w-60 flex-1" />
        <Choice label="Show" value={status} onChange={(id) => { setStatus(id); setPage(1); }} options={[{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Deleted' }]} className="w-full sm:w-56" />
      </div>
      <Loaded query={list}>
        {({ rows }) => (rows.length === 0
          ? <Empty icon={icon} title={q ? `No match for “${q}”` : status === 'active' ? `No ${title.toLowerCase()} yet` : 'Nothing deleted'}>{!q && status === 'active' && `Add the first ${one} to get started.`}</Empty>
          : (
            <Card className="divide-y divide-line">
              {rows.map((row) => (
                <div key={row.id} className="flex items-center gap-2 py-2.5 pr-2 pl-4">
                  <div className="min-w-0 flex-1">{details(row)}</div>
                  {row.isActive
                    ? (
                      <>
                        <Button kind="quiet" className="w-11 px-0!" aria-label={`Edit ${nameOf(row)}`} onClick={() => setEditing(row)}><Pencil className="size-5" /></Button>
                        <Button kind="quiet" className="w-11 px-0! text-due!" aria-label={`Delete ${nameOf(row)}`} onClick={() => setDeleting(row)}><Trash2 className="size-5" /></Button>
                      </>
                    )
                    : (
                      <Button
                        kind="plain"
                        onClick={async () => {
                          await post(`${path}/${row.id}/reactivate`).then(() => toast(`${nameOf(row)} is active again.`), (error: Error) => toast(error.message, 'bad'));
                          void refresh();
                        }}
                      ><RotateCcw className="size-4" aria-hidden /> Bring back</Button>
                    )}
                </div>
              ))}
            </Card>
          ))}
      </Loaded>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3">
          <Button kind="plain" disabled={page === 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft className="size-5" /></Button>
          <span className="font-semibold">Page {page} of {pages}</span>
          <Button kind="plain" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight className="size-5" /></Button>
        </div>
      )}
      {editing && form(editing === 'new' ? null : editing, (saved) => {
        setEditing(null);
        if (!saved) return;
        void refresh();
        toast(editing === 'new' ? `The ${one} was added.` : 'Changes saved.');
      })}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${nameOf(deleting)}?`} action={`Delete ${one}`} danger onClose={() => setDeleting(null)}
          onConfirm={async () => { await api(`${path}/${deleting.id}`, { method: 'DELETE' }); void refresh(); toast(`${nameOf(deleting)} was deleted.`); }}
        >{deleteNote}</ConfirmDialog>
      )}
    </>
  );
}
