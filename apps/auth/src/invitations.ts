import { DomainCheck, DomainJoin, DomainMatch, InvitationCheck, InvitationRedeem, InvitationValid, Membership } from '@noti/contracts';
import { z } from 'zod';

export class InvitationError extends Error {
  constructor(readonly unavailable: boolean, readonly status = 0) { super(unavailable ? 'Invitation service unavailable' : 'Invitation invalid'); }
}
// intent: the only client of the product API's internal invitation, domain and membership endpoints.
// status: implemented | next: coordinator verifies against the integrated Rust API | confidence: high
export class Invitations {
  constructor(private readonly secret: string, private readonly apiUrl: string, private readonly fetcher: typeof fetch = fetch) {}
  private async call(path: 'invitations/check' | 'invitations/redeem' | 'domains/check' | 'memberships/domain-join', body: unknown) {
    try {
      const response = await this.fetcher(`${this.apiUrl}/internal/${path}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000),
        headers: { authorization: `Bearer ${this.secret}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new InvitationError(response.status >= 500, response.status);
      }
      if (!response.body) throw new InvitationError(true);
      const reader = response.body.getReader();
      let text = ''; let size = 0; const decoder = new TextDecoder();
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 4096) throw new InvitationError(true);
          text += decoder.decode(part.value, { stream: true });
        }
      } finally { await reader.cancel(); }
      return JSON.parse(text + decoder.decode()) as unknown;
    } catch (error) {
      if (error instanceof InvitationError) throw error;
      throw new InvitationError(true);
    }
  }
  async check(token: string, email: string) {
    const body = InvitationCheck.parse({ token, email: email.toLowerCase() });
    try { InvitationValid.parse(await this.call('invitations/check', body)); }
    catch (error) { if (error instanceof InvitationError) throw error; throw new InvitationError(true); }
  }
  async redeem(input: z.infer<typeof InvitationRedeem>) {
    const body = InvitationRedeem.parse(input);
    try { return Membership.parse(await this.call('invitations/redeem', body)); }
    catch (error) { if (error instanceof InvitationError) throw error; throw new InvitationError(true); }
  }
  /** The institution owning the address's verified domain, or null when none does (the API answers 403). */
  async domainMatch(email: string) {
    const body = DomainCheck.safeParse({ email });
    return body.success ? this.optional('domains/check', body.data, DomainMatch) : null;
  }
  /** Joins a verified identity as a student; null when the API refuses (no domain, revoked or deleted identity). */
  async domainJoin(input: z.infer<typeof DomainJoin>) {
    return this.optional('memberships/domain-join', DomainJoin.parse(input), Membership);
  }
  private async optional<T extends z.ZodType>(path: 'domains/check' | 'memberships/domain-join', body: unknown, schema: T): Promise<z.infer<T> | null> {
    try { return schema.parse(await this.call(path, body)); }
    catch (error) {
      if (error instanceof InvitationError && error.status === 403) return null;
      throw error instanceof InvitationError && error.unavailable ? error : new InvitationError(true);
    }
  }
}

export const PendingInvitation = z.strictObject({ token: z.string().min(1).max(256), expiresAt: z.number().int().positive() });
export function invitationHeader(headers: Headers | undefined) {
  const raw = headers?.get('x-noti-invitation');
  if (raw === null || raw === undefined) return undefined;
  return z.string().min(1).max(256).parse(raw);
}
