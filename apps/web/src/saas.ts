import { z } from 'zod';
import { RequestError } from './api';
import type { StringKey } from './ui/i18n';

// intent: the self-serve SaaS endpoints frozen on 24 Nov 2026 (table at the end of
// docs/contracts/api.md) are not yet in docs/contracts/endpoints.json, which the endpoint() guard
// in api.ts reads. Until P0 adds them at integration, this TEMPORARY web-local allowlist is the
// only place their paths are written, so a typo cannot invent a route and /internal stays out.
// status: partial (temporary; approved by P0 for this campaign)
// next: once endpoints.json lists these paths, delete this list and use endpoint() from api.ts;
//       move OperatorEmailDomain into packages/contracts
// confidence: high for the paths (copied from the frozen table), medium until the Rust API exists
const saasPaths = [
  '/api/v1/invitations/preview',
  '/api/v1/institution-requests',
  '/api/v1/registration/eligibility',
  '/api/v1/institutions/{institution_id}/members',
  '/api/v1/institutions/{institution_id}/members/{user_id}',
  '/api/v1/institutions/{institution_id}/invitations',
  '/api/v1/institutions/{institution_id}/invitations/{invitation_id}/revoke',
  '/api/v1/institutions/{institution_id}/invitations/{invitation_id}/resend',
  '/api/v1/institutions/{institution_id}/email-domains',
  '/api/v1/institutions/{institution_id}/email-domains/{domain}',
  '/api/v1/operator/institution-requests',
  '/api/v1/operator/institution-requests/{request_id}/decision',
  '/api/v1/operator/institution-requests/{request_id}/invitation',
  '/api/v1/operator/email-domains',
  '/api/v1/operator/email-domains/{domain}/verify',
] as const;
export type SaasPath = (typeof saasPaths)[number];

export function saasEndpoint(template: SaasPath, params: Record<string, string> = {}) {
  if (!saasPaths.includes(template)) throw new Error('Unknown SaaS endpoint');
  return template.replace(/\{([^}]+)\}/g, (_, key: string) => {
    const value = params[key];
    if (!value) throw new Error('Missing endpoint parameter');
    return encodeURIComponent(value);
  });
}

// Operator view of a claimed email domain. P0 decision (24 Nov 2026): the operator list and the
// verify reply carry the claiming institution; P0 moves this schema into packages/contracts at
// integration. Institution admin endpoints keep the plain EmailDomain.
export const OperatorEmailDomain = z.strictObject({
  domain: z.string().max(253),
  created_at: z.iso.datetime({ offset: true }),
  verified: z.boolean(),
  institution_id: z.uuid(),
  institution_name: z.string().min(1).max(200),
});
export const OperatorEmailDomainPage = z.strictObject({
  items: z.array(OperatorEmailDomain),
  next_cursor: z.string().nullable(),
});

/**
 * What a visitor pasted as "their invitation": a whole link (#/auth?invitation=…, ?invitation=… or the
 * older #invitation=…) or the bare code. Returns the code, or '' when there is none or it is too long.
 */
export function invitationToken(typed: string) {
  const text = typed.trim();
  const fromLink = text.match(/[?&#/]invitation=([^&#\s]+)/);
  let token = fromLink ? fromLink[1]! : text;
  if (fromLink) {
    try { token = decodeURIComponent(token); } catch { return ''; }
  }
  return token.length > 0 && token.length <= 256 && !/\s/.test(token) ? token : '';
}

/** The part after @, lowercased; '' when the text is not an address. */
export function emailHost(email: string) {
  const at = email.lastIndexOf('@');
  return at > 0 && at < email.length - 1 ? email.slice(at + 1).trim().toLowerCase() : '';
}
/** True when the address is at the domain itself or a dot-separated subdomain (the 0008 database check). */
export function emailAtDomain(email: string, domain: string) {
  const host = emailHost(email);
  return !!host && !!domain && (host === domain || host.endsWith(`.${domain}`));
}
// The server always refuses public webmail domains; this short list only explains the commonest
// ones before a request is sent. The server stays the authority.
const webmail = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'proton.me', 'protonmail.com', 'aol.com', 'yandex.com', 'mail.com']);
export const isWebmail = (domain: string) => webmail.has(domain);

/** A URL-safe institution slug suggested from a domain or name; the operator can edit it. */
export function suggestSlug(text: string) {
  const first = text.toLowerCase().split('.')[0] ?? '';
  const slug = (text.includes('.') && !text.includes(' ') ? first : text.toLowerCase())
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return slug;
}

/** A localised line for a failed management request. Server messages are never echoed. */
export function problemKey(error: unknown): StringKey {
  if (!(error instanceof RequestError)) return 'problemGeneric';
  if (error.code === 'rate_limited' || error.status === 429) return 'problemRateLimited';
  if (error.status === 0) return 'problemConnection';
  if (error.code === 'unauthenticated' || error.status === 401) return 'problemSignIn';
  if (error.code === 'forbidden' || error.status === 403) return 'problemForbidden';
  if (error.code === 'not_found' || error.status === 404) return 'problemNotFound';
  if (error.code === 'conflict' || error.status === 409) return 'problemConflict';
  if (error.code === 'invalid_request' || error.status === 400) return 'problemInvalid';
  return error.status >= 500 ? 'problemUnavailable' : 'problemGeneric';
}
