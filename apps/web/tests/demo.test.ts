import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { ApiError, Schemas, validateAnswer } from '@noti/contracts';
import { OperatorEmailDomain, OperatorEmailDomainPage } from '../src/saas.ts';

// intent: the local demo must speak the frozen contract, label its web evidence as web, and keep
// every synthetic page marked synthetic. Loopback only: the demo server makes no outbound calls.
// status: done | next: none | confidence: high
let server: ChildProcess;
let base = '';
const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const address = probe.address();
    probe.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error('No port'))));
  });
});
/** Starts a demo server as it ships (password-only); `passkeys` is its DEMO_PASSKEYS opt-in. */
async function startDemo(options: { passkeys?: boolean; registration?: 'institution_domains' } = {}) {
  const port = await freePort();
  const { DEMO_PASSKEYS: _inherited, DEMO_REGISTRATION: _mode, ...env } = process.env;
  const child = spawn(process.execPath, [fileURLToPath(new URL('../scripts/demo-server.mjs', import.meta.url)), String(port)], {
    env: { ...env, DEMO_ANSWER_DELAY_MS: '0', ...(options.passkeys ? { DEMO_PASSKEYS: 'true' } : {}), ...(options.registration ? { DEMO_REGISTRATION: options.registration } : {}) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`Demo server exited early with ${code}`)));
    child.stdout!.once('data', () => resolve());
  });
  return { origin: `http://127.0.0.1:${port}`, child };
}
before(async () => {
  const demo = await startDemo();
  base = demo.origin;
  server = demo.child;
});
after(() => { server?.kill(); });

const callAt = (origin: string) => async (method: string, path: string, body?: unknown) => {
  const response = await fetch(origin + path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });
  return { status: response.status, json: response.status === 204 ? null : await response.json() };
};
const call = (method: string, path: string, body?: unknown) => callAt(base)(method, path, body);
const signUpAt = (origin: string) => (invitation: string | undefined, email: string, password: string) => fetch(`${origin}/api/auth/sign-up/email`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(invitation ? { 'x-noti-invitation': invitation } : {}) },
  body: JSON.stringify({ email, password, name: 'Synthetic' }),
});
// Every route of the passkey plugin the web app or a visitor could call.
const passkeyRoutes = [
  ['GET', 'generate-authenticate-options'], ['POST', 'verify-authentication'], ['GET', 'generate-register-options'],
  ['POST', 'verify-registration'], ['GET', 'list-user-passkeys'], ['POST', 'delete-passkey'],
] as const;
const school = async () => Schemas.InstitutionPage.parse((await call('GET', '/api/v1/institutions')).json).items[0]!;
const ask = async (institution_id: string, question: string, discover: boolean, language: 'en' | 'vi' = 'en') =>
  validateAnswer((await call('POST', '/api/v1/answers', { institution_id, question, language, discover })).json);

test('demo institutions and seeded history follow the frozen shapes', async () => {
  const page = Schemas.InstitutionPage.parse((await call('GET', '/api/v1/institutions')).json);
  assert.deepEqual(page.items.map((i) => i.kind), ['school', 'school']);
  assert.deepEqual(page.items[0]!.domains, ['example.edu']);
  const first = page.items[0]!.id;
  const conversations = Schemas.ConversationPage.parse((await call('GET', `/api/v1/institutions/${first}/conversations`)).json);
  assert.equal(conversations.items.length, 1);
  const answers = Schemas.AnswerPage.parse((await call('GET', `/api/v1/institutions/${first}/conversations/${conversations.items[0]!.id}/answers`)).json);
  for (const answer of answers.items) {
    validateAnswer(answer);
    assert.ok(answer.evidence.every((e) => e.origin === 'approved' && e.domain === null && e.retrieved_at === null));
  }
  Schemas.GraphEdgePage.parse((await call('GET', `/api/v1/institutions/${first}/graph`)).json);
});

test('discovery adds labelled web evidence with confidence; without it the web is not searched', async () => {
  const { id } = await school();
  const medium = await ask(id, 'What are the library opening hours during exams?', true);
  const web = medium.evidence.filter((e) => e.origin === 'web');
  assert.ok(web.length > 0);
  for (const e of web) {
    assert.ok(['example.edu', 'news.example.org'].includes(e.domain ?? ''));
    assert.ok(e.retrieved_at && e.confidence);
    assert.match(e.title, /synthetic demo page/);
    assert.match(e.quote, /^Synthetic demo text/);
    assert.match(e.confidence!.model, /synthetic-demo/);
  }
  const low = await ask(id, 'Is motorbike parking free?', true);
  assert.equal(low.status, 'qualified');
  assert.ok(low.confidence !== null && low.confidence < 0.6);
  assert.equal(low.evidence[0]!.domain, 'news.example.org');
  assert.ok(low.claims.every((c) => c.confidence !== null && c.confidence < 0.6));
  const withoutWeb = await ask(id, 'Is motorbike parking free?', false);
  assert.equal(withoutWeb.status, 'abstained');
  assert.equal(withoutWeb.confidence, null);
});

