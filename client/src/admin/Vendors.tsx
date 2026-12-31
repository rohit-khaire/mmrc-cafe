import { Store } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { CatererRow } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button, Field } from '../ui/controls.tsx';
import { Dialog, useAction } from '../ui/dialog.tsx';
import { Notice } from '../ui/display.tsx';
import { PeopleList } from './PeopleList.tsx';

const PATH = '/admin/caterers';

export const Vendors = () => (
  <PeopleList<CatererRow>
    title="Vendors" one="vendor" path={PATH} icon={Store} searchHint="Business, contact person or phone" nameOf={(row) => row.businessName}
    deleteNote="They can no longer log in, their menu disappears and their QR code stops working. Collect any outstanding money first. Past transactions stay in the reports, and you can bring them back later."
    details={(row) => (
      <>
        <p className="font-semibold break-words">{row.businessName}</p>
        <p className="text-sm text-muted">{[row.contactPerson, row.phone, row.email].filter(Boolean).join(' · ') || 'No contact details'}</p>
        <p className="text-sm break-words text-muted">Login: {row.username}{!row.email && ' · No email'}</p>
      </>
    )}
    form={(row, close) => <VendorForm row={row} close={close} />}
  />
);

function VendorForm({ row, close }: { row: CatererRow | null; close(saved: boolean): void }) {
  const { busy, error, run } = useAction();
  const [form, setForm] = useState({
    businessName: row?.businessName ?? '', contactPerson: row?.contactPerson ?? '', phone: row?.phone ?? '', email: row?.email ?? '', username: row?.username ?? '', password: '',
  });
  const field = (key: keyof typeof form) => ({
    value: form[key], error: error?.fields[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = { ...form, password: form.password || undefined };
    if (await run(() => api(row ? `${PATH}/${row.id}` : PATH, { method: row ? 'PATCH' : 'POST', body }))) close(true);
  };
  return (
    <Dialog title={row ? `Edit ${row.businessName}` : 'Add vendor'} onClose={() => close(false)}>
      <form onSubmit={submit} className="space-y-4" autoComplete="off">
        {row && !row.email && <Notice tone="wait">This vendor has no email yet. Add it to save any change.</Notice>}
        <Field label="Business name" {...field('businessName')} maxLength={120} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Contact person" {...field('contactPerson')} maxLength={120} />
          <Field label="Phone" type="tel" {...field('phone')} maxLength={30} />
        </div>
        <Field label="Email" type="email" {...field('email')} maxLength={200} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" autoCapitalize="none" spellCheck={false} autoComplete="off" {...field('username')} maxLength={60} required />
          <Field
            label={row ? 'New password (optional)' : 'Password'} type="text" autoComplete="new-password" spellCheck={false}
            hint={row ? 'Leave empty to keep the current one' : 'At least 8 characters. Tell it to the vendor.'} {...field('password')} required={!row}
          />
        </div>
        {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" wide busy={busy} className="min-h-12">{row ? 'Save changes' : 'Add vendor'}</Button>
      </form>
    </Dialog>
  );
}
