import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, domainEmail, domainSignupBody, smtp, readConfigFor, origin, cookies } from './helpers.js';
import { createMailer, MailQuotaError, DAY_MS, MAIL_ACCOUNT_DAILY, MAIL_GLOBAL_DAILY, MAIL_RECIPIENT_DAILY } from '../../apps/auth/src/mail.js';
import { createIdentity } from '../../apps/auth/src/auth.js';
import { createService } from '../../apps/auth/src/service.js';
import { memoryAdapter } from 'better-auth/adapters/memory';

const link = `${origin}/api/auth/verify-email?token=synthetic`;
const factory = (sent: Record<string, unknown>[]) => () => ({ async sendMail(input: Record<string, unknown>) { sent.push(input); return { accepted: [String(input.to)], rejected: [] }; }, close() {} });

test('verification mail is bilingual, plain plus simple HTML, with the app-origin link only', async () => {
  const sent: Record<string, unknown>[] = [];
  const mail = createMailer(readConfigFor(smtp), factory(sent) as never);
  await mail.send({ to: domainEmail, url: link, kind: 'verification' });
  const { text, html, subject, from } = sent[0] as { text: string; html: string; subject: string; from: unknown };
  assert.deepEqual(from, { name: 'noti.school', address: 'sender@example.invalid' });
  assert.match(subject, /Confirm your email address \/ Xác nhận địa chỉ email của bạn/);
  assert.ok(text.indexOf('Confirm your email address') < text.indexOf('Xác nhận địa chỉ email'));
  assert.match(text, /30 minutes/); assert.match(text, /30 phút/);
  assert.equal(text.split(link).length - 1, 2);
  assert.match(html, /^<!doctype html>/); assert.doesNotMatch(html, /<img|<script|<link|<style/);
  assert.ok(html.includes(`<a href="${link}">`));
  await assert.rejects(mail.send({ to: domainEmail, url: 'https://evil.invalid/verify', kind: 'verification' }), /Unsafe mail URL/);
});

test('verification and invitation mail have per-recipient and global daily allowances that reset after a day', async () => {
  let now = 1_800_000_000_000; const sent: Record<string, unknown>[] = [];
  const mail = createMailer(readConfigFor(smtp), factory(sent) as never, () => now, { recipient: MAIL_RECIPIENT_DAILY, global: 7 });
  assert.equal(MAIL_RECIPIENT_DAILY, 5); assert.ok(MAIL_GLOBAL_DAILY >= 100);
  const verification = (to: string) => mail.send({ to, url: link, kind: 'verification' });
  for (let i = 0; i < 5; i++) await verification('a@example.invalid');
  await assert.rejects(verification('A@Example.invalid'), MailQuotaError);
  await assert.rejects(mail.send({ to: 'a@example.invalid', url: link, kind: 'invitation', invitation: { institutionName: 'X', role: 'student', expiresAt: '2026-12-01T00:00:00Z', language: 'en' } }), MailQuotaError);
  await verification('b@example.invalid'); await verification('c@example.invalid');
  await assert.rejects(verification('d@example.invalid'), MailQuotaError, 'Global allowance is spent');
  assert.equal(sent.length, 7); assert.equal(mail.failed, false, 'A spent allowance is not a transport failure');
  // Invitations have their own service bucket: spent verification mail does not block them.
  await mail.send({ to: 'e@example.invalid', url: link, kind: 'invitation', invitation: { institutionName: 'X', role: 'student', expiresAt: '2026-12-01T00:00:00Z', language: 'en' } });
  assert.equal(sent.length, 8);
  // Reset mail is not blocked by spent verification mail; it has its own ceilings (next test).
  await mail.send({ to: 'a@example.invalid', url: link, kind: 'reset' });
  now += DAY_MS + 1; await verification('a@example.invalid');
});

test('reset mail has its own per-recipient daily ceiling (code review 16 Dec 2026)', async () => {
  let now = 1_800_000_000_000; const sent: Record<string, unknown>[] = [];
  const mail = createMailer(readConfigFor(smtp), factory(sent) as never, () => now, { recipient: MAIL_RECIPIENT_DAILY, global: 100 });
  const reset = (to: string) => mail.send({ to, url: link, kind: 'reset' });
  for (let i = 0; i < MAIL_ACCOUNT_DAILY; i++) await reset('a@example.invalid');
  await assert.rejects(reset('A@example.invalid'), MailQuotaError, 'Reset mail to one address is capped per day');
  await reset('b@example.invalid');
  assert.equal(sent.length, MAIL_ACCOUNT_DAILY + 1); assert.equal(mail.failed, false);
  now += DAY_MS + 1; await reset('a@example.invalid');
});

test('a spent allowance is silent for sign-up: same response, no mail, no failure state', async () => {
  const sent: Record<string, unknown>[] = [];
  const cfg = readConfigFor({ ...smtp, REGISTRATION_MODE: 'institution_domains' });
  const f = await fixture({ registration: 'institution_domains' });
  const mail = createMailer(cfg, factory(sent) as never, Date.now, { recipient: 1, global: 100 });
  const db: Record<string, Record<string, unknown>[]> = { user: [], account: [], session: [], verification: [], passkey: [] };
  const auth = createIdentity(cfg, memoryAdapter(db), mail, f.invitations);
  const service = createService({ config: cfg, auth, mail, invitations: f.invitations, ready: async () => true, pause: async () => {} });
  const post = async (body: unknown) => {
    const cookie = cookies(await service(new Request(`${origin}/api/auth/get-session`, { headers: { origin } })));
    return service(new Request(`${origin}/api/auth/sign-up/email`, { method: 'POST', headers: { origin, 'content-type': 'application/json', cookie }, body: JSON.stringify(body) }));
  };
  const first = await post(domainSignupBody);
  assert.equal(first.status, 200); assert.equal(sent.length, 1);
  const other = await post({ ...domainSignupBody, email: 'second@school.example.invalid' });
  assert.equal(other.status, 200); assert.equal(sent.length, 2, 'Allowances are per recipient');
  // Re-requesting a verification email for the first address is over its allowance: identical answer, no mail.
  const resend = await service(new Request(`${origin}/api/auth/send-verification-email`, { method: 'POST',
    headers: { origin, 'content-type': 'application/json', cookie: cookies(await service(new Request(`${origin}/api/auth/get-session`, { headers: { origin } }))) }, body: JSON.stringify({ email: domainEmail }) }));
  assert.equal(resend.status, 200); assert.equal(sent.length, 2); assert.equal(mail.failed, false);
});
