import assert from 'node:assert/strict';
import test from 'node:test';
import { UserLookupResult } from '../../packages/contracts/src/index.js';
import { fixture, secret, authUrl, authHost, origin, signup, smtp, readConfigFor } from './helpers.js';
import { createService } from '../../apps/auth/src/service.js';
import { createMailer, type IdentityMail } from '../../apps/auth/src/mail.js';
import type { Config } from '../../apps/auth/src/config.js';

const invitation = { email: 'invitee@example.invalid', link: `${origin}/#/auth?invitation=synthetic-token`, institution_name: 'Synthetic <University> & "Co"',
  role: 'student', expires_at: '2026-12-01T10:30:00.000Z', language: 'vi' };
function post(service: (request: Request) => Promise<Response>, path: string, body: unknown, headers: Record<string, string> = {}) {
  return service(new Request(`${authUrl}${path}`, { method: 'POST', headers: { host: authHost, authorization: `Bearer ${secret}`, 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body) }));
}
function smtpFixture(cfg: Config, sent: Record<string, unknown>[]) {
  return createMailer(cfg, () => ({ async sendMail(input) { sent.push(input as Record<string, unknown>); return { accepted: [String(input.to)], rejected: [] }; }, close() {} }));
}

test('POST /internal/mail/invitation sends one bilingual message and answers 202', async () => {
  const f = await fixture(); const sent: Record<string, unknown>[] = [];
  const cfg = readConfigFor(smtp), mail = smtpFixture(cfg, sent);
  const service = createService({ config: cfg, auth: f.auth, mail, invitations: f.invitations, ready: async () => true });
  const response = await post(service, '/internal/mail/invitation', invitation);
  assert.equal(response.status, 202); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(sent.length, 1);
  const message = sent[0]!;
  assert.deepEqual(message.from, { name: 'noti.school', address: 'sender@example.invalid' });
  assert.equal(message.to, invitation.email);
  const text = String(message.text), html = String(message.html);
  // Vietnamese was requested, so it leads; English follows. Both carry institution, role, expiry and the one link.
  assert.ok(text.indexOf('mời bạn tham gia') < text.indexOf('has invited you'));
  for (const part of ['Synthetic <University> & "Co"', 'sinh viên', 'a student', '2026-12-01 10:30 UTC', invitation.link]) assert.ok(text.includes(part), part);
  assert.equal(text.split(invitation.link).length - 1, 2, 'One link per language, nothing else');
  assert.doesNotMatch(html, /<script|<img|<iframe|<style|https?:\/\/(?!localhost:3000)/);
  assert.ok(html.includes('Synthetic &lt;University&gt; &amp; &quot;Co&quot;')); assert.ok(!html.includes('Synthetic <University>'));
  assert.match(String(message.subject), /noti\.school/);
});

