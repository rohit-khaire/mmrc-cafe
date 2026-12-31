import { CalendarDays } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { MeetingRow } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button, Field } from '../ui/controls.tsx';
import { Dialog, useAction } from '../ui/dialog.tsx';
import { Badge, Notice } from '../ui/display.tsx';
import { PeopleList } from './PeopleList.tsx';

const PATH = '/admin/meetings';

export const Meetings = () => (
  <PeopleList<MeetingRow>
    title="Meetings"
    one="meeting"
    path={PATH}
    icon={CalendarDays}
    searchHint="Meeting name, email or username"
    nameOf={(row) => row.name}
    deleteNote="They can no longer log in or place orders. Past meeting orders stay in the reports and in Caterer payable. You can bring them back later."
    details={(row) => (
      <>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
          <span className="break-words">{row.name}</span>
          <Badge tone="teal">Payable by MMRC</Badge>
        </p>
        <p className="text-sm break-words text-muted">Login: {row.username} · {row.email}</p>
      </>
    )}
    form={(row, close) => <MeetingForm row={row} close={close} />}
  />
);

function MeetingForm({ row, close }: { row: MeetingRow | null; close(saved: boolean): void }) {
  const { busy, error, run } = useAction();
  const [form, setForm] = useState({
    name: row?.name ?? '',
    email: row?.email ?? '',
    username: row?.username ?? '',
    password: '',
  });
  const field = (key: keyof typeof form) => ({
    value: form[key],
    error: error?.fields[key],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = { ...form, password: form.password || undefined };
    if (await run(() => api(row ? `${PATH}/${row.id}` : PATH, { method: row ? 'PATCH' : 'POST', body }))) close(true);
  };
  return (
    <Dialog title={row ? `Edit ${row.name}` : 'Add meeting account'} onClose={() => close(false)}>
      <form onSubmit={submit} className="space-y-4" autoComplete="off">
        <Notice tone="wait">
          No monthly wallet credits or spending limit. Everything ordered or paid by this account is recorded as <b>Payable by MMRC</b>.
        </Notice>
        <Field label="Meeting name" placeholder="For example: Board Room" {...field('name')} maxLength={120} required />
        <Field label="Email" type="email" hint="For 5 PM request reminders and 7 PM auto-debit notices" {...field('email')} maxLength={200} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" autoCapitalize="none" spellCheck={false} autoComplete="off" {...field('username')} maxLength={60} required />
          <Field
            label={row ? 'New password (optional)' : 'Password'}
            type="text"
            autoComplete="new-password"
            spellCheck={false}
            hint={row ? 'Leave empty to keep the current one' : 'At least 8 characters. Give to the peon.'}
            {...field('password')}
            required={!row}
          />
        </div>
        {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" wide busy={busy} className="min-h-12">{row ? 'Save changes' : 'Add meeting account'}</Button>
      </form>
    </Dialog>
  );
}
