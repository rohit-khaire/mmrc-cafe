import { LoaderCircle, Minus, Plus } from 'lucide-react';
import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';

const KINDS = {
  primary: 'bg-teal-deep text-white hover:bg-teal-press',
  plain: 'border border-line bg-white text-ink hover:bg-ground',
  danger: 'border border-due/30 bg-white text-due hover:bg-due-wash',
  dangerSolid: 'bg-due text-white hover:brightness-90',
  quiet: 'text-teal-deep hover:bg-wash',
};

export function Button({ kind = 'primary', busy, wide, className = '', children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: keyof typeof KINDS; busy?: boolean; wide?: boolean;
}) {
  return (
    <button
      type="button" disabled={disabled || busy} {...rest}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${KINDS[kind]} ${wide ? 'w-full' : ''} ${className}`}
    >
      {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

const BOX = 'min-h-11 w-full rounded-xl border bg-white px-3.5 py-2 text-base text-ink placeholder:text-muted/70';

export function Field({ label, hint, error, className = '', prefix, ...rest }: InputHTMLAttributes<HTMLInputElement> & {
  label: string; hint?: string; error?: string; prefix?: string;
}) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">{label}</label>
      <div className="relative">
        {prefix && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-muted">{prefix}</span>}
        <input
          id={id} aria-invalid={Boolean(error)} aria-describedby={error || hint ? `${id}-note` : undefined} {...rest}
          className={`${BOX} ${error ? 'border-due' : 'border-line'} ${prefix ? 'pl-8' : ''}`}
        />
      </div>
      {(error || hint) && <p id={`${id}-note`} className={`mt-1 text-sm ${error ? 'font-medium text-due' : 'text-muted'}`}>{error ?? hint}</p>}
    </div>
  );
}

export function Select({ label, hint, error, required, children, value, onChange, className = '' }: {
  label: string; hint?: string; error?: string; required?: boolean; children: ReactNode; value: string; onChange(value: string): void; className?: string;
}) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">{label}</label>
      <select
        id={id} required={required} value={value} aria-invalid={Boolean(error)}
        aria-describedby={error || hint ? `${id}-note` : undefined}
        onChange={(event) => onChange(event.target.value)}
        className={`${BOX} ${error ? 'border-due' : 'border-line'} pr-2`}
      >
        {children}
      </select>
      {(error || hint) && <p id={`${id}-note`} className={`mt-1 text-sm ${error ? 'font-medium text-due' : 'text-muted'}`}>{error ?? hint}</p>}
    </div>
  );
}

export function Checkbox({ checked, onChange, children, className = '' }: {
  checked: boolean; onChange(checked: boolean): void; children: ReactNode; className?: string;
}) {
  return (
    <label className={`flex min-h-11 cursor-pointer items-start gap-3 ${className}`}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 size-5 shrink-0 accent-teal-deep" />
      <span>{children}</span>
    </label>
  );
}

/** A row of choices where exactly one is picked. */
export function Choice<T extends string>({ label, options, value, onChange, className = '' }: {
  label: string; options: readonly { id: T; label: ReactNode }[]; value: T; onChange(value: T): void; className?: string;
}) {
  const name = useId();
  return (
    <fieldset className={className}>
      <legend className="sr-only">{label}</legend>
      <div className="flex gap-1 rounded-2xl bg-ink/6 p-1">
        {options.map((option) => (
          <label
            key={option.id}
            className={`flex min-h-10 flex-1 cursor-pointer items-center justify-center rounded-xl px-1.5 py-1.5 text-center text-sm font-semibold transition-colors has-focus-visible:outline-3 has-focus-visible:outline-teal ${
              option.id === value ? 'bg-white text-teal-deep shadow-sm' : 'text-muted hover:text-ink'}`}
          >
            <input type="radio" name={name} checked={option.id === value} onChange={() => onChange(option.id)} className="sr-only" />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Stepper({ name, value, onChange, min = 0 }: { name: string; value: number; onChange(value: number): void; min?: number }) {
  const button = 'flex size-10 items-center justify-center rounded-lg text-teal-deep hover:bg-wash disabled:text-muted/40 disabled:hover:bg-transparent';
  return (
    <div className="inline-flex items-center rounded-xl border border-line bg-white" role="group" aria-label={`Quantity of ${name}`}>
      <button type="button" className={button} disabled={value <= min} onClick={() => onChange(value - 1)} aria-label={`One less ${name}`}><Minus className="size-4" /></button>
      <span className="w-7 text-center font-bold" aria-live="polite">{value}</span>
      <button type="button" className={button} disabled={value >= 99} onClick={() => onChange(value + 1)} aria-label={`One more ${name}`}><Plus className="size-4" /></button>
    </div>
  );
}
