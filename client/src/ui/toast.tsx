import { CircleCheck, CircleX } from 'lucide-react';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';

type Toast = { id: number; text: string; bad: boolean };
const ToastContext = createContext<(text: string, kind?: 'bad') => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const show = useCallback((text: string, kind?: 'bad') => {
    const id = (nextId.current += 1);
    setToasts((list) => [...list.slice(-2), { id, text, bad: kind === 'bad' }]);
    setTimeout(() => setToasts((list) => list.filter((toast) => toast.id !== id)), kind === 'bad' ? 7000 : 4000);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div role="status" aria-live="polite" className="no-print pointer-events-none fixed inset-x-0 top-20 z-50 lg:top-auto lg:bottom-8 flex flex-col items-center gap-2 px-4">
        {toasts.map((toast) => (
          <div key={toast.id} className="animate-rise flex max-w-md items-center gap-2.5 rounded-xl bg-ink px-4 py-3 font-medium text-white shadow-lg">
            {toast.bad ? <CircleX className="size-5 shrink-0 text-[#ff9a94]" aria-hidden /> : <CircleCheck className="size-5 shrink-0 text-[#6fe0a0]" aria-hidden />}
            {toast.text}
          </div>
        ))}
      </div>
    </ToastContext>
  );
}