test('the second demo school answers with an abstention, never a refusal', async () => {
  const second = Schemas.InstitutionPage.parse((await call('GET', '/api/v1/institutions')).json).items[1]!;
  const me = Schemas.Me.parse((await call('GET', '/api/v1/me')).json);
  assert.ok(me.memberships.some((m) => m.institution_id === second.id && m.role === 'student'));
  const response = await call('POST', '/api/v1/answers', { institution_id: second.id, question: 'When is the exam timetable published?', language: 'en', discover: true });
  assert.equal(response.status, 200);
  const answer = validateAnswer(response.json);
  assert.equal(answer.status, 'abstained');
  assert.equal(answer.institution_id, second.id);
  assert.ok(answer.explanation);
  // A student there still cannot read or change what administrators manage.
  assert.equal((await call('GET', `/api/v1/institutions/${second.id}/web-documents`)).status, 403);
  assert.equal((await call('PUT', `/api/v1/institutions/${second.id}/domains`, { domains: ['example.edu'] })).status, 403);
});

test('an approved passage is scored by how well it matches, and an unrelated one is never cited', async () => {
  const { id } = await school();
  // "miễn phí" (free) shares one syllable with "học phí" (tuition). That is not a match.
  const withoutWeb = await ask(id, 'Gửi xe máy có miễn phí không', false, 'vi');
  assert.equal(withoutWeb.status, 'abstained');
  assert.deepEqual(withoutWeb.evidence, []);
  const withWeb = await ask(id, 'Gửi xe máy có miễn phí không', true, 'vi');
  assert.deepEqual(withWeb.evidence.map((e) => [e.origin, e.domain]), [['web', 'news.example.org']]);
  assert.ok(withWeb.evidence.every((e) => !/Scholarships/.test(e.title)));
  // Sharing only ordinary words with a passage does not make it on topic either.
  assert.equal((await ask(id, 'Where can students collect a parcel in person?', false)).status, 'abstained');
  // A close match reads High; a single shared topic reads Medium and the answer says so.
  const strong = await ask(id, 'How do I get an official transcript?', false);
  assert.equal(strong.status, 'answered');
  assert.ok(strong.evidence[0]!.confidence!.relevance >= 0.8 && strong.confidence! >= 0.8);
  const partial = await ask(id, 'Is there a fee?', false);
  assert.equal(partial.status, 'qualified');
  assert.match(partial.evidence[0]!.title, /Scholarships/);
  const { relevance, overall } = partial.evidence[0]!.confidence!;
  assert.ok(relevance >= 0.6 && relevance < 0.8 && overall >= 0.6 && overall < 0.8);
  for (const answer of [strong, partial]) {
    for (const e of answer.evidence) {
      assert.equal(e.origin, 'approved');
      assert.ok(e.confidence!.relevance >= 0.6, 'a cited passage is on topic');
      assert.match(e.confidence!.model, /synthetic-demo \(not a model score\)/);
    }
  }
});

test('web pages can be promoted into review, refreshed and blocked; domains are replaced', async () => {
  const { id } = await school();
  const list = async () => Schemas.WebDocumentPage.parse((await call('GET', `/api/v1/institutions/${id}/web-documents`)).json).items;
  const pages = await list();
  assert.equal(pages.length, 3);
  assert.ok(pages.every((p) => /synthetic demo page/.test(p.title) && ['example.edu', 'news.example.org'].includes(p.domain)));
  assert.deepEqual(pages.map((p) => p.state).sort(), ['fresh', 'fresh', 'stale']);
  const act = async (page: string, action: string) =>
    Schemas.WebDocument.parse((await call('PATCH', `/api/v1/institutions/${id}/web-documents/${page}`, { action })).json);
  const stale = pages.find((p) => p.state === 'stale')!;
  assert.equal((await act(stale.id, 'refresh')).state, 'fresh');
  const promoted = await act(pages[0]!.id, 'promote');
  assert.ok(promoted.source_id);
  const versions = Schemas.VersionPage.parse((await call('GET', `/api/v1/institutions/${id}/sources/${promoted.source_id}/versions`)).json);
  assert.deepEqual(versions.items.map((v) => v.status), ['pending_review']);
  const parking = pages.find((p) => p.final_url.endsWith('/parking'))!;
  await act(parking.id, 'block');
  assert.equal((await list()).length, 2);
  assert.equal((await ask(id, 'Is motorbike parking free?', true)).status, 'abstained');
  const updated = Schemas.Institution.parse((await call('PUT', `/api/v1/institutions/${id}/domains`, { domains: ['example.edu', 'library.example.edu'] })).json);
  assert.deepEqual(updated.domains, ['example.edu', 'library.example.edu']);
  assert.equal((await call('PUT', `/api/v1/institutions/${id}/domains`, { domains: [] })).status, 400);
});

