import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, domainEmail, domainInstitution, domainSignupBody, signup, cookies, apiUrl } from './helpers.js';
import { domainSignupMessage } from '../../apps/auth/src/service.js';

const joins = (f: Awaited<ReturnType<typeof fixture>>) => f.calls.filter(c => c.path === `${apiUrl}/internal/memberships/domain-join`);
const checks = (f: Awaited<ReturnType<typeof fixture>>) => f.calls.filter(c => c.path === `${apiUrl}/internal/domains/check`);

test('invite_only keeps refusing sign-up without an invitation and never asks the API about domains', async () => {
  const f = await fixture();
  const refused = await f.request('/sign-up/email', domainSignupBody);
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).code, 'INVITATION_INVALID');
  assert.equal(f.db.user!.length, 0); assert.equal(f.sent.length, 0); assert.equal(f.calls.length, 0);
  // A wrong address for a real invitation is refused with the same stable code and creates nothing.
  const mismatch = await f.request('/sign-up/email', { ...signup, email: 'other@example.invalid' }, { 'x-noti-invitation': 'invite-one' });
  assert.equal(mismatch.status, 403); assert.equal((await mismatch.json()).code, 'INVITATION_INVALID');
  assert.equal(f.db.user!.length, 0);
});

test('institution_domains: an eligible address signs up unverified, gets a bilingual link, no session, and joins only after verification', async () => {
  const f = await fixture({ registration: 'institution_domains' });
  const created = await f.request('/sign-up/email', domainSignupBody);
  assert.equal(created.status, 200, await created.clone().text());
  assert.deepEqual(await created.json(), domainSignupMessage);
  assert.doesNotMatch(cookies(created), /session_token/);
  assert.equal(f.db.user!.length, 1); assert.equal(f.db.user![0]!.emailVerified, false); assert.equal(f.db.session!.length, 0);
  assert.deepEqual(checks(f).map(c => c.body), [{ email: domainEmail }]);
  assert.equal(joins(f).length, 0, 'No membership before the address is proven');
  assert.equal(f.sent.length, 1); assert.equal(f.sent[0]!.kind, 'verification'); assert.equal(f.sent[0]!.to, domainEmail);
  assert.match(f.sent[0]!.url, /^http:\/\/localhost:3000\/api\/auth\/verify-email\?token=/);
  assert.equal((await f.request('/sign-in/email', { email: domainEmail, password: domainSignupBody.password })).status, 403, 'No session until verified');
  assert.equal((await f.service(new Request(f.sent[0]!.url))).status, 302);
  assert.deepEqual(joins(f).map(c => c.body), [{ user_id: f.db.user![0]!.id, email: domainEmail, email_verified: true }]);
  assert.equal(f.db.user![0]!.emailVerified, true);
  const login = await f.request('/sign-in/email', { email: domainEmail, password: domainSignupBody.password });
  assert.equal(login.status, 200, await login.clone().text());
  // The same link never joins twice.
  await f.service(new Request(f.sent[0]!.url)); assert.equal(joins(f).length, 1);
});

test('institution_domains: unknown domains, malformed input and existing accounts get the same answer or a uniform validation error', async () => {
  const f = await fixture({ registration: 'institution_domains' });
  // Each probe uses a fresh admitted client so the per-client sign-up quota never masks the behaviour under test.
  const post = async (body: unknown) => f.request('/sign-up/email', body, { cookie: cookies(await f.request('/get-session')) });
  const unknown = await post({ ...domainSignupBody, email: 'someone@unknown.example.invalid' });
  assert.equal(unknown.status, 200); assert.deepEqual(await unknown.json(), domainSignupMessage);
  assert.equal(f.db.user!.length, 0); assert.equal(f.sent.length, 0); assert.equal(joins(f).length, 0);
  // Validation failures do not depend on the domain, so they cannot reveal eligibility.
  for (const email of ['someone@unknown.example.invalid', domainEmail]) {
    for (const bad of [{ password: 'short' }, { name: '' }, { email: 'not-an-email' }]) {
      const response = await post({ ...domainSignupBody, email, ...bad });
      assert.equal(response.status, 400); assert.equal((await response.json()).error.code, 'invalid_request');
    }
  }
  for (const extra of [{ role: 'admin' }, { emailVerified: true }, { institution_id: domainInstitution.institution_id }]) {
    assert.equal((await post({ ...domainSignupBody, ...extra })).status, 403, 'Roles and verification are never accepted from the client');
  }
  assert.equal(f.db.user!.length, 0);
  // An existing account answers exactly like a new one and sends no second mail.
  const first = await post(domainSignupBody);
  const again = await post({ ...domainSignupBody, name: 'Another name' });
  assert.equal(first.status, 200); assert.equal(again.status, 200);
  assert.deepEqual(await first.json(), await again.json());
  assert.equal(f.db.user!.length, 1); assert.equal(f.sent.length, 1);
});

