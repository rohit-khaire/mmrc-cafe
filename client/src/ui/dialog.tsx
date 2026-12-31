import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiFailure } from '../api.ts';
import { Button } from './controls.tsx';
import { Notice } from './display.tsx';

/** A window over the page. It slides up from the bottom on phones and is centred on laptops. */
export function Dialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal(); // keeps the keyboard focus inside and closes on Esc
    const before = document.body.style.overflow; // another window may already be open underneath
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = before;
      dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref} aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="animate-rise mx-auto mt-auto mb-0 max-h-[92dvh] w-full max-w-full overflow-y-auto rounded-t-3xl bg-white text-ink sm:my-auto sm:max-w-lg sm:rounded-3xl"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-white px-5 py-3">
        <h2 id={id} className="text-lg font-bold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 flex size-11 items-center justify-center rounded-xl text-muted hover:bg-ground"><X className="size-5" /></button>
      </div>
      <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
    </dialog>
  );
}

/** Runs the work of a form or button: shows it is busy, blocks a second tap, and keeps the error to display. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiFailure | null>(null);
  const running = useRef(false);
  async function run(work: () => Promise<unknown>): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (failure) {
      if (!(failure instanceof ApiFailure)) throw failure;
      setError(failure);
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

export function ConfirmDialog({ title, children, action, danger, onConfirm, onClose }: {
  title: string; children: ReactNode; action: string; danger?: boolean; onConfirm(): Promise<unknown>; onClose(): void;
}) {
  const { busy, error, run } = useAction();
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="space-y-4">
        <div>{children}</div>
        {error && <Notice tone="due">{error.message}</Notice>}
        <div className="flex gap-3">
          <Button kind="plain" className="flex-1" onClick={onClose}>Go back</Button>
          <Button kind={danger ? 'dangerSolid' : 'primary'} className="flex-1" busy={busy} onClick={async () => (await run(onConfirm)) && onClose()}>{action}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export function ReasonDialog({ title, note, action, placeholder, onSubmit, onClose }: {
  title: string; note: ReactNode; action: string; placeholder: string; onSubmit(reason: string): Promise<unknown>; onClose(): void;
}) {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const id = useId();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await run(() => onSubmit(reason))) onClose();
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p>{note}</p>
        <div>
          <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">Reason</label>
          <textarea
            id={id} value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={300} placeholder={placeholder}
            className="w-full rounded-xl border border-line px-3.5 py-2.5 text-base placeholder:text-muted/70"
          />
        </div>
        {error && <Notice tone="due">{error.message}</Notice>}
        <div className="flex gap-3">
          <Button kind="plain" className="flex-1" onClick={onClose}>Go back</Button>
          <Button type="submit" kind="dangerSolid" className="flex-1" busy={busy} disabled={!reason.trim()}>{action}</Button>
        </div>
      </form>
    </Dialog>
  );
}