test('the personal space is created once, listed for its owner and answers inside its own scope', async () => {
  const created = await call('POST', '/api/v1/me/personal-space');
  assert.equal(created.status, 201);
  const space = Schemas.Institution.parse(created.json);
  assert.equal(space.kind, 'personal');
  assert.equal(Schemas.Institution.parse((await call('POST', '/api/v1/me/personal-space')).json).id, space.id);
  const me = Schemas.Me.parse((await call('GET', '/api/v1/me')).json);
  assert.ok(me.memberships.some((m) => m.institution_id === space.id));
  const listed = Schemas.InstitutionPage.parse((await call('GET', '/api/v1/institutions')).json);
  assert.equal(listed.items.filter((i) => i.kind === 'personal').length, 1);
  const answer = await ask(space.id, 'When is the exam timetable published?', true);
  assert.equal(answer.institution_id, space.id);
  assert.ok(answer.evidence.length > 0 && answer.evidence.every((e) => e.origin === 'web' && e.institution_id === space.id));
  const conversations = Schemas.ConversationPage.parse((await call('GET', `/api/v1/institutions/${space.id}/conversations`)).json);
  assert.deepEqual(conversations.items.map((c) => c.institution_id), [space.id]);
});

test('a page saved in the personal space joins answers only after its owner chooses to use it', async () => {
  const space = Schemas.Institution.parse((await call('POST', '/api/v1/me/personal-space')).json);
  const scope = `/api/v1/institutions/${space.id}`;
  const question = 'When is the exam timetable published?';
  const pages = Schemas.WebDocumentPage.parse((await call('GET', `${scope}/web-documents`)).json).items;
  const exam = pages.find((p) => p.final_url.endsWith('/exam-timetable'))!;
  const saved = Schemas.WebDocument.parse((await call('PATCH', `${scope}/web-documents/${exam.id}`, { action: 'promote' })).json);
  assert.ok(saved.source_id);
  const versions = Schemas.VersionPage.parse((await call('GET', `${scope}/sources/${saved.source_id}/versions`)).json).items;
  assert.deepEqual(versions.map((v) => v.status), ['pending_review']);
  // Saving alone approves nothing: the space has no document in use and the page is still cited as web.
  const listed = async () => Schemas.SourcePage.parse((await call('GET', `${scope}/sources`)).json).items;
  assert.ok((await listed()).every((s) => s.current_version_id === null));
  assert.ok((await ask(space.id, question, true)).evidence.every((e) => e.origin === 'web'));
  Schemas.Job.parse((await call('POST', `${scope}/versions/${versions[0]!.id}/actions`, { action: 'approve', expected_status: 'pending_review' })).json);
  assert.ok((await listed()).some((s) => s.id === saved.source_id && s.current_version_id === versions[0]!.id));
  const answer = await ask(space.id, question, true);
  assert.deepEqual(answer.evidence.map((e) => [e.origin, e.source_id, e.domain]), [['approved', saved.source_id, null]]);
  assert.match(answer.evidence[0]!.quote, /^Synthetic demo text/);
});

