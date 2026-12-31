import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { HelperNames } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { logout, useUser } from '../auth.tsx';
import { PushSetting } from './PushSetting.tsx';
import { Button, Field } from '../ui/controls.tsx';
import { Dialog, useAction } from '../ui/dialog.tsx';
import { Loaded, Notice } from '../ui/display.tsx';
import { useToast } from '../ui/toast.tsx';

const ROLE_NAME = { employee: 'Employee', caterer: 'Caterer', super_admin: 'Super Admin (HR)' };

export function AccountDialog({ onClose }: { onClose(): void }) {
  const user = useUser();
  const client = useQueryClient();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const { busy, error, run } = useAction();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!(await run(() => post('/auth/password', { current, next })))) return;
    void client.invalidateQueries({ queryKey: ['me'] });
    toast('Password changed. Other devices have been signed out.');
    onClose();
  };
  return (
    <Dialog title="Your account" onClose={onClose}>
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-bold">{user.name}</p>
          <p className="text-muted">{user.username} · {ROLE_NAME[user.role]}</p>
        </div>
        <Button kind="plain" onClick={logout}><LogOut className="size-4" aria-hidden /> Log out</Button>
      </div>
      {user.role === 'super_admin' && <EmailForm onSaved={onClose} />}
      {user.role === 'employee' && <Helpers onSaved={onClose} />}
      {user.role !== 'super_admin' && <PushSetting />}
      <form onSubmit={submit} className="space-y-4 border-t border-line pt-5">
        <h3 className="font-bold">Change password</h3>
        <input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden />
        <Field label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={error?.fields.current} required />
        <Field label="New password" type="password" autoComplete="new-password" hint="At least 8 characters" value={next} onChange={(e) => setNext(e.target.value)} error={error?.fields.next} required />
        {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" busy={busy} wide>Change password</Button>
      </form>
    </Dialog>
  );
}

/** HR's own address. HR sets everyone else's on their record. */
function EmailForm({ onSaved }: { onSaved(): void }) {
  const user = useUser();
  const client = useQueryClient();
  const toast = useToast();
  const [email, setEmail] = useState(user.email ?? '');
  const { busy, error, run } = useAction();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!(await run(() => post('/admin/email', { email })))) return;
    void client.invalidateQueries({ queryKey: ['me'] });
    toast('Email saved.');
    onSaved();
  };
  return (
    <form onSubmit={submit} className="mb-5 space-y-4 border-t border-line pt-5">
      <Field label="Your email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={error?.fields.email} maxLength={200} required />
      {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
      <Button type="submit" kind="plain" busy={busy} wide>Save email</Button>
    </form>
  );
}

/** The form opens only once the saved names have loaded, so saving can't wipe them by accident. */
function Helpers({ onSaved }: { onSaved(): void }) {
  const saved = useQuery({ queryKey: ['helpers'], queryFn: () => api<HelperNames>('/employee/helpers') });
  return <Loaded query={saved}>{({ names }) => <HelpersForm saved={names} onSaved={onSaved} />}</Loaded>;
}

function HelpersForm({ saved, onSaved }: { saved: string[]; onSaved(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [first, setFirst] = useState(saved[0] ?? '');
  const [second, setSecond] = useState(saved[1] ?? '');
  const { busy, error, run } = useAction();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!(await run(() => post('/employee/helpers', { names: [first, second] })))) return;
    void client.invalidateQueries({ queryKey: ['helpers'] });
    toast('Helper names saved.');
    onSaved();
  };
  return (
    <form onSubmit={submit} className="mb-5 space-y-4 border-t border-line pt-5">
      <h3 className="font-bold">My helpers</h3>
      <p className="text-sm text-muted">The caterer can pick these names when someone collects for you.</p>
      <Field label="Helper 1" autoComplete="off" value={first} onChange={(e) => setFirst(e.target.value)} maxLength={60} />
      <Field label="Helper 2" autoComplete="off" value={second} onChange={(e) => setSecond(e.target.value)} maxLength={60} />
      {error && <Notice tone="due">{error.message}</Notice>}
      <Button type="submit" kind="plain" busy={busy} wide>Save helpers</Button>
    </form>
  );
}
