import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { AsyncLocalStorage } from 'node:async_hooks';
import { addOAuthServerContext, APIError, createAuthMiddleware, getOAuthState } from 'better-auth/api';
import type { Config } from './config.js';
import { MAIL_WAIT_MS, type Mailer } from './mail.js';
import { InvitationError, Invitations, invitationHeader, PendingInvitation } from './invitations.js';
import { csrf, digest, equalSecret } from './security.js';
import { Accounts } from './accounts.js';
import { identityPlugins } from './schema.js';

type VerificationStore = {
  createVerificationValue(value: { identifier: string; value: string; expiresAt: Date }): Promise<unknown>;
  consumeVerificationValue(identifier: string): Promise<unknown>;
  updateUser(userId: string, data: { emailVerified: boolean }): Promise<unknown>;
};
// Per-request state shared with the service: mail failure, and the address a domain check admitted.
type Delivery = { failed: boolean; domainEmail?: string };
// Stable code the sign-up screen can show; the API's refusal does not say whether the address or the token was wrong.
const INVITATION_INVALID = 'INVITATION_INVALID', DOMAIN_NOT_ELIGIBLE = 'DOMAIN_NOT_ELIGIBLE';
export const enumerationPaths = new Set(['/request-password-reset', '/send-verification-email']);
export const recoveryMessage = { status: true, message: 'If this account is eligible, the request is processed. Email delivery is not confirmed.' };

// Owner decision 2026-11-18: only while mail is not configured, an operator-delivered invitation that
// matches the sign-up email is the proof of that email. Configured mail always uses normal verification.
export function inviteVerifiesEmail(config: Config, mail: Mailer) {
  return config.env.AUTH_INVITE_VERIFIES_EMAIL === 'true' && !mail.enabled;
}
function forbidden() { return new APIError('FORBIDDEN', { message: 'Invitation or identity invalid' }); }
function invitationInvalid() { return new APIError('FORBIDDEN', { message: 'Invitation or identity invalid', code: INVITATION_INVALID }); }
export const domainNotEligibleCode = DOMAIN_NOT_ELIGIBLE;
function unavailable() { return new APIError('SERVICE_UNAVAILABLE', { message: 'Email unavailable' }); }
async function checkInvitation(invitations: Invitations, token: string | undefined, email: string) {
  if (!token) throw invitationInvalid();
  try { await invitations.check(token, email); }
  catch (error) {
    if (error instanceof InvitationError && error.unavailable) throw new APIError('SERVICE_UNAVAILABLE', { message: 'Invitation service unavailable' });
    throw invitationInvalid();
  }
}
// REGISTRATION_MODE=institution_domains: an address at a verified institution domain may sign up without an invitation.
async function checkDomain(invitations: Invitations, email: string, delivery: AsyncLocalStorage<Delivery>) {
  try {
    if (!await invitations.domainMatch(email)) throw new APIError('FORBIDDEN', { message: 'Registration unavailable', code: DOMAIN_NOT_ELIGIBLE });
  } catch (error) {
    if (error instanceof APIError) throw error;
    throw new APIError('SERVICE_UNAVAILABLE', { message: 'Registration service unavailable' });
  }
  const state = delivery.getStore();
  if (state) state.domainEmail = email;
}

