import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiFailure, post } from '../api.ts';
import { Button } from '../ui/controls.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { csvRows, formValues, headers, preview } from './importRows.ts';

export type Prefill = { values: ReturnType<typeof formValues>; note: string };
type Form = (prefill: Prefill, close: (saved: boolean) => void) => ReactNode;

// These rows have nothing to correct, so they get no "Fill details" button.
const UNCONFIRMED = 'Could not confirm. Check Employees before retrying.';
const notFlagged = ['', 'Created', 'Skipped', UNCONFIRMED];

export function EmployeeImport({ form }: { form: Form }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button kind="plain" onClick={() => setOpen(true)}>Import employees</Button>
    {open && <ImportDialog form={form} close={() => setOpen(false)} />}
  </>;
}

function ImportDialog({ form, close }: { form: Form; close(): void }) {
  const client = useQueryClient();
  const [rows, setRows] = useState<ReturnType<typeof preview>>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [finished, setFinished] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [fillingRow, setFillingRow] = useState<number | null>(null);
  const ready = rows.filter(r => r.data);
  const filling = rows.find(r => r.number === fillingRow);
  const summary = (stopped ? 'Import stopped. ' : '') + rows.filter(r => r.issue === 'Created').length + ' of ' + rows.length + ' created. Review the results below.';
  async function load(file: File) {
    setRows([]); setMessage('Reading file…'); setBusy(true); setFinished(false); setStopped(false);
    try {
      if (file.size > 2_000_000 || !/\.(csv|xlsx)$/i.test(file.name)) throw new Error('Choose a CSV or XLSX up to 2 MB.');
      const table = /\.csv$/i.test(file.name) ? csvRows(await file.text()) :
        await (await import('read-excel-file/browser')).readSheet(file).catch(() => { throw new Error('Cannot read this workbook. Save it as an unprotected XLSX.'); });
      setRows(preview(table)); setMessage('');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Could not open file.'); }
    finally { setBusy(false); }
  }
  async function create() {
    setBusy(true);
    let created = 0;
    let stopped = false;
    const results = rows.slice();
    try {
      for (const row of ready) {
        setMessage('Creating employees… ' + created + ' created');
        let issue = 'Created';
        try {
          await post('/admin/employees', row.data);
          created++;
        } catch (e) {
          if (e instanceof ApiFailure && [400,409,422].includes(e.status)) issue = e.message;
          else { issue = UNCONFIRMED; stopped = true; }
        }
        results[rows.indexOf(row)] = { ...row, data: undefined, issue };
        setRows(results.slice());
        if (stopped) break;
      }
    } finally {
      setRows(results.map(r => ({ ...r, data: undefined, issue: r.issue || 'Skipped' })));
      setMessage(''); setStopped(stopped);
      setFinished(true); setBusy(false);
      void client.invalidateQueries({queryKey: ['/admin/employees']});
    }
  }
  function filled(saved: boolean) {
    setFillingRow(null);
    if (!saved) return;
    setRows(rows.map(r => r.number === fillingRow ? { ...r, data: undefined, issue: 'Created' } : r));
    void client.invalidateQueries({queryKey: ['/admin/employees']});
  }
  return <><Dialog title="Import employees" onClose={() => { if (!busy) close(); }}>
    <div className="space-y-4">
      <a className="font-semibold underline" download="employees.csv" href={'data:text/csv;charset=utf-8,' + encodeURIComponent(headers.join(',') + '\r\n')}>Download CSV template</a>
      <p className="text-sm">CSV or Excel (.xlsx, first sheet), up to 500 rows and 2 MB. Use Yes or No for Has Sodexo. Format IDs and passwords as text. Use unique passwords of at least 8 characters and keep the file private.</p>
      <input aria-label="Employee file" className="w-full" type="file" accept=".csv,.xlsx" disabled={busy} onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ''; if (file) void load(file);
      }}/>
      <p role="status">{finished ? summary : message || (rows.length ? ready.length + ' ready. Invalid rows and existing usernames, emails or IDs will be skipped.' : '')}</p>
      <ol className="max-h-60 overflow-auto divide-y divide-line text-sm">
        {rows.map(r => <li key={r.number} className="py-2 break-words">Row {r.number} · {r.label}
          <div className={r.issue && r.issue !== 'Created' ? 'text-due' : 'text-teal-deep'}>{r.issue || (r.data?.isSodexo ? 'Ready · Sodexo' : 'Ready · Standard')}</div>
          {!notFlagged.includes(r.issue) && <Button kind="plain" className="mt-1" disabled={busy} aria-label={'Fill details for row ' + r.number} onClick={() => setFillingRow(r.number)}>Fill details</Button>}</li>)}
      </ol>
      {finished ? <Button wide onClick={close}>Done</Button> :
        <Button wide busy={busy} disabled={!ready.length} onClick={create}>Create {ready.length} employees and credit wallets</Button>}
    </div>
  </Dialog>
  {filling && form({ values: formValues(filling.values), note: 'Row ' + filling.number + ' of the file: ' + filling.issue + '. Check every field before adding.' }, filled)}
  </>;
}
