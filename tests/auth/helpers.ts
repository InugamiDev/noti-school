import { memoryAdapter } from 'better-auth/adapters/memory';
import { createIdentity } from '../../apps/auth/src/auth.js';
import { readConfig } from '../../apps/auth/src/config.js';
import { Invitations } from '../../apps/auth/src/invitations.js';
import type { IdentityMail, Mailer } from '../../apps/auth/src/mail.js';
import { createService } from '../../apps/auth/src/service.js';

export const secret = 'synthetic-test-secret-only-000000000000000';
export const origin = 'http://localhost:3000';
// Dedicated test ports: the live stack owns 3810/3811, so suites run on NODE_ENV=test with these instead.
export const apiPort = 3920, authPort = 3921;
export const apiUrl = `http://127.0.0.1:${apiPort}`, authHost = `127.0.0.1:${authPort}`, authUrl = `http://${authHost}`;
export const testPorts = { API_BIND_ADDRESS: `127.0.0.1:${apiPort}`, API_INTERNAL_URL: apiUrl, AUTH_PORT: String(authPort), AUTH_INTERNAL_URL: authUrl };
let fixtureId = 0;
export const edgeSecret = 'synthetic-edge-secret-only-0000000000000';
export const smtp = { SMTP_HOST: 'smtp.example.invalid', SMTP_USER: 'synthetic', SMTP_PASSWORD: 'synthetic', SMTP_FROM: 'sender@example.invalid' };
export function config(google = false, inviteVerifies = false, passkeys = false, extra: Record<string, string> = {}) {
  return readConfig({ NODE_ENV: 'test', ...testPorts, ...extra, AUTH_DATABASE_URL: 'postgres://noti_school_auth:synthetic@127.0.0.1/noti_school_test_auth',
    BETTER_AUTH_SECRET: secret, INTERNAL_AUTH_SECRET: secret,
    ...(google ? { GOOGLE_CLIENT_ID: 'synthetic-client', GOOGLE_CLIENT_SECRET: 'synthetic-secret' } : {}),
    ...(inviteVerifies ? { AUTH_INVITE_VERIFIES_EMAIL: 'true' } : {}),
    ...(passkeys ? { AUTH_PASSKEYS: 'true' } : {}) });
}
export const domainInstitution = { institution_id: '22222222-2222-4222-8222-222222222222', institution_name: 'Synthetic University' };
export const domainEmail = 'student@school.example.invalid';
export const domainSignupBody = { email: domainEmail, password: 'Synthetic-only-passphrase-123', name: 'Synthetic student' };
export const readConfigFor = (extra: Record<string, string>) => config(false, false, false, extra);
export async function fixture(options: { google?: boolean; mailEnabled?: boolean; failMail?: boolean; inviteVerifies?: boolean; passkeys?: boolean;
  registration?: 'invite_only' | 'institution_domains' } = {}) {
  const peer = `192.0.2.${++fixtureId}`;
  const db: Record<string, Record<string, unknown>[]> = { user: [], account: [], session: [], verification: [], passkey: [] };
  const sent: IdentityMail[] = []; const calls: { path: string; body: Record<string, unknown> }[] = [];
  let failed = false;
  const mail: Mailer = {
    enabled: options.mailEnabled ?? true, get failed() { return failed; }, close() {},
    async send(value) {
      if (options.failMail || !this.enabled) { failed = true; throw new Error('Synthetic mail failure'); }
      sent.push(value);
    },
    // Like the real mailer: the caller does not wait, and a failure only marks the transport failed.
    sendLater(value) {
      if (options.failMail || !this.enabled) { failed = true; return; }
      sent.push(value);
    },
    async drain() {},
  };
  const used = new Set<string>();
  // Mocked product API: toggled per test; domains maps a lowercase email domain to its institution.
  const api = { down: false, joinDown: false, domains: new Set(['school.example.invalid']) };
  const invitations = new Invitations(secret, apiUrl, async (input, init) => {
    const path = String(input); const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ path, body });
    if (path === `${apiUrl}/internal/domains/check`) {
      if (api.down) return Response.json({}, { status: 503 });
      return api.domains.has(String(body.email).split('@')[1] ?? '') ? Response.json(domainInstitution) : Response.json({}, { status: 403 });
    }
    if (path === `${apiUrl}/internal/memberships/domain-join`) {
      if (api.joinDown) return Response.json({}, { status: 503 });
      return api.domains.has(String(body.email).split('@')[1] ?? '') ? Response.json({ institution_id: domainInstitution.institution_id, role: 'student' }) : Response.json({}, { status: 403 });
    }
    const valid = ['invite-one', 'invite-two'].includes(String(body.token)) && body.email === 'invitee@example.invalid' && !used.has(String(body.token));
    if (!valid) return Response.json({}, { status: 403 });
    if (path.endsWith('/check')) return Response.json({ valid: true });
    used.add(String(body.token));
    return Response.json({ institution_id: '11111111-1111-4111-8111-111111111111', role: 'student' });
  });
  const cfg = config(options.google, options.inviteVerifies, options.passkeys, options.registration ? { REGISTRATION_MODE: options.registration } : {});
  const auth = createIdentity(cfg, memoryAdapter(db), mail, invitations);
  const context = await auth.$context;
  const service = createService({ config: cfg, auth, mail, invitations, ready: async () => true, pause: async () => {} });
  async function request(path: string, body?: unknown, headers: Record<string, string> = {}) {
    return service(new Request(`${origin}/api/auth${path}`, { method: body === undefined ? 'GET' : 'POST',
      headers: { origin, 'content-type': 'application/json', 'x-noti-peer-ip': peer, ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  }
  return { db, sent, calls, mail, invitations, auth, context, service, request, cfg, peer, api };
}
export const signup = { email: 'invitee@example.invalid', password: 'Synthetic-only-passphrase-123', name: 'Synthetic invitee' };
export function cookies(response: Response) { return response.headers.getSetCookie().map(v => v.split(';')[0]).join('; '); }
export const internalSession = (service: (request: Request) => Promise<Response>, cookie: string) => service(new Request(`${authUrl}/internal/session`, {
  method: 'POST', headers: { host: authHost, authorization: `Bearer ${secret}`, cookie },
}));