// intent: keep identity in Better Auth and product grants in Rust, with request-local OAuth state;
// invitation-verified password sign-up without mail and passkeys for existing verified users.
// status: implemented; next: isolated PostgreSQL and real provider rehearsal by coordinator | confidence: high
export function authOptions(config: Config, database: BetterAuthOptions['database'], mail: Mailer,
  invitations: Invitations, verificationStore: () => Promise<VerificationStore>,
  delivery: AsyncLocalStorage<Delivery>, accounts: Accounts): BetterAuthOptions {
  const origin = config.env.APP_ORIGIN;
  const invitationVerifies = inviteVerifiesEmail(config, mail);
  const domainSignups = config.env.REGISTRATION_MODE === 'institution_domains';
  return {
    appName: 'noti.school', baseURL: origin, basePath: '/api/auth', secret: config.env.BETTER_AUTH_SECRET!,
    database, trustedOrigins: [origin], plugins: identityPlugins(origin),
    logger: { disabled: true },
    telemetry: { enabled: false },
    onAPIError: { errorURL: `${origin}/#/auth/error` },
    advanced: {
      disableOriginCheck: false, disableCSRFCheck: false,
      useSecureCookies: config.env.NODE_ENV === 'production',
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' },
      crossSubDomainCookies: { enabled: false },
      ipAddress: { ipAddressHeaders: ['x-noti-peer-ip'] },
    },
    // createService enforces bounded account/admission + per-route limits. Better Auth's
    // peer-IP limiter would pool all tunnel users behind the same loopback address.
    rateLimit: { enabled: false },
    session: { cookieCache: { enabled: false }, expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 },
    account: { accountLinking: { enabled: false }, storeStateStrategy: 'database', skipStateCookieCheck: false,
      storeAccountCookie: false, encryptOAuthTokens: true },
    user: { changeEmail: { enabled: false }, deleteUser: {
      enabled: true, deleteTokenExpiresIn: 1800,
      sendDeleteAccountVerification: async ({ user, token }) => {
        // A mail scanner must not delete an account by following a link; the UI confirms via POST.
        // The signed-in user waits for this one (it reports failure), bounded like invitations.
        try { await mail.send({ to: user.email, url: `${origin}/#/auth?delete_token=${encodeURIComponent(token)}`, kind: 'deletion' }, MAIL_WAIT_MS); }
        catch { const state = delivery.getStore(); if (state) state.failed = true; throw unavailable(); }
      },
      beforeDelete: async user => {
        if (!user.emailVerified) throw forbidden();
        try { await accounts.delete(user.id); }
        catch { throw new APIError('SERVICE_UNAVAILABLE', { message: 'Account cleanup unavailable; request a new confirmation to retry' }); }
      },
    } },
    emailAndPassword: {
      enabled: true, requireEmailVerification: true, autoSignIn: false,
      minPasswordLength: 12, maxPasswordLength: 128, revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 1800,
      // Reset mail goes out in the background: the response (padded to the enumeration floor) never waits on
      // SMTP, so a slow provider cannot push it past the floor and reveal that the account exists. A failure is
      // logged without the address and counts for the breaker; a spent allowance stays silent (council 16 Dec 2026).
      sendResetPassword: async ({ user, token }) => {
        mail.sendLater({ to: user.email, url: `${origin}/#/auth?token=${encodeURIComponent(token)}`, kind: 'reset' });
      },
    },
    emailVerification: {
      sendOnSignUp: true, sendOnSignIn: false, autoSignInAfterVerification: false, expiresIn: 1800,
      sendVerificationEmail: async ({ user, url, token }) => {
        // Better Auth calls this on every sign-up; an invitation-verified account has nothing to confirm.
        if (invitationVerifies && user.emailVerified) return;
        try {
          await (await verificationStore()).createVerificationValue({
            identifier: `noti-email:${digest(token)}`, value: user.id, expiresAt: new Date(Date.now() + 1800_000),
          });
        } catch {
          const state = delivery.getStore();
          if (state) state.failed = true;
          throw unavailable();
        }
        // In the background, like reset mail: a new address and an existing one now answer alike even while SMTP
        // fails (code review M6). A spent allowance stays silent; an open breaker is refused before sign-up.
        mail.sendLater({ to: user.email, url, kind: 'verification' });
      },
      // intent: a domain-eligible identity becomes a student only once its email is proven. The join is part of
      // verification: if the API is unavailable the address is un-verified again so the link can be requested anew.
      // status: implemented | next: coordinator exercises it against the integrated API | confidence: medium
      afterEmailVerification: async user => {
        if (!domainSignups) return;
        try { await invitations.domainJoin({ user_id: user.id, email: user.email.trim().toLowerCase(), email_verified: true }); }
        catch (error) {
          if (!(error instanceof InvitationError)) throw error;
          await (await verificationStore()).updateUser(user.id, { emailVerified: false });
          throw unavailable();
        }
      },
    },
    socialProviders: config.configured.google ? { google: {
      clientId: config.env.GOOGLE_CLIENT_ID!, clientSecret: config.env.GOOGLE_CLIENT_SECRET!,
      scope: ['openid', 'email', 'profile'], disableIdTokenSignIn: true,
      redirectURI: `${origin}/api/auth/callback/google`,
    } } : {},
    hooks: {
      before: createAuthMiddleware(async ctx => {
        const path = ctx.path ?? '';
        if (ctx.request?.method === 'POST' && !path.startsWith('/callback/') && !csrf(ctx.headers ?? new Headers(), origin)) {
          throw new APIError('FORBIDDEN', { message: 'Origin invalid' });
        }
        // The only invitation input is a bounded header on a same-origin request. No roles are accepted.
        if (['/sign-up/email', '/sign-in/social'].includes(path)) {
          if (ctx.body && ['role', 'institution_id', 'emailVerified', 'user_id', 'additionalData'].some(k => k in ctx.body)) throw forbidden();
        }
        if (path === '/passkey/verify-registration' && ctx.body && 'createSession' in ctx.body) throw forbidden();
        const invitation = path === '/sign-up/email' ? invitationHeader(ctx.headers) : undefined;
        const byDomain = path === '/sign-up/email' && invitation === undefined && domainSignups;
        if ((path === '/sign-up/email' && (byDomain || !invitationVerifies)) || path === '/delete-user' || enumerationPaths.has(path)) {
          if (!mail.enabled || mail.failed) throw unavailable();
        }
        if (path === '/sign-up/email') {
          const email = String(ctx.body?.email ?? '');
          if (byDomain) await checkDomain(invitations, email.trim().toLowerCase(), delivery);
          else await checkInvitation(invitations, invitation, email);
        }
        if (path === '/sign-in/social') {
          if (!config.configured.google) throw new APIError('SERVICE_UNAVAILABLE', { message: 'Google unavailable' });
          if (ctx.body?.provider !== 'google' || ctx.body?.idToken || ctx.body?.scopes || ctx.body?.loginHint) throw forbidden();
          const token = invitationHeader(ctx.headers);
          if (token) await addOAuthServerContext({ invitation: { token, expiresAt: Date.now() + 300_000 } });
        }
        if (path.startsWith('/callback/')) {
          if (!config.configured.google || ctx.params?.id !== 'google') throw forbidden();
          const state = ctx.query?.state ?? ctx.body?.state;
          if (typeof state !== 'string' || state.length > 256) throw forbidden();
          const cookie = ctx.context.createAuthCookie('state');
          const browserState = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
          if (!browserState || !equalSecret(browserState, state)) throw forbidden();
          // Consume a separate core-table marker atomically before Better Auth reads/deletes OAuth state.
          if (!await ctx.context.internalAdapter.consumeVerificationValue(`noti-oauth:${digest(state)}`)) throw forbidden();
        }
        if (path === '/verify-email') {
          const token = ctx.query?.token;
          if (typeof token !== 'string' || !await ctx.context.internalAdapter.consumeVerificationValue(`noti-email:${digest(token)}`)) {
            throw new APIError('UNAUTHORIZED', { message: 'Verification invalid or expired' });
          }
        }
      }),
      after: createAuthMiddleware(async ctx => {
        // Better Auth deliberately catches mail callback exceptions; restore truthful signup failure.
        if (['/sign-up/email', '/delete-user'].includes(ctx.path ?? '') && (delivery.getStore()?.failed || mail.failed)) throw unavailable();
        if (ctx.path === '/sign-in/social') {
          const result = ctx.context.returned as { url?: unknown } | undefined;
          if (typeof result?.url === 'string') {
            const state = new URL(result.url).searchParams.get('state');
            if (state) await ctx.context.internalAdapter.createVerificationValue({
              identifier: `noti-oauth:${digest(state)}`, value: 'pending', expiresAt: new Date(Date.now() + 300_000),
            });
          }
        }
      }),
    },
    databaseHooks: {
      user: { create: { before: async (user, ctx) => {
        let token: string | undefined;
        if (ctx?.path === '/sign-up/email') token = invitationHeader(ctx.headers);
        else if (ctx?.path?.startsWith('/callback/') && ctx.params?.id === 'google') {
          const pending = PendingInvitation.safeParse((await getOAuthState())?.serverContext?.invitation);
          if (!pending.success || pending.data.expiresAt <= Date.now() || user.emailVerified !== true) throw forbidden();
          token = pending.data.token;
        }
        // A domain-admitted sign-up carries no token; only the address its own domain check approved may proceed.
        if (ctx?.path === '/sign-up/email' && token === undefined && domainSignups
          && delivery.getStore()?.domainEmail === user.email.trim().toLowerCase() && user.emailVerified !== true) return { data: user };
        await checkInvitation(invitations, token, user.email);
        if (ctx?.path === '/sign-up/email' && invitationVerifies) return { data: { ...user, emailVerified: true } };
        return { data: user };
      } } },
    },
  };
}

