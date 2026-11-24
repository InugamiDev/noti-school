import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fixture, config, edgeSecret, origin } from './helpers.js';
import { normalizeRequest, peerBucket } from '../../apps/auth/src/proxy.js';
import { createService } from '../../apps/auth/src/service.js';

const behind = () => config(false, false, false, { TRUSTED_PROXY: 'cloudflare', EDGE_SECRET: edgeSecret });
function peerOf(cfg: ReturnType<typeof config>, remoteAddress: string | undefined, headers: Record<string, string | string[]>) {
  const req = { headers: { ...headers } as Record<string, string | string[] | undefined>, socket: { remoteAddress } };
  normalizeRequest(req, cfg);
  return req.headers;
}
const proven = { 'cf-connecting-ip': '198.51.100.7', 'x-noti-edge': edgeSecret };

test('TRUSTED_PROXY=cloudflare adopts CF-Connecting-IP only from a loopback peer that proves the edge', () => {
  assert.equal(peerOf(behind(), '127.0.0.1', proven)['x-noti-peer-ip'], '198.51.100.7');
  assert.equal(peerOf(behind(), '::1', { ...proven, 'cf-connecting-ip': '2001:DB8::5' })['x-noti-peer-ip'], '2001:db8::5');
  assert.equal(peerOf(behind(), '::ffff:127.0.0.1', proven)['x-noti-peer-ip'], '198.51.100.7');
  // Spoofing attempts all fall back to the socket address.
  assert.equal(peerOf(behind(), '203.0.113.9', proven)['x-noti-peer-ip'], '203.0.113.9', 'Non-loopback peer');
  assert.equal(peerOf(behind(), '127.0.0.1', { 'cf-connecting-ip': '198.51.100.7' })['x-noti-peer-ip'], '127.0.0.1', 'No edge proof');
  assert.equal(peerOf(behind(), '127.0.0.1', { ...proven, 'x-noti-edge': `${edgeSecret}x` })['x-noti-peer-ip'], '127.0.0.1', 'Wrong edge secret');
  assert.equal(peerOf(behind(), '127.0.0.1', { ...proven, 'x-noti-edge': ['a', 'b'] })['x-noti-peer-ip'], '127.0.0.1', 'Repeated edge header');
  for (const bad of ['not-an-ip', '198.51.100.7, 10.0.0.1', '198.51.100.7%eth0', '', '999.1.1.1', 'localhost']) {
    assert.equal(peerOf(behind(), '127.0.0.1', { ...proven, 'cf-connecting-ip': bad })['x-noti-peer-ip'], '127.0.0.1', `Invalid literal ${bad}`);
  }
  // TRUSTED_PROXY=none ignores both headers even with a correct secret.
  assert.equal(peerOf(config(false, false, false, { EDGE_SECRET: edgeSecret }), '127.0.0.1', proven)['x-noti-peer-ip'], '127.0.0.1');
});

test('every forwarding header, including the edge proof, is stripped before the service sees the request', () => {
  const headers = peerOf(behind(), '127.0.0.1', { ...proven, 'x-forwarded-for': '1.2.3.4', 'x-forwarded-host': 'evil.invalid', forwarded: 'for=1.2.3.4',
    'x-real-ip': '1.2.3.4', 'x-noti-peer-ip': '9.9.9.9', cookie: 'a=b' });
  assert.deepEqual(Object.keys(headers).sort(), ['cookie', 'x-noti-peer-ip']);
  assert.equal(peerOf(config(), undefined, { 'x-noti-peer-ip': '9.9.9.9' })['x-noti-peer-ip'], '127.0.0.1');
});

test('a real loopback listener derives the peer address from a proven edge header and nothing else', async () => {
  const seen: unknown[] = [];
  const server = createServer((req, res) => { normalizeRequest(req, behind()); seen.push(req.headers['x-noti-peer-ip'], req.headers['x-noti-edge'], req.headers['cf-connecting-ip']); res.end('ok'); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const { port } = server.address() as { port: number };
    await fetch(`http://127.0.0.1:${port}/`, { headers: proven });
    await fetch(`http://127.0.0.1:${port}/`, { headers: { 'cf-connecting-ip': '198.51.100.8' } });
    assert.deepEqual(seen, ['198.51.100.7', undefined, undefined, '127.0.0.1', undefined, undefined]);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('rate-limit buckets are per visitor address, with IPv6 grouped by /64', async () => {
  assert.equal(peerBucket('198.51.100.7'), '198.51.100.7');
  assert.equal(peerBucket('::ffff:198.51.100.7'), '198.51.100.7');
  assert.equal(peerBucket('2001:db8:1:2:aaaa::1'), peerBucket('2001:0db8:0001:0002:bbbb:cccc:dddd:eeee'));
  assert.notEqual(peerBucket('2001:db8:1:2::1'), peerBucket('2001:db8:1:3::1'));
  assert.equal(peerBucket(null), 'unknown'); assert.equal(peerBucket('garbage'), 'unknown');
  const f = await fixture();
  const service = createService({ config: f.cfg, auth: f.auth, mail: f.mail, invitations: f.invitations, ready: async () => true, pause: async () => {}, peerLimit: 3 });
  // Each client below holds its own admission so only the per-address bucket can refuse; both arrive from loopback via the proxy.
  const get = async (ip: string) => service(new Request(`${origin}/api/auth/get-session`, { headers: { origin, 'x-noti-peer-ip': ip } }));
  for (let i = 0; i < 3; i++) assert.equal((await get('198.51.100.1')).status, 200);
  assert.equal((await get('198.51.100.1')).status, 429, 'The noisy address is limited');
  assert.equal((await get('198.51.100.2')).status, 200, 'Another visitor behind the same loopback proxy has a separate bucket');
  assert.equal((await get('2001:db8::1')).status, 200);
});