test('POST /internal/mail/invitation refuses missing mail, bad bearer, foreign links, bad bodies and over-quota recipients', async () => {
  const f = await fixture({ mailEnabled: false });
  const off = createService({ config: f.cfg, auth: f.auth, mail: f.mail, invitations: f.invitations, ready: async () => true });
  const unavailable = await post(off, '/internal/mail/invitation', invitation);
  assert.equal(unavailable.status, 503); assert.equal((await unavailable.json()).error.capability, 'email');
  const g = await fixture(); const sent: IdentityMail[] = [];
  const service = createService({ config: g.cfg, auth: g.auth, mail: { ...g.mail, enabled: true, failed: false, async send(m) { sent.push(m); }, close() {} }, invitations: g.invitations, ready: async () => true });
  assert.equal((await post(service, '/internal/mail/invitation', invitation, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await post(service, '/internal/mail/invitation', invitation, { host: 'noti.school' })).status, 404);
  assert.equal((await post(service, '/internal/mail/invitation', { ...invitation, link: 'https://evil.invalid/#/auth?invitation=x' })).status, 400);
  assert.equal((await post(service, '/internal/mail/invitation', { ...invitation, role: 'owner' })).status, 400);
  assert.equal((await post(service, '/internal/mail/invitation', { ...invitation, extra: true })).status, 400);
  assert.equal((await post(service, '/internal/mail/invitation', '{not json')).status, 400);
  assert.equal((await post(service, '/internal/mail/invitation', invitation, { 'content-type': 'text/plain' })).status, 415);
  assert.equal(sent.length, 0);
  assert.equal((await service(new Request(`${authUrl}/internal/mail/invitation`, { method: 'GET', headers: { host: authHost, authorization: `Bearer ${secret}` } }))).status, 400);
  // The allowance is per recipient per day on the real mailer.
  const cfg = readConfigFor(smtp), real: Record<string, unknown>[] = [];
  const limited = createService({ config: cfg, auth: g.auth, mail: smtpFixture(cfg, real), invitations: g.invitations, ready: async () => true });
  for (let i = 0; i < 5; i++) assert.equal((await post(limited, '/internal/mail/invitation', invitation)).status, 202);
  assert.equal((await post(limited, '/internal/mail/invitation', invitation)).status, 429);
  assert.equal((await post(limited, '/internal/mail/invitation', { ...invitation, email: 'other@example.invalid' })).status, 202);
  assert.equal(real.length, 6);
});

test('POST /internal/users/lookup returns only existing users by id and/or email, without secrets', async () => {
  const f = await fixture({ inviteVerifies: true, mailEnabled: false });
  await f.request('/sign-up/email', signup, { 'x-noti-invitation': 'invite-one' });
  const stored = f.db.user![0]!;
  const lookup = async (body: unknown) => post(f.service, '/internal/users/lookup', body);
  const byId = await lookup({ user_ids: [stored.id, 'missing-id'] });
  assert.equal(byId.status, 200);
  const parsed = UserLookupResult.parse(await byId.json());
  assert.deepEqual(parsed.users, [{ user_id: stored.id, email: signup.email, name: signup.name }]);
  const byEmail = UserLookupResult.parse(await (await lookup({ emails: [signup.email.toUpperCase(), 'nobody@example.invalid'] })).json());
  assert.deepEqual(byEmail.users.map(u => u.user_id), [stored.id]);
  const both = UserLookupResult.parse(await (await lookup({ user_ids: [stored.id], emails: [signup.email] })).json());
  assert.equal(both.users.length, 1, 'The same user is returned once');
  const raw = JSON.stringify(await (await lookup({ user_ids: [stored.id] })).json());
  assert.doesNotMatch(raw, /password|token|session|secret|emailVerified|image/i);
  assert.deepEqual(UserLookupResult.parse(await (await lookup({ emails: ['nobody@example.invalid'] })).json()).users, []);
  for (const bad of [{}, { user_ids: [], emails: [] }, { user_ids: ['x'], extra: 1 }, { emails: ['not-an-email'] }, { user_ids: Array.from({ length: 101 }, (_, i) => `u${i}`) },
    { user_ids: Array.from({ length: 60 }, (_, i) => `u${i}`), emails: Array.from({ length: 60 }, (_, i) => `a${i}@example.invalid`) }]) {
    assert.equal((await lookup(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal((await post(f.service, '/internal/users/lookup', { user_ids: [stored.id] }, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await post(f.service, '/internal/users/lookup', { user_ids: [stored.id] }, { host: '127.0.0.1:3811' })).status, 404);
  const noAuth = createService({ config: f.cfg, auth: null, mail: f.mail, invitations: f.invitations, ready: async () => false });
  assert.equal((await post(noAuth, '/internal/users/lookup', { user_ids: [stored.id] })).status, 503);
});

test('the public auth surface never exposes /internal/*', async () => {
  const f = await fixture();
  for (const path of ['/api/auth/internal/users/lookup', '/api/auth/internal/mail/invitation', '/api/auth/internal/session', '/api/auth/internal/capabilities']) {
    for (const method of ['GET', 'POST']) {
      const response = await f.service(new Request(`${origin}${path}`, { method, headers: { origin, 'content-type': 'application/json', authorization: `Bearer ${secret}`,
        ...(method === 'POST' ? {} : {}) }, ...(method === 'POST' ? { body: '{}' } : {}) }));
      assert.equal(response.status, 404, `${method} ${path}`);
    }
  }
  // Even the real paths refuse a public host and a browser origin.
  for (const path of ['/internal/users/lookup', '/internal/mail/invitation']) {
    assert.equal((await post(f.service, path, {}, { host: 'noti.school' })).status, 404);
    assert.equal((await f.service(new Request(`${origin}${path}`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' }))).status, 404);
  }
});

test('identity capabilities report the registration mode', async () => {
  for (const registration of ['invite_only', 'institution_domains'] as const) {
    const f = await fixture({ registration });
    const response = await post(f.service, '/internal/capabilities', '');
    assert.equal(response.status, 200); assert.equal((await response.json()).registration, registration);
  }
  const f = await fixture(); assert.equal((await (await post(f.service, '/internal/capabilities', '')).json()).registration, 'invite_only');
});
