import type { MicrosoftSignIn } from './auth/microsoft.ts';
import type { Config } from './config.ts';
import type { Pool } from './db.ts';
import type { EventHub } from './events.ts';

export interface Mailer {
  send(message: { to: string; subject: string; text: string }): Promise<void>;
}

/** Everything the app needs from outside. Tests replace the clock and the mailer. */
export interface Deps {
  pool: Pool;
  clock: { now(): Date };
  events: EventHub;
  /** Null when no mail server is set up. */
  mailer: Mailer | null;
  /** Null when sign-in with Microsoft is switched off. */
  microsoft: MicrosoftSignIn | null;
  config: Config;
}