// Runs last: it signs the shared demo user out and back in.
test('demo identity is password-only by default, invite-only, and sends no mail', async () => {
  const capabilities = Schemas.Capabilities.parse((await call('GET', '/api/v1/capabilities')).json);
  assert.deepEqual(
    [capabilities.identity.state, capabilities.password.state, capabilities.passkey.state, capabilities.email.state, capabilities.google.state],
    ['available', 'available', 'disabled', 'disabled', 'disabled'],
  );
  assert.equal(capabilities.passkey.reason, 'not_configured');
  // Signed in or out, no passkey route exists.
  const noPasskeyRoutes = async () => {
    for (const [method, action] of passkeyRoutes) {
      const response = await call(method, `/api/auth/passkey/${action}`, method === 'POST' ? { response: {} } : undefined);
      assert.equal(response.status, 404, action);
      assert.equal(ApiError.parse(response.json).error.code, 'not_found', action);
    }
  };
  await noPasskeyRoutes();
  const signUp = signUpAt(base);
  const first = (await school()).id;
  const seededConversation = Schemas.ConversationPage.parse((await call('GET', `/api/v1/institutions/${first}/conversations`)).json).items.at(-1)!.id;
  assert.equal((await call('POST', '/api/auth/sign-out', {})).status, 200);
  assert.equal((await call('GET', '/api/v1/me')).status, 401);
  await noPasskeyRoutes();
  assert.equal((await call('GET', '/api/v1/me')).status, 401);

  // No invitation, no account. A wrong token is refused the same way.
  for (const invitation of [undefined, 'not-an-invitation']) {
    const refused = await signUp(invitation, 'synthetic.member@example.edu', 'synthetic-passphrase-1');
    assert.equal(refused.status, 403);
    assert.equal(ApiError.parse(await refused.json()).error.code, 'forbidden');
  }
  assert.equal((await signUp('demo-invite', 'synthetic.member@example.edu', 'too-short')).status, 400);
  assert.equal((await call('GET', '/api/v1/me')).status, 401);
  const created = await signUp('demo-invite', 'synthetic.member@example.edu', 'synthetic-passphrase-1');
  assert.equal(created.status, 200);
  assert.equal(typeof (await created.json()).token, 'string');
  // Signed in at once, with no membership until the invitation is redeemed.
  const fresh = Schemas.Me.parse((await call('GET', '/api/v1/me')).json);
  assert.equal(fresh.identity.email_verified, true);
  assert.deepEqual(fresh.memberships, []);
  assert.equal((await call('POST', '/api/auth/invitations/redeem', { token: 'not-an-invitation' })).status, 403);
  Schemas.Membership.parse((await call('POST', '/api/auth/invitations/redeem', { token: 'demo-invite' })).json);
  assert.deepEqual(Schemas.Me.parse((await call('GET', '/api/v1/me')).json).memberships.map((m) => m.role), ['student']);
  // The new member joined the demo school but starts with an empty history: the seeded conversation
  // belongs to the demo student and cannot be read or continued from another account.
  const joined = Schemas.Me.parse((await call('GET', '/api/v1/me')).json).memberships[0]!.institution_id;
  assert.deepEqual(Schemas.ConversationPage.parse((await call('GET', `/api/v1/institutions/${joined}/conversations`)).json).items, []);
  const followUp = validateAnswer((await call('POST', '/api/v1/answers', { institution_id: joined, question: 'How do I get an official transcript?', language: 'en', discover: false, conversation_id: seededConversation })).json);
  assert.notEqual(followUp.conversation_id, seededConversation);
  assert.deepEqual(Schemas.AnswerPage.parse((await call('GET', `/api/v1/institutions/${joined}/conversations/${seededConversation}/answers`)).json).items, []);
  assert.equal(Schemas.ConversationPage.parse((await call('GET', `/api/v1/institutions/${joined}/conversations`)).json).items.length, 1);
  assert.equal((await signUp('demo-invite', 'synthetic.member@example.edu', 'synthetic-passphrase-1')).status, 422);

  // Everything that needs mail says so instead of pretending.
  for (const action of ['delete-user', 'request-password-reset', 'send-verification-email']) {
    const response = await call('POST', `/api/auth/${action}`, {});
    assert.equal(response.status, 503, action);
    assert.equal(ApiError.parse(response.json).error.capability, 'email', action);
  }
  // The account keeps its own password; the demo student is back for whoever runs next.
  assert.equal((await call('POST', '/api/auth/sign-out', {})).status, 200);
  assert.equal((await call('POST', '/api/auth/sign-in/email', { email: 'synthetic.member@example.edu', password: 'not-the-right-password' })).status, 401);
  assert.equal((await call('GET', '/api/v1/me')).status, 401);
  assert.equal((await call('POST', '/api/auth/sign-in/email', { email: 'synthetic.member@example.edu', password: 'synthetic-passphrase-1' })).status, 200);
  assert.equal(Schemas.Me.parse((await call('GET', '/api/v1/me')).json).identity.user_id, 'demo-account-1');
  assert.equal((await call('POST', '/api/auth/sign-in/email', { email: 'presenter@example.edu', password: 'anything-at-all' })).status, 200);
  assert.equal(Schemas.Me.parse((await call('GET', '/api/v1/me')).json).identity.user_id, 'demo-student');
});

