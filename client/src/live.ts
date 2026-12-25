import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { Topic } from '@mmrc/shared';

/** The first part of each query key that a change affects. History shows money, so it follows every payment. */
const AFFECTS: Record<Topic, string[]> = {
  wallet: ['wallet', 'history'],
  menu: ['menu', 'today'],
  orders: ['orders', 'history'],
  requests: ['requests', 'history'],
  counter: ['counter', 'history'],
  outstanding: ['outstanding', 'history'],
  menuRequests: ['menuRequests', 'masterMenu'],
};

/** Keeps the screen up to date while someone is logged in. */
export function useLive(): void {
  const client = useQueryClient();
  useEffect(() => {
    const source = new EventSource('/api/events');
    let opened = false;
    source.onopen = () => {
      // After a break in the connection, anything may have been missed.
      if (opened) void client.invalidateQueries();
      opened = true;
    };
    source.onmessage = (event) => {
      const keys = new Set((JSON.parse(event.data) as Topic[]).flatMap((topic) => AFFECTS[topic]));
      for (const key of keys) void client.invalidateQueries({ queryKey: [key] });
    };
    source.onerror = () => {
      // The browser reconnects by itself unless the server refused, which means the login has ended.
      if (source.readyState === EventSource.CLOSED) void client.invalidateQueries({ queryKey: ['me'] });
    };
    return () => source.close();
  }, [client]);
}
