import nodemailer from 'nodemailer';
import type { SendMailOptions } from 'nodemailer';
import { connect, type Socket } from 'node:net';
import type { Config } from './config.js';
import { composeMail } from './messages.js';
import { digest, RateLimit } from './security.js';

export type InvitationDetails = { institutionName: string; role: 'student' | 'admin'; expiresAt: string; language: 'en' | 'vi' };
export type IdentityMail = { to: string; url: string; kind: 'verification' | 'reset' | 'invitation' | 'deletion'; invitation?: InvitationDetails };
// Raised before any transport use when a recipient or the whole service has spent its daily mail allowance.
export class MailQuotaError extends Error { constructor() { super('Mail allowance spent'); } }
export interface Mailer {
  readonly enabled: boolean;
  readonly failed: boolean;
  /** Sends and reports the outcome to the caller. `deadlineMs` bounds the whole attempt for callers that wait. */
  send(mail: IdentityMail, deadlineMs?: number): Promise<void>;
  /** Starts a send the response does not wait for; a failure is logged (no address) and counts for the breaker. */
  sendLater(mail: IdentityMail): void;
  /** Waits up to `ms` for sends still in flight (shutdown). */
  drain(ms: number): Promise<void>;
  close(): void;
}
/** Synchronous sends (invitations, deletion) stay under the Rust API's 25 s mail timeout and 30 s request limit. */
export const MAIL_WAIT_MS = 20_000;
export function safeMailURL(raw: string, origin: string) {
  const url = new URL(raw);
  if (url.origin !== origin || url.username || url.password || /[\r\n]/.test(raw)) throw new Error('Unsafe mail URL');
  for (const key of ['callbackURL', 'redirectTo']) {
    const target = url.searchParams.get(key);
    if (target && new URL(target, origin).origin !== origin) throw new Error('Unsafe mail callback');
  }
  return url.href;
}
export function smtpOptions(config: Config) {
  const e = config.env;
  return {
    host: e.SMTP_HOST, port: e.SMTP_PORT, secure: e.SMTP_TLS_MODE === 'implicit',
    requireTLS: e.SMTP_TLS_MODE === 'starttls', ignoreTLS: false,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' as const },
    auth: { user: e.SMTP_USER, pass: e.SMTP_PASSWORD },
    // Per-phase limits from env. VinaHost needs ~4.3 s for TLS and ~4.5 s for the DATA reply (16 Dec 2026),
    // so the earlier 3 s connection timeout failed every send.
    connectionTimeout: e.SMTP_CONNECTION_TIMEOUT_MS, greetingTimeout: e.SMTP_GREETING_TIMEOUT_MS, socketTimeout: e.SMTP_SOCKET_TIMEOUT_MS,
    pool: false, logger: false, debug: false,
    disableFileAccess: true, disableUrlAccess: true,
  };
}
type TransportFactory = (options: ReturnType<typeof smtpOptions>) => {
  sendMail(options: SendMailOptions): Promise<{ accepted?: unknown[]; rejected?: unknown[] }>;
  close(): void;
};
const boundedTransport: TransportFactory = options => {
  let socket: Socket | undefined;
  let closed = false;
  const transport = nodemailer.createTransport({ ...options,
    getSocket(_options: unknown, callback: (error: Error | null, result: { connection: Socket } | false) => void) {
      if (closed) { callback(new Error('Transport closed'), false); return; }
      socket = connect({ host: options.host!, port: options.port });
      const connection = socket;
      const onError = (error: Error) => { connection.destroy(); callback(error, false); };
      connection.once('error', onError);
      connection.setTimeout(3000, () => connection.destroy(new Error('SMTP connection timeout')));
      connection.once('connect', () => {
        connection.removeListener('error', onError);
        connection.setTimeout(0);
        // Nodemailer performs implicit TLS or STARTTLS on this owned TCP socket.
        callback(null, { connection });
      });
    },
  });
  return {
    sendMail: input => transport.sendMail(input),
    // SMTPTransport.close alone only frees auth resources; destroy the owned socket as well.
    close() { closed = true; socket?.destroy(); transport.close(); },
  };
};
// A permanent RCPT rejection is about one recipient, not the transport.
function recipientRejected(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const { code, command, responseCode } = error as { code?: unknown; command?: unknown; responseCode?: unknown };
  return code === 'EENVELOPE' && command === 'RCPT TO' && typeof responseCode === 'number' && responseCode >= 500 && responseCode < 600;
}
export const MAIL_FAILURE_THRESHOLD = 3, MAIL_COOLDOWN_MS = 60_000;
// Verification and invitation mail go to addresses a stranger chose, so each recipient and the service as a
// whole have a daily ceiling. The service ceiling is one bucket per kind, so a sign-up flood that spends the
// verification allowance cannot stop admins' invitations (council, 15 Dec 2026). Reset and deletion mail keep their own per-account request limits.
// Reset and deletion mail go only to existing accounts, but a stranger can still request them for any address:
// each recipient gets its own daily ceiling for them, apart from verification and invitation mail, and each kind
// has a service bucket (code review 16 Dec 2026: the per-minute limit alone allowed ~14,400 resets a day).
export const MAIL_RECIPIENT_DAILY = 5, MAIL_ACCOUNT_DAILY = 10, MAIL_GLOBAL_DAILY = 500, DAY_MS = 86_400_000;
export function createMailer(config: Config, factory: TransportFactory = boundedTransport, clock: () => number = Date.now,
  allowance = { recipient: MAIL_RECIPIENT_DAILY, global: MAIL_GLOBAL_DAILY }): Mailer {
  const perRecipient = new RateLimit(allowance.recipient, DAY_MS, 8192), overall = new RateLimit(allowance.global, DAY_MS, 4);
  const perAccount = new RateLimit(MAIL_ACCOUNT_DAILY, DAY_MS, 8192);
  // Circuit opens for a bounded cooldown after consecutive transport failures; any success closes it.
  let failures = 0, openUntil = 0;
  const open = () => clock() < openUntil;
  const enabled = config.configured.email;
  const inflight = new Set<Promise<void>>();
  // intent: one mail attempt with RFC 5321 per-phase timeouts (from env) and, only for a caller that waits,
  // one outer deadline. There is no fixed 8 s race any more: VinaHost needs ~9 s for TLS plus the DATA reply,
  // and cutting a DATA reply short can deliver duplicates (council, 16 Dec 2026).
  // status: done | next: tune timeouts from 465/587 measurements; optional mail_log table | confidence: medium
  async function send(mail: IdentityMail, deadlineMs?: number) {
    if (!enabled || open()) throw new Error('Email unavailable');
    const url = safeMailURL(mail.url, config.env.APP_ORIGIN);
    const now = clock(), recipient = digest(mail.to.trim().toLowerCase());
    const allowed = mail.kind === 'verification' || mail.kind === 'invitation'
      ? perRecipient.allow(recipient, now)
      : perAccount.allow(recipient, now);
    if (!allowed || !overall.allow(mail.kind, now)) throw new MailQuotaError();
    const content = composeMail(mail, url);
    const transport = factory(smtpOptions(config));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const sending = transport.sendMail({
        from: { name: 'noti.school', address: config.env.SMTP_FROM! }, to: mail.to,
        subject: content.subject, text: content.text, html: content.html,
      });
      const result = deadlineMs === undefined ? await sending : await Promise.race([
        sending,
        new Promise<never>((_, reject) => { timer = setTimeout(() => { transport.close(); reject(Object.assign(new Error('Mail timeout'), { timeoutType: 'DEADLINE' })); }, deadlineMs); }),
      ]);
      if (result.rejected?.length) throw Object.assign(new Error('Mail rejected'), { recipient: true });
      if (!result.accepted?.length) throw new Error('Mail not accepted');
      failures = 0;
    } catch (error) {
      const recipient = recipientRejected(error) || (error instanceof Error && 'recipient' in error);
      if (!recipient && ++failures >= MAIL_FAILURE_THRESHOLD) openUntil = clock() + MAIL_COOLDOWN_MS;
      // One line for the operator: kind and outcome, never the address, link or token.
      console.error(`Identity mail ${mail.kind} ${mailOutcome(error, recipient)}${errorCode(error)}`);
      throw new Error('Email unavailable');
    }
    finally { clearTimeout(timer); transport.close(); }
  }
  return {
    enabled, get failed() { return open(); },
    send,
    sendLater(mail) {
      const job: Promise<void> = send(mail).catch(() => { /* logged in send; a spent allowance stays silent */ })
        .finally(() => { inflight.delete(job); });
      inflight.add(job);
    },
    async drain(ms) {
      if (!inflight.size) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.allSettled([...inflight]), new Promise<void>(resolve => { timer = setTimeout(resolve, ms); })]);
      clearTimeout(timer);
    },
    close() {},
  };
}
// A socket timeout after the connection opened may come after the server accepted the message: "unknown".
function mailOutcome(error: unknown, recipient: boolean) {
  if (recipient) return 'rejected-recipient';
  const type = (error as { timeoutType?: unknown } | undefined)?.timeoutType;
  if (type === 'SOCKET_TIMEOUT' || type === 'DEADLINE') return 'unknown';
  return 'failed';
}
function errorCode(error: unknown) {
  const { code, timeoutType } = (error ?? {}) as { code?: unknown; timeoutType?: unknown };
  return `${typeof code === 'string' ? ` code=${code}` : ''}${typeof timeoutType === 'string' ? ` timeout=${timeoutType}` : ''}`;
}
