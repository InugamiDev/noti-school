import assert from 'node:assert/strict';
import test from 'node:test';
import { Invitations, InvitationError } from '../../apps/auth/src/invitations.js';
import { apiUrl, domainInstitution, secret } from './helpers.js';

const join = { user_id: 'user-1', email: 'student@school.example.invalid', email_verified: true as const };

test('domain check and join use the configured API URL, bearer and strict responses; 403 means refused, anything else unavailable', async () => {
  const seen: { url: string; auth: string | null; redirect: unknown; body: unknown }[] = [];
  const answer = (response: () => Response) => new Invitations(secret, apiUrl, async (url, init) => {
    seen.push({ url: String(url), auth: new Headers(init?.headers).get('authorization'), redirect: init?.redirect, body: JSON.parse(String(init?.body)) });
    return response();
  });
  const ok = answer(() => Response.json(domainInstitution));
  assert.deepEqual(await ok.domainMatch('Student@School.Example.invalid'), domainInstitution);
  assert.deepEqual(seen[0], { url: `${apiUrl}/internal/domains/check`, auth: `Bearer ${secret}`, redirect: 'error', body: { email: 'student@school.example.invalid' } });
  assert.equal(await ok.domainMatch('not an email'), null, 'An invalid address is simply not eligible and costs no API call');
  assert.equal(seen.length, 1);
  assert.equal(await answer(() => Response.json({}, { status: 403 })).domainMatch(join.email), null);
  for (const response of [() => Response.json({}, { status: 500 }), () => Response.json({}, { status: 401 }), () => Response.json({}, { status: 429 }),
    () => Response.json({ ...domainInstitution, extra: 1 }), () => new Response('x'.repeat(5000)), () => new Response('not json'), () => new Response(null, { status: 204 })]) {
    await assert.rejects(answer(response).domainMatch(join.email), (error: unknown) => error instanceof InvitationError && error.unavailable);
  }
  await assert.rejects(new Invitations(secret, apiUrl, async () => { throw new Error('Synthetic timeout'); }).domainMatch(join.email), /unavailable/);

  const joined = answer(() => Response.json({ institution_id: domainInstitution.institution_id, role: 'student' }));
  assert.deepEqual(await joined.domainJoin(join), { institution_id: domainInstitution.institution_id, role: 'student' });
  assert.equal(seen.at(-1)!.url, `${apiUrl}/internal/memberships/domain-join`);
  assert.deepEqual(seen.at(-1)!.body, join);
  assert.equal(await answer(() => Response.json({}, { status: 403 })).domainJoin(join), null);
  await assert.rejects(answer(() => Response.json({ institution_id: domainInstitution.institution_id, role: 'owner' })).domainJoin(join), /unavailable/);
  await assert.rejects(answer(() => Response.json({}, { status: 503 })).domainJoin(join), /unavailable/);
  await assert.rejects(answer(() => Response.json({})).domainJoin({ ...join, email_verified: false as never }));
});
