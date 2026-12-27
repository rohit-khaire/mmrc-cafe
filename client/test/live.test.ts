import { expect, test, vi } from 'vitest';
import { useLive } from '../src/live.ts';

const client = { invalidateQueries: vi.fn(), refetchQueries: vi.fn() };
let cleanup: () => void;
vi.mock('react', () => ({ useEffect: (effect: () => () => void) => { cleanup = effect(); } }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => client }));

test('counter events refresh counter payments, a closed stream restarts, polling and focus stop on logout', () => {
  vi.useFakeTimers();
  const streams: Stream[] = [];
  class Stream {
    static CLOSED = 2;
    readyState = 2;
    constructor() { streams.push(this); }
    close = vi.fn();
    onmessage!: (event: {data:string}) => void;
    onerror!: () => void;
  }
  const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', Object.assign(new EventTarget(), {visibilityState:'visible'}));
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('EventSource', Stream);
  try {
    useLive();
    streams[0]!.onmessage({data:'["counter"]'});
    expect(client.invalidateQueries).toHaveBeenCalledWith({queryKey:['counter']});
    expect(client.invalidateQueries).not.toHaveBeenCalledWith({queryKey:['orders']});
    streams[0]!.onerror();
    vi.advanceTimersByTime(5000);
    expect(streams).toHaveLength(2);
    vi.advanceTimersByTime(5000);
    win.dispatchEvent(new Event('focus'));
    expect(client.refetchQueries).toHaveBeenCalledTimes(2);
    cleanup();
    vi.advanceTimersByTime(10000);
    win.dispatchEvent(new Event('focus'));
    expect(client.refetchQueries).toHaveBeenCalledTimes(2);
    expect(streams[1]!.close).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
