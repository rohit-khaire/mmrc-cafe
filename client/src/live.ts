import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { Topic } from '@mmrc/shared';

/** The first part of each query key that a change affects. History shows money, so it follows every payment. */
const AFFECTS: Record<Topic, string[]> = {
  wallet: ['wallet', 'history'],
  menu: ['menu', 'today'],
  orders: ['orders', 'history'],
  requests: ['requests', 'history'],
  counter: ['counter', 'history', 'orders'],
  outstanding: ['outstanding', 'history'],
  menuRequests: ['menuRequests', 'masterMenu'],
};

/** Keeps the screen up to date while someone is logged in. */
export function useLive(): void {
  const client = useQueryClient();
  useEffect(() => {
    let source: EventSource | undefined;
    let retry: number | undefined;
    const topics = new Set(Object.values(AFFECTS).flat());
    const refresh = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      void client.refetchQueries({
        type: 'active',
        predicate: q => topics.has(String(q.queryKey[0])),
      }, { cancelRefetch: false });
    };
    const connect = () => {
      if (typeof EventSource === 'undefined') return;
      const stream = new EventSource('/api/events');
      source = stream;
      stream.onopen = refresh;
      stream.onmessage = (event) => {
        const keys = new Set((JSON.parse(event.data) as Topic[]).flatMap(topic => AFFECTS[topic]));
        for (const key of keys) void client.invalidateQueries({ queryKey: [key] });
      };
      stream.onerror = () => {
        if (stream.readyState !== EventSource.CLOSED) return; // native retry in progress
        stream.close();
        void client.invalidateQueries({ queryKey: ['me'] });
        window.clearTimeout(retry);
        retry = window.setTimeout(connect, 5000);
      };
    };
    connect();
    // Also cover silent proxy buffering and events missed during a network change.
    const timer = window.setInterval(refresh, 10000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(retry);
      source?.close();
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [client]);
}
