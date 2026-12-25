import type { Response } from 'express';
import type { Role, Topic } from '@mmrc/shared';
import type { Route } from './http.ts';

interface Listener {
  userId: number;
  role: Role;
  res: Response;
}

/** Tells open screens what to fetch again. Publish only after the database has committed. */
export class EventHub {
  #listeners = new Set<Listener>();

  add(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  publish(to: { userIds?: number[]; role?: Role }, topics: Topic[]): void {
    for (const { userId, role, res } of this.#listeners) {
      if (role === to.role || to.userIds?.includes(userId)) res.write(`data: ${JSON.stringify(topics)}\n\n`);
    }
  }

  /** Closes a user's open screens when their sessions end. */
  disconnect(userId: number): void {
    for (const listener of this.#listeners) if (listener.userId === userId) listener.res.end();
  }

  /** Ends every live connection, so the server can shut down. */
  closeAll(): void {
    for (const listener of this.#listeners) listener.res.end();
  }
}

export const eventRoutes: Route[] = [
  {
    method: 'get', path: '/events', access: 'signed_in',
    run({ deps, res, user }) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
      res.write('retry: 3000\n\n');
      const remove = deps.events.add({ userId: user.id, role: user.role, res });
      // A small message now and then stops proxies from closing a quiet connection.
      const heartbeat = setInterval(() => res.write(':\n\n'), 25_000);
      res.on('close', () => {
        clearInterval(heartbeat);
        remove();
      });
    },
  },
];
