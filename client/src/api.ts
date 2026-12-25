import type { ApiError } from '@mmrc/shared';
import { GIVE_UP_MS } from './limits.ts';

export class ApiFailure extends Error {
  readonly code: string;
  readonly fields: Record<string, string>;
  readonly details: unknown;

  constructor(readonly status: number, error: ApiError) {
    super(error.message);
    this.code = error.code;
    this.fields = error.fields ?? {};
    this.details = error.details;
  }
}

// Background refreshes must not keep an unattended HR login alive, so the server is told when nobody is active.
let lastActive = Date.now();
for (const event of ['pointerdown', 'keydown', 'scroll'] as const) {
  addEventListener(event, () => (lastActive = Date.now()), { passive: true, capture: true });
}

let onSignedOut = () => {};
export const whenSignedOut = (run: () => void) => (onSignedOut = run);

export async function api<T = void>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'mmrc-cafe' };
  if (Date.now() - lastActive > 60_000) headers['X-Idle'] = '1';
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  let reply: unknown;
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), GIVE_UP_MS);
  try {
    res = await fetch(`/api${path}`, {
      method: options.method ?? 'GET', headers, body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: giveUp.signal,
    });
    if (res.status === 204) return undefined as T;
    // A reply that was cut short is no reply. Taking it as a success would hide what happened to a payment.
    reply = await res.json().catch((failure: unknown) => { if (res.ok) throw failure; });
  } catch {
    throw new ApiFailure(0, { code: 'OFFLINE', message: 'No connection. Check your network and try again.' });
  } finally {
    clearTimeout(timer);
  }
  if (res.ok) return reply as T;
  const error = (reply as ApiError | null | undefined)?.message
    ? (reply as ApiError)
    : { code: 'SERVER_ERROR', message: 'The server did not respond properly. Please try again.' };
  if (res.status === 401 && error.code === 'SIGNED_OUT') onSignedOut();
  throw new ApiFailure(res.status, error);
}

export const post = <T = void>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });
