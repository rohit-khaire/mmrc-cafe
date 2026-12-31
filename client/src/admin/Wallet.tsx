import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Wallet as WalletIcon } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { formatINR, MAX_AMOUNT_PAISE, type AllowanceSettings } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button, Field } from '../ui/controls.tsx';
import { useAction } from '../ui/dialog.tsx';
import { Card, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { parseNonNegativeRupees, showDateTime, showMonth } from '../ui/format.ts';
import { useToast } from '../ui/toast.tsx';

export const useAllowanceSettings = () =>
  useQuery({ queryKey: ['allowance'], queryFn: () => api<AllowanceSettings>('/admin/allowance'), refetchInterval: false });

export function Wallet() {
  const query = useAllowanceSettings();
  return (
    <>
      <PageTitle
        title="Monthly Coupon Allowance"
        note="Changes take effect from the 1st of next month. Current month credits are never affected."
      />
      <Loaded query={query}>
        {(settings) => <WalletEditor settings={settings} />}
      </Loaded>
    </>
  );
}

const toRupeeInput = (paise: number) => String(paise / 100);

function WalletEditor({ settings }: { settings: AllowanceSettings }) {
  const client = useQueryClient();
  const toast = useToast();
  const { busy, error, run } = useAction();

  const effectiveNext = settings.scheduled ?? settings.current;
  const [foodInput, setFoodInput] = useState(toRupeeInput(effectiveNext.food));
  const [teaInput, setTeaInput] = useState(toRupeeInput(effectiveNext.tea));
  const [localErrors, setLocalErrors] = useState<{ food?: string; tea?: string }>({});

  useEffect(() => {
    setFoodInput(toRupeeInput(effectiveNext.food));
    setTeaInput(toRupeeInput(effectiveNext.tea));
  }, [effectiveNext.food, effectiveNext.tea]);

  const foodPaise = parseNonNegativeRupees(foodInput);
  const teaPaise = parseNonNegativeRupees(teaInput);
  const validPreview = foodPaise !== null && teaPaise !== null && foodPaise <= MAX_AMOUNT_PAISE && teaPaise <= MAX_AMOUNT_PAISE;
  const currentTotal = settings.current.food + settings.current.tea;
  const nextLabel = showMonth(settings.nextMonth);
  const currentLabel = showMonth(settings.currentMonth);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const nextErrors: { food?: string; tea?: string } = {};
    if (foodPaise === null) nextErrors.food = 'Enter an amount (0 or more)';
    else if (foodPaise > MAX_AMOUNT_PAISE) nextErrors.food = `The most you can enter is ${formatINR(MAX_AMOUNT_PAISE)}`;
    if (teaPaise === null) nextErrors.tea = 'Enter an amount (0 or more)';
    else if (teaPaise > MAX_AMOUNT_PAISE) nextErrors.tea = `The most you can enter is ${formatINR(MAX_AMOUNT_PAISE)}`;
    setLocalErrors(nextErrors);
    if (nextErrors.food || nextErrors.tea) return;

    let updated: AllowanceSettings | undefined;
    const ok = await run(async () => {
      updated = await api<AllowanceSettings>('/admin/allowance', {
        method: 'PUT',
        body: { foodPaise, teaPaise },
      });
    });
    if (!ok || !updated) return;
    client.setQueryData(['allowance'], updated);
    toast(`New allowance saved for ${nextLabel} onwards (${formatINR(foodPaise! + teaPaise!)}).`);
  };

  return (
    <div className="max-w-2xl space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="p-5">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted">
            <WalletIcon className="size-4 text-teal-deep" aria-hidden />
            Active this month ({currentLabel})
          </div>
          <p className="text-3xl font-extrabold tracking-tight">{formatINR(currentTotal)}</p>
          <p className="mt-1 text-sm text-muted">
            Food: <b className="text-ink">{formatINR(settings.current.food)}</b> · Tea: <b className="text-ink">{formatINR(settings.current.tea)}</b>
          </p>
          <p className="mt-1 text-sm text-muted">
            Sodexo employees (Tea only): <b className="text-ink">{formatINR(settings.current.tea)}</b>
          </p>
        </Card>

        <Card className={`p-5 ${settings.scheduled ? 'border-teal/40 bg-wash' : ''}`}>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted">
            <CalendarClock className="size-4 text-teal-deep" aria-hidden />
            From {nextLabel}
          </div>
          <p className="text-3xl font-extrabold tracking-tight">{formatINR(effectiveNext.food + effectiveNext.tea)}</p>
          <p className="mt-1 text-sm text-muted">
            Food: <b className="text-ink">{formatINR(effectiveNext.food)}</b> · Tea: <b className="text-ink">{formatINR(effectiveNext.tea)}</b>
          </p>
          <p className="mt-1 text-sm text-muted">
            {settings.scheduled
              ? <>Scheduled{settings.updatedAt ? ` on ${showDateTime(settings.updatedAt)}` : ''}</>
              : 'Same as this month (no change scheduled)'}
          </p>
        </Card>
      </div>

      <Card className="p-5 lg:p-6">
        <h2 className="mb-1 text-lg font-bold">Change Monthly Coupon Allowance</h2>
        <p className="mb-4 text-sm text-muted">
          Enter the new Food and Tea amounts. These amounts will be credited to employees from <b>{nextLabel}</b> onwards.
        </p>

        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="New Food Amount"
              prefix="₹"
              inputMode="decimal"
              value={foodInput}
              error={localErrors.food ?? error?.fields.foodPaise}
              onChange={(e) => {
                setFoodInput(e.target.value);
                setLocalErrors((prev) => ({ ...prev, food: undefined }));
              }}
              required
            />
            <Field
              label="New Tea Amount"
              prefix="₹"
              inputMode="decimal"
              value={teaInput}
              error={localErrors.tea ?? error?.fields.teaPaise}
              onChange={(e) => {
                setTeaInput(e.target.value);
                setLocalErrors((prev) => ({ ...prev, tea: undefined }));
              }}
              required
            />
          </div>

          <div className="rounded-xl border border-line bg-ground px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-muted">New Total (non-Sodexo)</span>
              <span className="text-2xl font-extrabold tracking-tight text-ink">
                {validPreview ? formatINR(foodPaise! + teaPaise!) : '—'}
              </span>
            </div>
            {validPreview && (
              <p className="mt-1 text-sm text-muted">
                {formatINR(foodPaise!)} Food + {formatINR(teaPaise!)} Tea · Sodexo (Tea only): <b className="text-ink">{formatINR(teaPaise!)}</b>
              </p>
            )}
          </div>

          <Notice tone="wait">
            With effect from <b>{nextLabel}</b> onwards. Credits already given for <b>{currentLabel}</b> (and normal joins during {currentLabel}) will not change.
          </Notice>

          {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}

          <Button type="submit" wide busy={busy} className="min-h-12">
            Save for {nextLabel} onwards
          </Button>
        </form>
      </Card>
    </div>
  );
}