// Its own server: the opt-in is read once, when the demo starts.
test('with DEMO_PASSKEYS=true the demo offers passkeys and keeps them behind a session', async () => {
  const demo = await startDemo({ passkeys: true });
  try {
    const at = callAt(demo.origin);
    const capabilities = Schemas.Capabilities.parse((await at('GET', '/api/v1/capabilities')).json);
    assert.deepEqual([capabilities.password.state, capabilities.passkey.state], ['available', 'available']);
    assert.equal((await at('POST', '/api/auth/sign-out', {})).status, 200);
    // Signed out, a passkey can be asked for but nothing can be registered or listed.
    const options = await at('GET', '/api/auth/passkey/generate-authenticate-options');
    assert.equal(options.status, 200);
    assert.ok(typeof options.json.challenge === 'string' && !('allowCredentials' in options.json));
    assert.equal((await at('GET', '/api/auth/passkey/generate-register-options')).status, 401);
    assert.equal((await at('GET', '/api/auth/passkey/list-user-passkeys')).status, 401);
    assert.equal((await at('POST', '/api/auth/passkey/verify-registration', { response: {} })).status, 401);
    // An assertion for a credential nobody registered creates nothing and signs nobody in.
    assert.equal((await at('POST', '/api/auth/passkey/verify-authentication', { response: { id: 'unknown' } })).status, 401);
    assert.equal((await at('GET', '/api/v1/me')).status, 401);
    // A passkey never stands in for the invitation: the account is still created by invited sign-up.
    assert.equal((await signUpAt(demo.origin)(undefined, 'synthetic.member@example.edu', 'synthetic-passphrase-1')).status, 403);
    assert.equal((await signUpAt(demo.origin)('demo-invite', 'synthetic.member@example.edu', 'synthetic-passphrase-1')).status, 200);
    assert.deepEqual((await at('GET', '/api/auth/passkey/list-user-passkeys')).json, []);
    // A registration answer that does not match the issued challenge stores nothing.
    assert.equal((await at('GET', '/api/auth/passkey/generate-register-options')).status, 200);
    assert.equal((await at('POST', '/api/auth/passkey/verify-registration', { response: { id: 'forged', response: { clientDataJSON: 'e30', publicKey: 'AAAA' } } })).status, 400);
    assert.deepEqual((await at('GET', '/api/auth/passkey/list-user-passkeys')).json, []);
  } finally {
    demo.child.kill();
  }
});

// ---- Self-serve SaaS (contract of 24 Nov 2026). Each test starts its own demo, so nothing leaks.
const tokenOf = (link: string) => new URL(link).hash.split('invitation=')[1]!;
const preview = (run: ReturnType<typeof callAt>, token: string) => run('POST', '/api/v1/invitations/preview', { token });

test('invitation preview, members with their guards, invitations and email domains follow the frozen shapes', async () => {
  const demo = await startDemo();
  const run = callAt(demo.origin);
  try {
    assert.equal(Schemas.Capabilities.parse((await run('GET', '/api/v1/capabilities')).json).registration, 'invite_only');
    const me = Schemas.Me.parse((await run('GET', '/api/v1/me')).json);
    assert.equal(me.operator, true);
    assert.equal(me.email, 'demo.student@example.edu');
    const first = Schemas.InstitutionPage.parse((await run('GET', '/api/v1/institutions')).json).items[0]!;
    const scope = `/api/v1/institutions/${first.id}`;

    // Preview: an older invitation stores no address; an issued one shows it; anything else is 404.
    const legacy = Schemas.InvitationPreview.parse((await preview(run, 'demo-invite')).json);
    assert.deepEqual([legacy.email, legacy.role, legacy.account_exists], [null, 'student', false]);
    const locked = Schemas.InvitationPreview.parse((await preview(run, 'demo-invite-locked')).json);
    assert.deepEqual([locked.email, locked.institution_name, locked.account_exists], ['new.student@example.edu', first.name, false]);
    for (const token of ['synthetic-unknown', 'demo-invite-old']) {
      const gone = await preview(run, token);
      assert.equal(gone.status, 404);
      assert.equal(ApiError.parse(gone.json).error.code, 'not_found');
    }

    // Members: listed for the administrator; never yourself, never the last administrator.
    const members = Schemas.MemberPage.parse((await run('GET', `${scope}/members`)).json);
    assert.deepEqual(members.items.map((member) => member.role), ['admin', 'admin', 'student']);
    const self = await run('PATCH', `${scope}/members/${me.identity.user_id}`, { role: 'student' });
    assert.equal(self.status, 409);
    assert.equal(Schemas.Member.parse((await run('PATCH', `${scope}/members/demo-member-3`, { role: 'admin' })).json).role, 'admin');
    assert.equal(Schemas.Member.parse((await run('PATCH', `${scope}/members/demo-member-3`, { revoked: true })).json).revoked, true);
    assert.equal((await run('PATCH', `${scope}/members/demo-member-3`, { role: 'student' })).status, 404);
    assert.equal((await run('PATCH', `${scope}/members/demo-member-2`, {})).status, 400);

    // Invitations: created with the link once, listed without it, rotated on resend, dead after revoke.
    const created = await run('POST', `${scope}/invitations`, { email: 'Invited.Person@Example.edu', role: 'admin' });
    assert.equal(created.status, 201);
    const issued = Schemas.InvitationCreated.parse(created.json);
    assert.deepEqual([issued.emailed, issued.invitation.email, issued.invitation.state, issued.invitation.role], [false, 'invited.person@example.edu', 'pending', 'admin']);
    assert.equal(Schemas.InvitationPreview.parse((await preview(run, tokenOf(issued.link))).json).email, 'invited.person@example.edu');
    const listed = Schemas.InvitationPage.parse((await run('GET', `${scope}/invitations`)).json);
    assert.ok(!JSON.stringify(listed).includes(tokenOf(issued.link)), 'a listed invitation never carries its link');
    assert.deepEqual(listed.items.map((item) => item.state).sort(), ['expired', 'pending', 'pending']);
    const resent = Schemas.InvitationResent.parse((await run('POST', `${scope}/invitations/${issued.invitation.id}/resend`, {})).json);
    assert.notEqual(tokenOf(resent.link), tokenOf(issued.link));
    assert.equal((await preview(run, tokenOf(issued.link))).status, 404);
    assert.equal((await preview(run, tokenOf(resent.link))).status, 200);
    const revoked = Schemas.InvitationSummary.parse((await run('POST', `${scope}/invitations/${issued.invitation.id}/revoke`, {})).json);
    assert.deepEqual([revoked.state, revoked.email, revoked.redeemed_at], ['revoked', null, null]);
    assert.equal((await preview(run, tokenOf(resent.link))).status, 404);
    assert.equal((await run('POST', `${scope}/invitations/${issued.invitation.id}/resend`, {})).status, 409);
    assert.equal((await run('POST', `${scope}/invitations`, { email: 'not-an-address', role: 'student' })).status, 400);

    // Email domains: a new claim waits for verification; another institution's domain is a conflict.
    const domains = Schemas.EmailDomainPage.parse((await run('GET', `${scope}/email-domains`)).json);
    assert.deepEqual(domains.items.map((item) => [item.domain, item.verified]), [['example.edu', true], ['alumni.example.edu', false]]);
    const added = await run('POST', `${scope}/email-domains`, { domain: 'students.example.edu' });
    assert.equal(added.status, 201);
    assert.equal(Schemas.EmailDomain.parse(added.json).verified, false);
    assert.equal((await run('POST', `${scope}/email-domains`, { domain: 'tech.example.edu' })).status, 409);
    assert.equal((await run('POST', `${scope}/email-domains`, { domain: 'gmail.com' })).status, 400);
    assert.equal((await run('DELETE', `${scope}/email-domains/students.example.edu`)).status, 204);
    assert.equal((await run('DELETE', `${scope}/email-domains/students.example.edu`)).status, 404);

    // Schools only: the private space answers 404, and nothing is readable signed out.
    const space = Schemas.Institution.parse((await run('POST', '/api/v1/me/personal-space', {})).json);
    for (const kind of ['members', 'invitations', 'email-domains']) assert.equal((await run('GET', `/api/v1/institutions/${space.id}/${kind}`)).status, 404, kind);
    await run('POST', '/api/auth/sign-out', {});
    for (const kind of ['members', 'invitations', 'email-domains']) assert.equal((await run('GET', `${scope}/${kind}`)).status, 401, kind);
    assert.equal((await preview(run, 'demo-invite-locked')).status, 200, 'preview is for whoever holds the link');
  } finally { demo.child.kill(); }
});

test('an issued invitation belongs to one address, is used once and adds the stored role', async () => {
  const demo = await startDemo();
  const run = callAt(demo.origin), signUp = signUpAt(demo.origin);
  try {
    await run('POST', '/api/auth/sign-out', {});
    assert.equal((await signUp('demo-invite-locked', 'someone.else@example.edu', 'synthetic-passphrase-1')).status, 403);
    assert.equal((await signUp('demo-invite-locked', 'new.student@example.edu', 'synthetic-passphrase-1')).status, 200);
    const membership = Schemas.Membership.parse((await run('POST', '/api/auth/invitations/redeem', { token: 'demo-invite-locked' })).json);
    assert.equal(membership.role, 'student');
    assert.equal((await run('POST', '/api/auth/invitations/redeem', { token: 'demo-invite-locked' })).status, 403);
    assert.equal((await preview(run, 'demo-invite-locked')).status, 404);
    const me = Schemas.Me.parse((await run('GET', '/api/v1/me')).json);
    assert.deepEqual([me.operator, me.email, me.memberships.length], [false, 'new.student@example.edu', 1]);
    // A student is not an administrator or an operator of anything.
    assert.equal((await run('GET', `/api/v1/institutions/${membership.institution_id}/members`)).status, 403);
    assert.equal((await run('GET', '/api/v1/operator/institution-requests?status=pending')).status, 403);
  } finally { demo.child.kill(); }
});