export function createIdentity(config: Config, database: BetterAuthOptions['database'], mail: Mailer, invitations: Invitations,
  accounts = new Accounts(config.env.INTERNAL_AUTH_SECRET!, config.env.API_INTERNAL_URL)) {
  const delivery = new AsyncLocalStorage<Delivery>();
  const auth = betterAuth(authOptions(config, database, mail, invitations, async (): Promise<VerificationStore> => (await auth.$context).internalAdapter, delivery, accounts));
  const handler = auth.handler;
  auth.handler = request => delivery.run({ failed: false }, () => handler(request));
  return auth;
}
export type Identity = ReturnType<typeof createIdentity>;

// Existing identities only, by id and/or lowercase email; no sessions, passwords or tokens ever leave this function.
export async function lookupUsers(auth: Identity, input: { user_ids: string[]; emails: string[] }) {
  const { adapter } = await auth.$context;
  const found = new Map<string, { user_id: string; email: string; name: string | null }>();
  for (const [field, values] of [['id', input.user_ids], ['email', input.emails]] as const) {
    if (!values.length) continue;
    const rows = await adapter.findMany<{ id: string; email: string; name?: string | null }>({ model: 'user', where: [{ field, operator: 'in', value: values }], limit: 200 });
    for (const row of rows) found.set(row.id, { user_id: row.id, email: row.email, name: row.name ? row.name.slice(0, 200) : null });
  }
  return { users: [...found.values()] };
}
