import { createTransport } from 'nodemailer';
import type { Config } from '../config.ts';
import { withTx } from '../db.ts';
import type { Deps, Mailer } from '../deps.ts';

const MAX_ATTEMPTS = 8;
const FIRST_WAIT = 5 * 60_000;

/** Returns null when no mail server is set up. Emails are then recorded but not sent. */
export function createMailer(config: Config): Mailer | null {
  if (!config.smtpUrl) return null;
  const transport = createTransport(config.smtpUrl, { from: config.mailFrom });
  return { send: async (message) => void (await transport.sendMail(message)) };
}

/** Gives up on a silent mail server before the database connection times out. */
const within = <T>(ms: number, work: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The mail server did not answer in time')), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
};

export async function sendDueEmails(deps: Deps): Promise<void> {
  const { pool, mailer, clock } = deps;
  if (!mailer) {
    // Marked now, so that setting up a mail server later doesn't send months of old notices.
    await pool.query(`UPDATE email_outbox SET status = 'failed', last_error = 'No mail server is set up' WHERE status = 'pending'`);
    return;
  }
  for (let more = true; more; ) {
    more = await withTx(pool, async (tx) => {
      const now = clock.now();
      // Skipping locked rows stops two runs from sending the same email.
      const { rows } = await tx.query<{ id: number; to_email: string; subject: string; body: string; attempts: number }>(
        `SELECT id, to_email, subject, body, attempts FROM email_outbox
          WHERE status = 'pending' AND next_attempt_at <= $1 ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`, [now]);
      const email = rows[0];
      if (!email) return false;
      try {
        await within(20_000, mailer.send({ to: email.to_email, subject: email.subject, text: email.body }));
        await tx.query(`UPDATE email_outbox SET status = 'sent', attempts = attempts + 1, sent_at = $2, last_error = NULL WHERE id = $1`, [email.id, now]);
        return true;
      } catch (error) {
        const attempts = email.attempts + 1;
        const retryAt = new Date(now.getTime() + FIRST_WAIT * 2 ** (attempts - 1));
        await tx.query(`UPDATE email_outbox SET status = $2, attempts = $3, next_attempt_at = $4, last_error = $5 WHERE id = $1`, [
          email.id, attempts >= MAX_ATTEMPTS ? 'failed' : 'pending', attempts, retryAt, (error as Error).message.slice(0, 500),
        ]);
        return false; // the mail server may be down, so leave the rest for the next run
      }
    });
  }
}