test('a university requests a space, an operator decides, and claimed domains are verified', async () => {
  const demo = await startDemo();
  const run = callAt(demo.origin);
  const body = { name: 'Synthetic College', website: 'https://college.example', email_domain: 'college.example', contact_name: 'Synthetic Registrar', contact_email: 'registrar@college.example' };
  try {
    // The form is public; the contact must hold a mailbox at the claimed domain.
    await run('POST', '/api/auth/sign-out', {});
    assert.equal((await run('POST', '/api/v1/institution-requests', { ...body, contact_email: 'registrar@gmail.com' })).status, 400);
    assert.equal((await run('POST', '/api/v1/institution-requests', { ...body, email_domain: 'gmail.com', contact_email: 'registrar@gmail.com' })).status, 400);
    assert.equal((await run('POST', '/api/v1/institution-requests', { ...body, website: 'http://college.example' })).status, 400);
    const received = await run('POST', '/api/v1/institution-requests', Schemas.InstitutionRequestCreate.parse(body));
    assert.equal(received.status, 201);
    const requestId = Schemas.InstitutionRequestReceived.parse(received.json).id;
    assert.equal((await run('POST', '/api/v1/institution-requests', body)).status, 409);
    assert.equal((await run('GET', '/api/v1/operator/institution-requests?status=pending')).status, 401);

    await run('POST', '/api/auth/sign-in/email', { email: 'demo.student@example.edu', password: 'any-demo-password' });
    const pending = Schemas.InstitutionRequestPage.parse((await run('GET', '/api/v1/operator/institution-requests?status=pending')).json);
    assert.deepEqual(pending.items.map((item) => item.status), ['pending', 'pending']);
    assert.equal((await run('POST', `/api/v1/operator/institution-requests/${requestId}/decision`, { decision: 'approve' })).status, 400);
    const approved = Schemas.InstitutionRequestDecided.parse((await run('POST', `/api/v1/operator/institution-requests/${requestId}/decision`, Schemas.InstitutionRequestDecision.parse({ decision: 'approve', slug: 'synthetic-college', reason: 'Checked by hand.' }))).json);
    // M2 (16 Dec 2026): the approval reports its first admin invitation, like invitation create.
    assert.match(approved.link ?? '', /#\/auth\?invitation=demo-invite-/);
    assert.equal(typeof approved.emailed, 'boolean');
    assert.equal(approved.status, 'approved');
    assert.ok(approved.institution_id && approved.decided_at);
    assert.equal(approved.decision_reason, 'Checked by hand.');
    assert.equal((await run('POST', `/api/v1/operator/institution-requests/${requestId}/decision`, { decision: 'reject' })).status, 409);
    // The institution exists with no evidence yet, and its domain is verified by the approval.
    const school = Schemas.InstitutionPage.parse((await run('GET', '/api/v1/institutions')).json).items.find((item) => item.id === approved.institution_id)!;
    assert.deepEqual([school.slug, school.kind, school.coverage], ['synthetic-college', 'school', 'none']);
    assert.equal(Schemas.Eligibility.parse((await run('POST', '/api/v1/registration/eligibility', { email: 'student@college.example' })).json).institution_name, 'Synthetic College');
    const other = pending.items.find((item) => item.id !== requestId)!;
    assert.equal(Schemas.InstitutionRequest.parse((await run('POST', `/api/v1/operator/institution-requests/${other.id}/decision`, { decision: 'reject' })).json).status, 'rejected');
    assert.equal(Schemas.InstitutionRequestPage.parse((await run('GET', '/api/v1/operator/institution-requests?status=pending')).json).items.length, 0);

    // Unverified claims carry the claiming institution; verifying one removes it from the list.
    const waiting = OperatorEmailDomainPage.parse((await run('GET', '/api/v1/operator/email-domains?verified=false')).json);
    assert.deepEqual(waiting.items.map((item) => [item.domain, item.institution_name]), [['alumni.example.edu', 'Example University']]);
    assert.equal(Schemas.Eligibility.parse((await run('POST', '/api/v1/registration/eligibility', { email: 'person@alumni.example.edu' })).json).eligible, true, 'a subdomain of a verified domain already matches');
    assert.equal(OperatorEmailDomain.parse((await run('POST', '/api/v1/operator/email-domains/alumni.example.edu/verify', {})).json).verified, true);
    assert.equal(OperatorEmailDomainPage.parse((await run('GET', '/api/v1/operator/email-domains?verified=false')).json).items.length, 0);
    assert.equal((await run('POST', '/api/v1/operator/email-domains/unknown.example/verify', {})).status, 404);
  } finally { demo.child.kill(); }
});

test('with DEMO_REGISTRATION=institution_domains a university address signs up, confirms by link and joins as a student', async () => {
  const demo = await startDemo({ registration: 'institution_domains' });
  const run = callAt(demo.origin), signUp = signUpAt(demo.origin);
  const outbox = async () => ((await run('GET', '/api/demo/outbox')).json as { items: { to: string; kind: string; link: string }[] }).items;
  try {
    const capabilities = Schemas.Capabilities.parse((await run('GET', '/api/v1/capabilities')).json);
    assert.deepEqual([capabilities.registration, capabilities.email.state], ['institution_domains', 'available']);
    await run('POST', '/api/auth/sign-out', {});
    // Eligibility answers only for verified school domains.
    const yes = Schemas.Eligibility.parse((await run('POST', '/api/v1/registration/eligibility', Schemas.EligibilityRequest.parse({ email: 'Student.One@Example.edu' }))).json);
    assert.deepEqual(yes, { eligible: true, institution_name: 'Example University' });
    for (const email of ['someone@gmail.com', 'person@unregistered.example']) assert.deepEqual(Schemas.Eligibility.parse((await run('POST', '/api/v1/registration/eligibility', { email })).json), { eligible: false, institution_name: null }, email);
    assert.equal((await run('POST', '/api/v1/registration/eligibility', { email: 'not-an-address' })).status, 400);

    // No invitation needed at a verified domain; everything else gets the same generic refusal.
    assert.equal((await signUp(undefined, 'someone@gmail.com', 'synthetic-passphrase-1')).status, 403);
    const created = await signUp(undefined, 'student.one@example.edu', 'synthetic-passphrase-1');
    assert.equal(created.status, 200);
    assert.equal(((await created.json()) as { token: string | null }).token, null);
    assert.equal((await run('GET', '/api/v1/me')).status, 401, 'no session before the address is confirmed');
    assert.equal((await run('POST', '/api/auth/sign-in/email', { email: 'student.one@example.edu', password: 'synthetic-passphrase-1' })).status, 403);
    assert.equal((await signUp(undefined, 'student.one@example.edu', 'synthetic-passphrase-1')).status, 403);
    assert.equal((await run('POST', '/api/auth/send-verification-email', { email: 'student.one@example.edu' })).status, 200);
    assert.equal((await run('POST', '/api/auth/send-verification-email', { email: 'nobody@example.edu' })).status, 200);
    const mail = (await outbox()).filter((item) => item.kind === 'verification');
    assert.deepEqual(mail.map((item) => item.to), ['student.one@example.edu', 'student.one@example.edu']);
    // The first link was replaced by the resend; only the newest one confirms.
    const stale = await fetch(mail[0]!.link, { redirect: 'manual' });
    assert.deepEqual([stale.status, stale.headers.get('location')], [302, '/#/auth/error?error=invalid_token']);
    const confirmed = await fetch(mail[1]!.link, { redirect: 'manual' });
    assert.deepEqual([confirmed.status, confirmed.headers.get('location')], [302, '/#/auth']);
    assert.equal((await run('POST', '/api/auth/sign-in/email', { email: 'student.one@example.edu', password: 'synthetic-passphrase-1' })).status, 200);
    const me = Schemas.Me.parse((await run('GET', '/api/v1/me')).json);
    assert.deepEqual(me.memberships.map((membership) => membership.role), ['student'], 'a domain never grants admin');
    assert.equal(me.operator, false);

    // With the synthetic mailbox on, an invitation is reported as emailed and lands in the outbox.
    await run('POST', '/api/auth/sign-in/email', { email: 'demo.student@example.edu', password: 'any-demo-password' });
    const institutionId = Schemas.InstitutionPage.parse((await run('GET', '/api/v1/institutions')).json).items[0]!.id;
    const issued = Schemas.InvitationCreated.parse((await run('POST', `/api/v1/institutions/${institutionId}/invitations`, { email: 'staff.member@example.edu', role: 'admin' })).json);
    assert.equal(issued.emailed, true);
    assert.ok((await outbox()).some((item) => item.kind === 'invitation' && item.to === 'staff.member@example.edu' && item.link === issued.link));
    const members = Schemas.MemberPage.parse((await run('GET', `/api/v1/institutions/${institutionId}/members`)).json);
    assert.ok(members.items.some((member) => member.email === 'student.one@example.edu' && member.role === 'student'));
  } finally { demo.child.kill(); }
});
