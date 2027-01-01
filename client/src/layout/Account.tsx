import { useQueryClient } from '@tanstack/react-query';
import { Download, LogOut, Smartphone } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { post } from '../api.ts';
import { logout, useUser } from '../auth.tsx';
import { useInstallPrompt } from '../pwa.ts';
import { Button, Field } from '../ui/controls.tsx';
import { Dialog, useAction } from '../ui/dialog.tsx';
import { Notice } from '../ui/display.tsx';
import { useToast } from '../ui/toast.tsx';

const ROLE_NAME = { employee: 'Employee', meeting: 'Meeting Account', caterer: 'Caterer', super_admin: 'Super Admin (HR)' };

export function AccountDialog({ onClose }: { onClose(): void }) {
  const user = useUser();
  const client = useQueryClient();
  const toast = useToast();
  const pwa = useInstallPrompt();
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
  const install = async () => {
    const outcome = await pwa.install();
    if (outcome === 'accepted') toast('MMRC Café has been installed.');
  };
  return (
    <Dialog title="Your Account" onClose={onClose}>
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-bold">{user.name}</p>
          <p className="text-muted">{user.username} · {ROLE_NAME[user.role]}</p>
        </div>
        <Button kind="plain" onClick={logout}><LogOut className="size-4" aria-hidden /> Log out</Button>
      </div>
      {(pwa.canPrompt || pwa.iosHint) && (
        <div className="mb-5 border-t border-line pt-5">
          {pwa.canPrompt ? (
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-bold">Install App</p>
                <p className="text-sm text-muted">Add MMRC Café to your home screen for quick access.</p>
              </div>
              <Button kind="plain" onClick={install} className="shrink-0 text-teal-deep">
                <Download className="size-4" aria-hidden /> Install
              </Button>
            </div>
          ) : (
            <div className="flex items-start gap-2.5 rounded-xl bg-wash px-3.5 py-3 text-sm text-teal-press">
              <Smartphone className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>To install on iPhone or iPad, tap <strong>Share</strong> in Safari and then <strong>Add to Home Screen</strong>.</span>
            </div>
          )}
        </div>
      )}
      <form onSubmit={submit} className="space-y-4 border-t border-line pt-5">
        <h3 className="font-bold">Change Password</h3>
        <input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden />
        <Field label="Current Password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={error?.fields.current} required />
        <Field label="New Password" type="password" autoComplete="new-password" hint="At least 8 characters" value={next} onChange={(e) => setNext(e.target.value)} error={error?.fields.next} required />
        {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" busy={busy} wide>Change Password</Button>
      </form>
    </Dialog>
  );
}
