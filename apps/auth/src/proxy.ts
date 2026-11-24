import { isIP } from 'node:net';
import type { IncomingHttpHeaders } from 'node:http';
import type { Config } from './config.js';
import { equalSecret } from './security.js';

// intent: derive the visitor address once, at the socket boundary, and never from a client-supplied header
// unless the request proves it came through the HomeLab edge (TRUSTED_PROXY=cloudflare + X-Noti-Edge).
// status: implemented | next: coordinator sets TRUSTED_PROXY/EDGE_SECRET with the Cloudflare cutover | confidence: high
const forwarded = /^(forwarded|x-forwarded-|cf-connecting-ip|x-real-ip|x-noti-peer-ip|x-noti-edge)/;

export function isLoopback(address: string | undefined) {
  if (!address) return false;
  const v4 = address.startsWith('::ffff:') ? address.slice(7) : address;
  return address === '::1' || (isIP(v4) === 4 && v4.startsWith('127.'));
}
function single(value: string | string[] | undefined) { return typeof value === 'string' ? value.trim() : undefined; }
function visitorAddress(value: string | undefined) {
  // Only a single, plain IP literal; zone ids, lists and hostnames are refused.
  return value && !value.includes('%') && isIP(value) !== 0 ? value.toLowerCase() : undefined;
}

/** Strips every forwarding header and records the trusted peer address in `x-noti-peer-ip`. */
export function normalizeRequest(req: { headers: IncomingHttpHeaders; socket: { remoteAddress?: string | undefined } }, config: Config) {
  const socketAddress = req.socket.remoteAddress ?? '127.0.0.1';
  const cloudflare = single(req.headers['cf-connecting-ip']), edge = single(req.headers['x-noti-edge']);
  for (const key of Object.keys(req.headers)) if (forwarded.test(key)) delete req.headers[key];
  const proven = config.env.TRUSTED_PROXY === 'cloudflare' && !!config.env.EDGE_SECRET && isLoopback(socketAddress)
    && edge !== undefined && equalSecret(edge, config.env.EDGE_SECRET);
  req.headers['x-noti-peer-ip'] = (proven ? visitorAddress(cloudflare) : undefined) ?? socketAddress;
}

/** Rate-limit bucket for a peer address: IPv6 visitors share a bucket per /64 so rotating suffixes gains nothing. */
export function peerBucket(address: string | null) {
  if (!address || isIP(address) === 0) return 'unknown';
  if (isIP(address) === 4) return address;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1]!;
  const [head = '', tail = ''] = address.toLowerCase().split('::');
  const leading = head ? head.split(':') : [], trailing = tail ? tail.split(':') : [];
  const groups = address.includes('::') ? [...leading, ...Array<string>(Math.max(0, 8 - leading.length - trailing.length)).fill('0'), ...trailing] : leading;
  return `${groups.slice(0, 4).map(g => g.padStart(4, '0')).join(':')}::/64`;
}