test('institution_domains: every answer is padded to the enumeration floor', async () => {
  const f = await fixture({ registration: 'institution_domains' }); const waits: number[] = [];
  const { createService } = await import('../../apps/auth/src/service.js');
  const service = createService({ config: f.cfg, auth: f.auth, mail: f.mail, invitations: f.invitations, ready: async () => true, pause: async ms => { waits.push(ms); } });
  const post = (email: string) => service(new Request('http://localhost:3000/api/auth/sign-up/email', { method: 'POST',
    headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', 'x-noti-peer-ip': f.peer }, body: JSON.stringify({ ...domainSignupBody, email }) }));
  await post(domainEmail); await post('someone@unknown.example.invalid');
  assert.equal(waits.length, 2); assert.ok(waits.every(ms => ms > 8000), String(waits));
});

test('institution_domains: refusals fail closed when mail or the API is unavailable and do not create accounts', async () => {
  const noMail = await fixture({ registration: 'institution_domains', mailEnabled: false, inviteVerifies: true });
  const unavailable = await noMail.request('/sign-up/email', domainSignupBody);
  assert.equal(unavailable.status, 503); assert.equal((await unavailable.json()).error.capability, 'email');
  assert.equal(noMail.db.user!.length, 0); assert.equal(noMail.calls.length, 0, 'Invite-verifies-email never substitutes for domain mail');
  const down = await fixture({ registration: 'institution_domains' });
  down.api.down = true;
  assert.equal((await down.request('/sign-up/email', domainSignupBody)).status, 503);
  assert.equal(down.db.user!.length, 0); assert.equal(down.sent.length, 0);
  const failing = await fixture({ registration: 'institution_domains', failMail: true });
  assert.equal((await failing.request('/sign-up/email', domainSignupBody)).status, 503);
});

test('institution_domains: a failed join un-verifies the address so a fresh link can be requested; a refused join keeps it', async () => {
  const f = await fixture({ registration: 'institution_domains' });
  await f.request('/sign-up/email', domainSignupBody);
  f.api.joinDown = true;
  assert.equal((await f.service(new Request(f.sent[0]!.url))).status, 503);
  assert.equal(f.db.user![0]!.emailVerified, false);
  f.api.joinDown = false;
  const retry = await f.request('/send-verification-email', { email: domainEmail });
  assert.equal(retry.status, 200); assert.equal(f.sent.length, 2);
  assert.equal((await f.service(new Request(f.sent[1]!.url))).status, 302);
  assert.equal(f.db.user![0]!.emailVerified, true); assert.equal(joins(f).at(-1)!.body.email, domainEmail);
  // The API may refuse (domain no longer verified, revoked identity): verification stands, no membership is invented.
  const g = await fixture({ registration: 'institution_domains' });
  await g.request('/sign-up/email', domainSignupBody);
  g.api.domains.clear();
  assert.equal((await g.service(new Request(g.sent[0]!.url))).status, 302);
  assert.equal(g.db.user![0]!.emailVerified, true);
});

test('institution_domains: invitations keep working, with no domain lookup, and a wrong address is refused', async () => {
  const f = await fixture({ registration: 'institution_domains' });
  const bad = await f.request('/sign-up/email', { ...signup, email: 'wrong@example.invalid' }, { 'x-noti-invitation': 'invite-one' });
  assert.equal(bad.status, 403); assert.equal((await bad.json()).code, 'INVITATION_INVALID');
  const created = await f.request('/sign-up/email', signup, { 'x-noti-invitation': 'invite-one' });
  assert.equal(created.status, 200, await created.clone().text());
  assert.equal(checks(f).length, 0); assert.equal(f.db.user!.length, 1); assert.equal(f.sent.length, 1);
  // A stale token is not rescued by the domain path even when the address would qualify.
  const stale = await f.request('/sign-up/email', { ...domainSignupBody }, { 'x-noti-invitation': 'invite-unknown' });
  assert.equal(stale.status, 403); assert.equal(f.db.user!.length, 1);
});
