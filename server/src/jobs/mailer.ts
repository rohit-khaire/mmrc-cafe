import { notify } from '../push.ts';
import { createTransport } from 'nodemailer';
import { formatINR, istDate } from '@mmrc/shared';
import type { Config } from '../config.ts';
import { withTx } from '../db.ts';
import type { Deps, Mailer } from '../deps.ts';

const MAX_ATTEMPTS = 8;
const FIRST_WAIT = 5 * 60_000;

const indiaDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' });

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

/** Queue one reminder for each unanswered request during the two hours before its 7 PM debit. */
export async function queuePendingRequestReminders(deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const { rows } = await deps.pool.query<{ id: number; employee_id: number }>(
    `SELECT id, employee_id FROM payment_requests
      WHERE status = 'pending' AND reminder_queued_at IS NULL
        AND due_at > $1 AND due_at <= $1 + interval '2 hours'
      ORDER BY due_at, id`, [now]);

  for (const { id, employee_id } of rows) {
    let queued = false;
    try {
      await withTx(deps.pool, async (tx) => {
        const { rows: requests } = await tx.query<{
          id: number; due_at: Date; created_at: Date; name: string; email: string; caterer: string; peon_name: string | null;
        }>(
          `SELECT r.id, r.due_at, r.created_at, r.peon_name, e.name, e.email, c.business_name AS caterer
             FROM payment_requests r
             JOIN employees e ON e.user_id = r.employee_id
             JOIN caterers c ON c.user_id = r.caterer_id
            WHERE r.id = $1 AND r.status = 'pending' AND r.reminder_queued_at IS NULL
              AND e.email IS NOT NULL AND r.due_at > $2 AND r.due_at <= $2 + interval '2 hours'
            FOR UPDATE OF r`, [id, now]);
        const request = requests[0];
        if (!request) return;
        queued = true;
        const { rows: items } = await tx.query<{ name: string; quantity: number; unit_price_paise: number }>(
          `SELECT name, quantity, unit_price_paise FROM payment_request_items WHERE request_id = $1 AND quantity > 0 ORDER BY id`, [id]);
        const total = items.reduce((sum, item) => sum + item.quantity * item.unit_price_paise, 0);
        const dueDate = indiaDate.format(request.due_at);
        const body = [
          `Dear ${request.name},`,
          '',
          `${request.caterer} sent you a food request on ${indiaDate.format(request.created_at)}.`,
          `Peon name: ${request.peon_name ?? 'Not recorded'}`,
          'It is still pending. Please accept, decline, or modify it before 7:00 PM.',
          `If you take no action, ${formatINR(total)} will be debited automatically at 7:00 PM on ${dueDate}.`,
          '',
          ...items.map((item) => `  ${item.name} × ${item.quantity}: ${formatINR(item.quantity * item.unit_price_paise)}`),
          `  Total: ${formatINR(total)}`,
          '',
          'MMRC Café',
        ].join('\n');
        await tx.query(
          `INSERT INTO email_outbox (to_email, subject, body, next_attempt_at, created_at) VALUES ($1, $2, $3, $4, $4)`,
          [request.email, 'MMRC Café: your food request is still pending', body, now],
        );
        await tx.query(`UPDATE payment_requests SET reminder_queued_at = $2 WHERE id = $1`, [id, now]);
      });
      if (queued) notify(deps, employee_id, 'Request still pending', 'It will be debited at 7:00 PM if you take no action.', '/notifications');
    } catch (error) {
      console.error(`Queueing reminder for request ${id} failed:`, error);
    }
  }
}
