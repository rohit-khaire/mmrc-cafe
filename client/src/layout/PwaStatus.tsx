import { RefreshCw, WifiOff } from 'lucide-react';
import { useOnline, usePwaUpdate } from '../pwa.ts';

/** Shows unobtrusive offline and app-update banners without interrupting active forms or payments. */
export function PwaStatus() {
  const online = useOnline();
  const update = usePwaUpdate();

  if (online && !update.available) return null;

  return (
    <div className="no-print pointer-events-none fixed inset-x-0 bottom-20 z-40 flex flex-col items-center gap-2 px-4 lg:bottom-6">
      {!online && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-auto flex max-w-md items-center gap-2.5 rounded-xl bg-wait-wash px-4 py-2.5 text-sm font-semibold text-wait shadow-md ring-1 ring-wait/20"
        >
          <WifiOff className="size-4 shrink-0" aria-hidden />
          <span>You are offline. Live updates and payments resume when you reconnect.</span>
        </div>
      )}
      {update.available && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-auto flex max-w-md items-center gap-3 rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white shadow-lg"
        >
          <span>A new version of MMRC Café is ready.</span>
          <button
            type="button"
            onClick={update.apply}
            className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg bg-teal-deep px-3 text-xs font-bold text-white hover:bg-teal-press"
          >
            <RefreshCw className="size-3.5" aria-hidden />
            Refresh
          </button>
        </div>
      )}
    </div>
  );
}
