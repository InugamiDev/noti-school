import { createEffect, createMemo, createSignal, createUniqueId, on, Show, For, Match, Switch, onCleanup, type JSX } from 'solid-js';
import { ArrowLeft, Building2, ChevronDown, Circle, CircleAlert, CircleCheck, Eye, EyeOff, Fingerprint, KeyRound, Lock, LogOut, MailCheck, Settings2, ShieldCheck, Trash2, UserRound, MessageCircleQuestion } from 'lucide-solid';
import { z } from 'zod';
import type { Schemas } from '@noti/contracts';
import { request, get, post, RequestError, takeAuthCallback } from './api';
import { invitationToken, saasEndpoint } from './saas';
import { passkeyAutofillSupported, passkeySupported, PasskeyError, signInWithPasskey, stopPasskeyAutofill } from './passkey';
import Passkeys, { serviceProblem, type Notice } from './Passkeys';
import { enter } from './ui/motion';
import { Loader } from './ui/Loader';
import type { Lang } from './ui/format';
import { fill, t, type StringKey } from './ui/i18n';
import './ui/account.css';

// intent: the account page. Signed out it is one card whose content follows what the server
// reports: the sign-in methods that are available, and how accounts are made (capabilities.registration).
//  - An invitation link is previewed first (POST /api/v1/invitations/preview). The invitee sees who
//    invited them and their own address, locked; they only choose a password. When an account
//    already exists for that address the same screen asks them to sign in, and the invitation is
//    added after sign-in. An unknown, expired, revoked or used link says so and how to get another.
//  - With registration "institution_domains" a "Create account" tab lets a student sign up with a
//    university address: eligibility is checked first, then the page waits on "Check your inbox".
//  - Signed in, an invitation is one confirm card. No raw token field exists anywhere; a pasted
//    invitation link goes through the same preview.
// The pilot is password-only (owner decision, 19 Nov 2026): with the passkey capability off, no
// passkey button, divider, autofill request, account section or offer exists.
// status: done | next: rehearse against the real auth worker and Rust preview/eligibility routes
// (mail on and off), and with real authenticators
// confidence: medium (flows verified against route mocks and the synthetic demo server only)
const nativeSuccess = z.union([
  z.object({ status: z.literal(true) }),
  z.object({ success: z.literal(true) }),
  z.object({ user: z.object({ id: z.string() }) }),
  z.object({ url: z.url(), redirect: z.boolean().optional() }),
]);
type Mode = 'signIn' | 'create' | 'invite' | 'inbox' | 'verify' | 'reset' | 'account';
type Preview = z.infer<typeof Schemas.InvitationPreview>;
// The identity service's password length bounds, as the field's native limits.
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;

// Every session change remounts this view (App keys it on the access scope), so what has to
// outlive a sign-in is kept here: in memory only, never in storage. The outcome line, the email
// prefill and the passkey offer are dropped when the visitor leaves the account page; an invitation
// and what the server said about it stay for the tab until it is accepted, set aside or replaced.
const [notice, setNotice] = createSignal<Notice>();
const [passkeyOffer, setPasskeyOffer] = createSignal(false);
const [invitation, setInvitation] = createSignal('');
const [knownEmail, setKnownEmail] = createSignal('');
type Held = { token: string; status: 'loading' | 'ready' | 'invalid' | 'unknown'; preview?: Preview };
const [held, setHeld] = createSignal<Held>();
// The address a self sign-up is waiting on, for "Check your inbox".
const [awaiting, setAwaiting] = createSignal<{ email: string; institution: string | null }>();

/** Keeps the invitation for this tab and asks the server what its holder may see. One read per token. */
function holdInvitation(token: string) {
  setInvitation(token);
  if (!token) return void setHeld(undefined);
  if (held()?.token === token) return;
  setHeld({ token, status: 'loading' });
  const current = () => held()?.token === token;
  post(saasEndpoint('/api/v1/invitations/preview'), 'InvitationPreview', { token }).then(
    (preview) => { if (current()) setHeld({ token, status: 'ready', preview }); },
    (error: unknown) => {
      if (!current()) return;
      // 404 is the server's one answer for unknown, expired, revoked and redeemed. Any other failure
      // says nothing about the invitation, so the typed-email form stays available.
      const gone = error instanceof RequestError && (error.status === 404 || error.code === 'not_found');
      setHeld({ token, status: gone ? 'invalid' : 'unknown' });
    },
  );
}

const problem = (key: StringKey): Notice => ({ key, tone: 'problem' });
const done = (key: StringKey): Notice => ({ key, tone: 'done' });
const generalProblem = (error: unknown) => problem(serviceProblem(error) ?? 'authErrGeneric');
function signInProblem(error: unknown) {
  const service = serviceProblem(error);
  if (service || !(error instanceof RequestError)) return problem(service ?? 'authErrGeneric');
  if (error.status === 401) return problem('authErrSignIn');
  if (error.status === 403) return problem('authErrNotVerified');
  return problem(error.status === 400 || error.status === 422 ? 'authErrForm' : 'authErrGeneric');
}
function signUpProblem(error: unknown) {
  const service = serviceProblem(error);
  if (service) return problem(service);
  return problem(error instanceof RequestError && error.status === 403 ? 'authErrInvitation' : 'authErrSignUp');
}
// A refused self sign-up stays generic: it never says whether the address or its domain is known.
const studentProblem = (error: unknown) => problem(serviceProblem(error) ?? 'authErrSignUp');
function redeemProblem(error: unknown) {
  const service = serviceProblem(error);
  if (service || !(error instanceof RequestError)) return problem(service ?? 'authErrGeneric');
  return problem(error.status === 401 ? 'authErrSession' : 'authErrInvitation');
}
function passkeyProblem(error: unknown): Notice {
  // A dismissed prompt is the visitor's choice: say so calmly and leave the other methods in place.
  if (error instanceof PasskeyError)
    return error.reason === 'cancelled' ? { key: 'authPasskeySignInCancelled', tone: 'calm' } : problem('authPasskeyRefused');
  const service = serviceProblem(error);
  if (service || !(error instanceof RequestError)) return problem(service ?? 'authErrGeneric');
  return problem([400, 401, 404].includes(error.status) ? 'authPasskeyUnknown' : 'authErrGeneric');
}
// Problems that are about what was typed into a field; the field is marked invalid while one shows.
const fieldProblems: Partial<Record<StringKey, 'credentials' | 'email' | 'link'>> = {
  authErrSignIn: 'credentials',
  authErrForm: 'credentials',
  authErrInvitation: 'email',
  authErrSignUp: 'email',
  authInvitationLinkInvalid: 'link',
};

export default function Auth(props: {
  callback?: ReturnType<typeof takeAuthCallback> | undefined;
  capabilities: z.infer<typeof Schemas.Capabilities> | undefined;
  /** Capabilities are being read for the first time; nothing is known yet. */
  checking?: boolean;
  authenticated: boolean;
  lang: Lang;
  setLang: (lang: Lang) => void;
  /** Re-reads the session and capabilities; resolves once the session is known. */
  refresh: () => Promise<void> | void;
  signedOut: () => void;
  deletionSpent: () => void;
  /** The invitation from the link now lives in this module's memory; the callback copy can go. */
  invitationTaken?: () => void;
  // Supplied by App once the session is known; the identity card degrades when it is absent.
  account?: {
    /** The signed-in address. Never the internal user id. */
    email: string | null;
    operator: boolean;
    memberships: { id: string; institution: string; role: 'student' | 'admin'; school: boolean }[];
  } | undefined;
  /** A redeemed invitation selects the new institution so the next question goes to it. */
  joined?: (institutionId: string) => void;
  /** Selects the institution an administrator is about to manage. */
  manage?: (institutionId: string) => void;
  /** A question draft is waiting in this tab; only then does the page say it is kept. */
  draftWaiting?: boolean;
}) {
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    stopPasskeyAutofill();
    if (location.hash.startsWith('#/auth')) return;
    setNotice(undefined);
    setPasskeyOffer(false);
    setKnownEmail('');
    setAwaiting(undefined);
  });
  const label = (key: StringKey) => t(props.lang, key);
  const callback = props.callback ?? takeAuthCallback(location.href);
  // #/auth?mode=create opens "Create account" directly (linked from the home page's sign-in card).
  const askedCreate = new URLSearchParams(location.hash.split('?')[1] ?? '').get('mode') === 'create';
  window.history.replaceState(null, '', callback.clean);
  const [resetToken, setResetToken] = createSignal(callback.token);
  const [deleteToken, setDeleteToken] = createSignal(callback.deletion);
  // A consumed or attempted token must not reappear when this view remounts.
  const spendDeletion = () => { setDeleteToken(''); props.deletionSpent(); };
  if (callback.invitation) {
    holdInvitation(callback.invitation);
    props.invitationTaken?.();
  }
  if (callback.error) setNotice(problem('authMsgCallbackError'));
  const [googleInvitation, setGoogleInvitation] = createSignal(invitation());
  // Signed-in visitors see their account; an invitation link opens its own screen; everyone else signs in.
  const [mode, setMode] = createSignal<Mode>(
    resetToken() ? 'reset' : props.authenticated ? 'account' : invitation() || askedCreate ? 'create' : awaiting() ? 'inbox' : 'signIn',
  );
  const [busy, setBusy] = createSignal(false);
  const go = (next: Mode) => {
    setMode(next);
    setNotice(undefined);
  };
  // Follow account changes without clearing the result message.
  createEffect(on(() => props.authenticated, (signedIn) => {
    if (signedIn && mode() !== 'reset') setMode('account');
    if (!signedIn && mode() === 'account') setMode(invitation() ? 'create' : 'signIn');
  }, { defer: true }));

  // Each option follows the capability the server reports for it; an option that is not available is not shown.
  const ready = (name: 'identity' | 'google' | 'email' | 'password' | 'passkey') =>
    props.capabilities?.[name].state === 'available';
  const identityReady = () => ready('identity');
  const emailReady = () => identityReady() && ready('email');
  const canPassword = () => identityReady() && ready('password');
  const canGoogle = () => identityReady() && ready('google');
  // Without WebAuthn or its JSON helpers the passkey button simply is not there.
  const browserPasskeys = passkeySupported();
  const canPasskey = () => identityReady() && ready('passkey') && browserPasskeys;
  // Students can make their own account only when the server says so and can send the confirmation link.
  const selfSignUp = () => props.capabilities?.registration === 'institution_domains' && canPassword() && emailReady();
  const preview = () => (invitation() && held()?.status === 'ready' ? held()!.preview : undefined);
  const inviteStatus = () => (invitation() ? held()?.status ?? 'loading' : undefined);
  // The invited address already has an account: the invitation is accepted by signing in to it.
  const acceptBySignIn = () => !!preview()?.account_exists;
  // The form on screen. A mode whose capability is gone falls back to sign-in.
  const shown = (): Mode => {
    const wanted = mode();
    if (props.authenticated) return wanted === 'reset' ? 'reset' : 'account';
    if (wanted === 'reset') return resetToken() || emailReady() ? 'reset' : 'signIn';
    if (wanted === 'verify') return canPassword() && emailReady() ? 'verify' : 'signIn';
    if (wanted === 'inbox') return awaiting() && canPassword() ? 'inbox' : 'signIn';
    if (wanted === 'invite') return canPassword() ? 'invite' : 'signIn';
    if (wanted === 'create') {
      if (!canPassword()) return 'signIn';
      if (invitation()) return acceptBySignIn() ? 'signIn' : 'create';
      return selfSignUp() ? 'create' : 'invite';
    }
    return 'signIn';
  };
  // What "create" means right now: an invitation being read, refused, with its address locked or
  // typed (older invitations store no address), or a student signing up with a university address.
  const creating = (): 'checking' | 'invalid' | 'locked' | 'typed' | 'student' | undefined => {
    if (shown() !== 'create') return undefined;
    const status = inviteStatus();
    if (!status) return 'student';
    if (status === 'loading') return 'checking';
    if (status === 'invalid') return 'invalid';
    return preview()?.email ? 'locked' : 'typed';
  };
  const signInScreen = () => shown() === 'signIn';
  const formShown = () => {
    const current = shown();
    if (current === 'account' || current === 'inbox') return false;
    if (current === 'signIn') return canPassword();
    return current !== 'create' || !['checking', 'invalid'].includes(creating()!);
  };
  // Sign in and Create account are two tabs when students can sign up themselves and no invitation is in hand.
  const tabs = () => selfSignUp() && !invitation() && (shown() === 'signIn' || creating() === 'student');
  // The invitation stays visible while it is being accepted, on the create form and on sign-in alike.
  const chip = () => !!invitation() && formShown() && (shown() === 'create' || shown() === 'signIn') && inviteStatus() !== 'invalid';
  const lockedEmail = createMemo(() => (chip() ? preview()?.email ?? '' : ''));
  const roleWords = (role: Preview['role']) => label(role === 'admin' ? 'authAsAdmin' : 'authAsStudent');
  const heading = (): StringKey => {
    const current = shown();
    if (current === 'signIn') return invitation() && acceptBySignIn() ? 'authModeSignInAccept' : 'authModeSignIn';
    if (current === 'create') return creating() === 'student' ? 'authModeCreate' : 'authModeAccept';
    if (current === 'invite') return 'authModeCreate';
    if (current === 'verify') return 'authModeVerify';
    return 'authModeReset';
  };
  const introLine = (): StringKey => {
    const current = shown();
    if (current === 'signIn') return invitation() && acceptBySignIn() ? 'authIntroSignInAccept' : 'authIntroSignIn';
    if (current === 'create') return creating() === 'student' ? 'authIntroStudent' : creating() === 'locked' ? 'authIntroCreateLocked' : 'authIntroCreateInvited';
    if (current === 'invite') return 'authIntroCreate';
    return current === 'verify' ? 'authIntroVerify' : resetToken() ? 'authIntroResetToken' : 'authIntroReset';
  };
  const icon = (): JSX.Element => (shown() === 'verify' ? <MailCheck size={18} /> : shown() === 'reset' ? <ShieldCheck size={18} /> : <KeyRound size={18} />);
  const headingId = createUniqueId();
  const emailHintId = createUniqueId();
  const alertId = createUniqueId();
  const tabsId = createUniqueId();
  // What the fields start with. Memos, because a field's value is written again every time its
  // expression re-runs: without them a re-read of the session or capabilities (the tab regaining
  // focus) would write the same prefill over whatever the visitor has typed.
  const emailPrefill = createMemo(() => lockedEmail() || (shown() === 'signIn' ? knownEmail() : ''));
  const tokenPrefill = createMemo(() => (shown() === 'reset' ? resetToken() : ''));
  let emailField: HTMLInputElement | undefined;
  let linkField: HTMLInputElement | undefined;
  let secretField: HTMLInputElement | undefined;
  /** Focus moves after the frame, once the route's own heading focus and any re-render have settled. */
  const focusSoon = (field: () => HTMLInputElement | undefined) => {
    const frame = requestAnimationFrame(() => { if (!disposed) field()?.focus({ preventScroll: true }); });
    onCleanup(() => cancelAnimationFrame(frame));
  };
  // Each screen starts in its first empty field. The memo makes this fire on entering the screen
  // only, never when capabilities are merely re-read.
  const firstField = createMemo(() => {
    if (!formShown()) return undefined;
    if (shown() === 'invite') return 'link';
    if (shown() === 'signIn') return invitation() && lockedEmail() ? 'secret' : undefined;
    if (shown() !== 'create') return undefined;
    // A student arrives here through the tabs, where focus belongs to the tab that was chosen.
    return creating() === 'locked' ? 'secret' : creating() === 'typed' ? 'email' : undefined;
  });
  createEffect(on(firstField, (field) => {
    if (field) focusSoon(() => (field === 'link' ? linkField : field === 'secret' ? secretField : emailField));
  }));
  const otherInvitation = () => {
    holdInvitation('');
    go('invite');
  };
  let panel: HTMLDivElement | undefined;
  createEffect(on(shown, () => enter(panel, { opacity: [0, 1], y: [10, 0] }, { duration: 0.34 }), { defer: true }));

  let alertLine: HTMLParagraphElement | undefined;
  let statusLine: HTMLParagraphElement | undefined;
  const failed = () => (notice()?.tone === 'problem' ? notice() : undefined);
  const invalidField = () => {
    const current = failed();
    return current ? fieldProblems[current.key] : undefined;
  };
  /** Typing into a field that was marked invalid clears the mark and its message. */
  const amend = (field: 'credentials' | 'email' | 'link') => {
    const marked = invalidField();
    if (marked === field || (marked === 'credentials' && field === 'email')) setNotice(undefined);
  };
  /** A re-rendered list drops focus to the page; land it on the outcome instead. */
  const report = (next: Notice | undefined) => {
    setNotice(next);
    if (next) queueMicrotask(() => { if (!disposed && document.activeElement === document.body) (alertLine ?? statusLine)?.focus(); });
  };
  /** One account action at a time. The work announces its own success; a failure is announced here. */
  async function run(work: () => Promise<void>, failure: (error: unknown) => Notice) {
    if (busy()) return;
    setBusy(true);
    setNotice(undefined);
    try {
      await work();
    } catch (error) {
      if (!disposed) setNotice(failure(error));
    } finally {
      if (!disposed) setBusy(false);
    }
  }
  const call = (path: string, body: unknown, schema: z.ZodType<unknown> = nativeSuccess, invitationToken = '') =>
    request(`/api/auth/${path}`, schema, {
      method: 'POST',
      body: JSON.stringify(body),
      ...(invitationToken ? { headers: { 'X-Noti-Invitation': invitationToken } } : {}),
    });
  const callbackURL = () => location.origin + '/#/auth';
  // intent: the verification link opens a new tab without the in-memory invitation; carrying the token
  // in the link (mailed to the invited address only) lets that tab add the institution once signed in.
  // status: done | confidence: high (found by the live QA run 2026-12-01: verified invitees joined nothing)
  const verifyCallbackURL = (token: string) => token ? `${callbackURL().replace('#/auth', '#/auth?invitation=')}${encodeURIComponent(token)}` : callbackURL();
  const refreshed = async () => {
    try { await props.refresh(); } catch { /* The session read reports its own failure. */ }
  };
  /**
   * A session now exists. Add an invitation that is waiting, as the confirm card would, then let the
   * app read the session. The outcome is stored first: the session change remounts this view.
   */
  async function entered(outcome: { plain: StringKey; redeemed: StringKey; unredeemed: StringKey }) {
    const token = inviteStatus() === 'invalid' ? '' : invitation();
    let next = done(outcome.plain);
    let institution = '';
    if (token) {
      try {
        institution = (await post('/api/auth/invitations/redeem', 'Membership', { token })).institution_id;
        next = done(outcome.redeemed);
      } catch {
        // The invitation stays in memory, so the confirm card on the account page can retry it.
        next = problem(outcome.unredeemed);
      }
    }
    if (disposed) return;
    if (institution) holdInvitation('');
    setKnownEmail('');
    setAwaiting(undefined);
    setNotice(next);
    await refreshed();
    if (institution) props.joined?.(institution);
  }
  const signedIn = { plain: 'authMsgSignedIn', redeemed: 'authMsgSignedInRedeemed', unredeemed: 'authMsgSignedInRedeemFailed' } as const;

  const signIn = (email: string, password: string) => run(async () => {
    await call('sign-in/email', { email, password });
    if (!disposed) await entered(signedIn);
  }, signInProblem);
  const signUp = (email: string, password: string, token: string) => run(async () => {
    // Better Auth requires a display name; the form asks only for what sign-in needs.
    await call('sign-up/email', { email, password, name: email.split('@')[0] || email, callbackURL: verifyCallbackURL(token) }, nativeSuccess, token);
    if (disposed) return;
    // The offer belongs to the passkey section, which exists only while passkeys are available.
    setPasskeyOffer(identityReady() && ready('passkey'));
    // The server either signs the new member in (the invitation verified the email) or wants the
    // email verified first. Only a readable session counts as signed in.
    const session = await get('/api/v1/me', 'Me').then(() => true, () => false);
    if (disposed) return;
    if (session) return entered({ plain: 'authMsgCreatedSignedIn', redeemed: 'authMsgCreatedSignedIn', unredeemed: 'authMsgCreatedRedeemFailed' });
    setKnownEmail(email);
    setMode('signIn');
    setNotice(done(emailReady() ? 'authMsgCreatedCheckEmail' : 'authMsgCreatedSignIn'));
  }, signUpProblem);

  // ---- University-email sign-up. The public eligibility endpoint answers only for verified school
  // domains; it is asked before the account request, once per address.
  type Verdict = { email: string; state: 'checking' | 'eligible' | 'not'; institution: string | null };
  const [verdict, setVerdict] = createSignal<Verdict>();
  // One request per address: leaving the field and pressing the button share the same check.
  let checking: { email: string; answer: Promise<Verdict> } | undefined;
  function eligibility(email: string): Promise<Verdict> {
    const known = verdict();
    if (known?.email === email && known.state !== 'checking') return Promise.resolve(known);
    if (checking?.email === email) return checking.answer;
    setVerdict({ email, state: 'checking', institution: null });
    const answer = post(saasEndpoint('/api/v1/registration/eligibility'), 'Eligibility', { email }).then(
      (reply) => {
        const next: Verdict = { email, state: reply.eligible ? 'eligible' : 'not', institution: reply.institution_name };
        if (!disposed && verdict()?.email === email) setVerdict(next);
        return next;
      },
      (error: unknown) => {
        if (!disposed && verdict()?.email === email) setVerdict(undefined);
        throw error;
      },
    ).finally(() => { if (checking?.email === email) checking = undefined; });
    checking = { email, answer };
    return answer;
  }
  const plausibleEmail = (value: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
  /** Leaving the address field checks it quietly, so the form can say which university it belongs to. */
  const checkTyped = (value: string) => {
    const email = value.trim().toLowerCase();
    if (creating() !== 'student' || !plausibleEmail(email)) return void setVerdict(undefined);
    void eligibility(email).catch(() => { /* Submitting reports a failed check. */ });
  };
  const signUpStudent = (typed: string, password: string) => run(async () => {
    const email = typed.toLowerCase();
    const answer = await eligibility(email);
    if (disposed) return;
    if (answer.state !== 'eligible') return void emailField?.focus();
    await call('sign-up/email', { email, password, name: email.split('@')[0] || email, callbackURL: callbackURL() });
    if (disposed) return;
    setPasskeyOffer(identityReady() && ready('passkey'));
    const session = await get('/api/v1/me', 'Me').then(() => true, () => false);
    if (disposed) return;
    if (session) return entered({ plain: 'authMsgCreatedJoined', redeemed: 'authMsgCreatedJoined', unredeemed: 'authMsgCreatedJoined' });
    setAwaiting({ email, institution: answer.institution });
    setVerdict(undefined);
    setMode('inbox');
  }, studentProblem);
  const useLink = (typed: string) => {
    const token = invitationToken(typed);
    if (!token) return void setNotice(problem('authInvitationLinkInvalid'));
    setNotice(undefined);
    holdInvitation(token);
    setMode('create');
  };

  const passkeySignIn = () => run(async () => {
    await signInWithPasskey();
    if (!disposed) await entered(signedIn);
  }, passkeyProblem);
  const redeem = (token: string) => run(async () => {
    const membership = await post('/api/auth/invitations/redeem', 'Membership', { token });
    if (disposed) return;
    holdInvitation('');
    setNotice(done('authMsgRedeemed'));
    await refreshed();
    props.joined?.(membership.institution_id);
  }, redeemProblem);
  const setAside = () => {
    holdInvitation('');
    report({ key: 'authMsgInviteDismissed', tone: 'calm' });
  };
  const signOut = () => run(async () => {
    await call('sign-out', {});
    if (disposed) return;
    setPasskeyOffer(false);
    setNotice(done('authMsgSignedOut'));
    props.signedOut();
    void props.refresh();
  }, generalProblem);
  const requested = (path: string, body: unknown, outcome: StringKey) => run(async () => {
    await call(path, body);
    if (disposed) return;
    if (path === 'reset-password') setResetToken('');
    setNotice(done(outcome));
    void props.refresh();
  }, generalProblem);
  const deleteAccount = () => {
    const confirming = !!deleteToken();
    return run(async () => {
      await call(
        'delete-user',
        confirming ? { token: deleteToken() } : { callbackURL: callbackURL() },
        z.object({ success: z.literal(true), message: z.literal(confirming ? 'User deleted' : 'Verification email sent') }),
      );
      if (disposed) return;
      spendDeletion();
      setNotice(done(confirming ? 'authMsgDeleted' : 'authMsgDeletionRequested'));
      if (confirming) {
        setPasskeyOffer(false);
        props.signedOut();
      }
      void props.refresh();
    }, (error) => {
      if (!confirming) return generalProblem(error);
      spendDeletion();
      return problem('authErrDeletion');
    });
  };
  async function google() {
    if (busy()) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const value = await request(
        '/api/auth/sign-in/social',
        z.object({ url: z.url(), redirect: z.boolean().optional() }),
        {
          method: 'POST',
          body: JSON.stringify({ provider: 'google', callbackURL: callbackURL() }),
          ...(googleInvitation() ? { headers: { 'X-Noti-Invitation': googleInvitation() } } : {}),
        },
      );
      if (disposed) return;
      const url = new URL(value.url);
      if (url.protocol !== 'https:' || url.hostname !== 'accounts.google.com')
        throw new Error('Unsafe redirect');
      location.assign(url.href);
    } catch (e) {
      if (!disposed) setNotice(generalProblem(e));
    } finally {
      if (!disposed) setBusy(false);
    }
  }
  // Saved passkeys are also offered from the email field where the browser supports it. The request
  // waits quietly; leaving the sign-in form or pressing the passkey button ends it.
  const autofill = createMemo(() => signInScreen() && canPasskey() && canPassword());
  createEffect(on(autofill, (wanted) => {
    if (!wanted) return;
    let stale = false;
    onCleanup(() => {
      stale = true;
      stopPasskeyAutofill();
    });
    void passkeyAutofillSupported().then((available) => {
      if (!available || stale || disposed || busy()) return;
      signInWithPasskey({ autofill: true }).then(
        () => { if (!disposed) void run(() => entered(signedIn), generalProblem); },
        (error: unknown) => {
          // A request that was never used, or was replaced, is not an outcome. A passkey the visitor
          // picked and the server turned away is.
          if (disposed || (error instanceof PasskeyError && error.reason === 'cancelled')) return;
          setNotice(passkeyProblem(error));
        },
      );
    });
  }));

  // Deletion stays collapsed unless a confirmation token is waiting; spending the token does not collapse it.
  const [dangerOpen, setDangerOpen] = createSignal(!!deleteToken());
  createEffect(() => { if (deleteToken()) setDangerOpen(true); });
  const memberships = () => props.account?.memberships ?? [];
  // The invitation names another address than the one signed in: it cannot be accepted from here.
  const mismatch = () => {
    const invited = preview()?.email, mine = props.account?.email;
    return invited && mine && invited.toLowerCase() !== mine.toLowerCase() ? { invited, mine } : undefined;
  };
  function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
    event.preventDefault();
    if (busy()) return;
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') || '').trim();
    const password = String(data.get('password') || '');
    const token = String(data.get('token') || '').trim();
    const current = shown();
    if (current === 'signIn') return void signIn(email, password);
    if (current === 'invite') return void useLink(String(data.get('link') || ''));
    if (current === 'create')
      return void (invitation() ? signUp(lockedEmail() || email, password, invitation()) : signUpStudent(email, password));
    if (current === 'verify')
      return void requested('send-verification-email', { email, callbackURL: callbackURL() }, 'authMsgAccepted');
    return void (token
      ? requested('reset-password', { token, newPassword: password }, 'authMsgPasswordUpdated')
      : requested('request-password-reset', { email, redirectTo: callbackURL() }, 'authMsgResetRequested'));
  }
  /** Arrow keys move between the two tabs, as a tablist does. */
  const tabKeys = (event: KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next: Mode = event.key === 'Home' ? 'signIn' : event.key === 'End' ? 'create' : shown() === 'signIn' ? 'create' : 'signIn';
    go(next);
    queueMicrotask(() => document.getElementById(`${tabsId}-${next}`)?.focus());
  };
  const invitedLine = () => {
    const current = preview();
    return current ? fill(label('authInvitedTo'), { institution: current.institution_name, role: roleWords(current.role) }) : '';
  };
  return (
    <section class="auth" classList={{ 'account-view': props.authenticated }} lang={props.lang}>
      <div class="auth-intro">
        <span class="auth-badge">{label(props.authenticated ? 'authBadgeAccount' : selfSignUp() ? 'authBadgeOpen' : 'authBadgeInvite')}</span>
        <h1 tabIndex={-1}>{label(props.authenticated ? 'authTitleAccount' : 'authTitleWelcome')}</h1>
        <Show
          when={props.authenticated}
          fallback={
            <>
              <p class="muted">{label('authIntroGuest')}</p>
              <ul class="auth-points">
                {/* An invitation names its own institution; the HCMIU pilot line is only for visitors without one. */}
                <li>{preview() ? fill(label('authPointInvited'), { institution: preview()!.institution_name }) : label(selfSignUp() ? 'authPointDomains' : 'authPointPilot')}</li>
                <li>{label('authPointCitations')}</li>
                <Show when={props.draftWaiting}><li>{label('authPointDraft')}</li></Show>
              </ul>
            </>
          }
        >
          <p class="muted">{label('authIntroAccount')}</p>
          <ul class="auth-points">
            <li>{label('authPointMemberships')}</li>
            <li>{label('authPointJoin')}</li>
          </ul>
        </Show>
      </div>
      {/* The stage only gives the glass card something to sit on; it has no content of its own. */}
      <div class="auth-stage">
      <div class="auth-card">
        <div class="auth-card-top">
          {/* One language control per screen: the header's EN | VI switch. */}
        </div>
        <Show when={props.authenticated}>
          <section class="account-identity" aria-labelledby="account-identity-title">
            <div class="account-who">
              <span class="account-avatar" aria-hidden="true"><UserRound size={22} /></span>
              <div class="account-who-text">
                <h2 id="account-identity-title" class="account-eyebrow">{label('authSignedInAs')}</h2>
                <Show
                  when={props.account}
                  fallback={<p class="muted account-id">{label('authNoDetails')}</p>}
                >
                  {(account) => (
                    <p class="account-id" classList={{ muted: !account().email }}>{account().email ?? label('authAccountNoEmail')}</p>
                  )}
                </Show>
              </div>
            </div>
            <Show when={props.account}>
              <Show
                when={memberships().length > 0}
                fallback={<p class="muted account-none">{label('authNoMemberships')}</p>}
              >
                <ul class="account-memberships" aria-label={label('authMemberships')}>
                  <For each={memberships()}>
                    {(m) => (
                      <li>
                        <Building2 size={16} aria-hidden="true" />
                        <span class="account-institution">{m.institution}</span>
                        <span class="account-role" classList={{ 'account-role-admin': m.role === 'admin' }}>
                          {label(m.role === 'admin' ? 'authRoleAdmin' : 'authRoleStudent')}
                        </span>
                        {/* Administrators of a school reach its members, invitations and domains from here. */}
                        <Show when={m.role === 'admin' && m.school}>
                          <a
                            class="account-manage"
                            href="#/admin"
                            aria-label={fill(label('authManageNamed'), { institution: m.institution })}
                            onClick={() => props.manage?.(m.id)}
                          >
                            <Settings2 size={15} aria-hidden="true" /> {label('authManage')}
                          </a>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Show>
            {/* intent: the account page's first action is asking; "Return to your question" only when a
                draft is waiting, otherwise "Ask a question". Sign out comes second. status: done */}
            <div class="auth-account-actions">
              <a class="account-pill account-ask" href="#/">
                <Show when={props.draftWaiting} fallback={<MessageCircleQuestion size={16} aria-hidden="true" />}>
                  <ArrowLeft size={16} aria-hidden="true" />
                </Show>
                {label(props.draftWaiting ? 'authReturn' : 'authAskQuestion')}
              </a>
              <button type="button" disabled={busy()} onClick={() => void signOut()}>
                <LogOut size={16} /> {label('authSignOut')}
              </button>
              <Show when={props.account?.operator}>
                <a class="account-pill" href="#/operator">
                  <ShieldCheck size={16} aria-hidden="true" />
                  {label('authOperator')}
                </a>
              </Show>
            </div>
          </section>
        </Show>
        <Show when={deleteToken() && !props.authenticated}><p class="notice">{label('authDeleteSignInFirst')}</p></Show>
        <Show
          when={!props.checking}
          fallback={
            <Show when={!props.authenticated}>
              <p class="loading-status" aria-busy="true"><Loader size="sm" /> <span>{label('authChecking')}</span></p>
            </Show>
          }
        >
          <Show when={!identityReady()}>
            <p class="notice">{label('authNotConfirmed')}</p>
          </Show>
          <Show when={identityReady() && signInScreen() && !canPassword() && !canGoogle() && !canPasskey()}>
            <p class="notice">{label('authNoMethods')}</p>
          </Show>
        </Show>
        <div class="auth-panel" classList={{ 'account-section': props.authenticated }} ref={panel}>
          {/* The other screens have their way back under the form ("Already have an account? Sign in"). */}
          <Show when={shown() === 'verify' || shown() === 'reset'}>
            <button type="button" class="link-button auth-back" onClick={() => go(props.authenticated ? 'account' : 'signIn')}>
              <ArrowLeft size={16} /> {label(props.authenticated ? 'authBackAccount' : 'authBackSignIn')}
            </button>
          </Show>
          <Show when={tabs()}>
            <div class="auth-tabs" role="tablist" aria-label={label('authTabs')} onKeyDown={tabKeys}>
              <For each={['signIn', 'create'] as const}>
                {(tab) => (
                  <button
                    type="button"
                    role="tab"
                    id={`${tabsId}-${tab}`}
                    aria-selected={shown() === tab}
                    aria-controls={`${tabsId}-panel`}
                    tabIndex={shown() === tab ? 0 : -1}
                    onClick={() => go(tab)}
                  >
                    {label(tab === 'signIn' ? 'authModeSignIn' : 'authModeCreate')}
                  </button>
                )}
              </For>
            </div>
          </Show>
          <Show when={signInScreen() && (canGoogle() || canPasskey())}>
            <div class="auth-google">
              <Show when={canGoogle()}>
                <button type="button" class="google" disabled={busy()} onClick={() => void google()}>
                  <GoogleMark />
                  {label('authGoogle')}
                </button>
                <details class="auth-invite">
                  <summary>{label('authGoogleInviteSummary')}</summary>
                  <label>
                    {label('authGoogleInviteLabel')}
                    <input
                      type="password"
                      autocomplete="off"
                      maxLength={256}
                      value={googleInvitation()}
                      onInput={(e) => setGoogleInvitation(e.currentTarget.value)}
                    />
                  </label>
                </details>
              </Show>
              <Show when={canPasskey()}>
                <button type="button" class="google passkey-signin" disabled={busy()} onClick={() => void passkeySignIn()}>
                  <Fingerprint size={18} aria-hidden="true" />
                  {label('authPasskeySignIn')}
                </button>
              </Show>
            </div>
            <Show when={canPassword()}>
              <div class="auth-divider"><span>{label('authDivider')}</span></div>
            </Show>
          </Show>
          <Show when={formShown()}>
          <form
            class="auth-form"
            aria-labelledby={headingId}
            onSubmit={submit}
            id={tabs() ? `${tabsId}-panel` : undefined}
            role={tabs() ? 'tabpanel' : undefined}
          >
            <div class="auth-heading">
              {/* Signed out, the title leads on its own; the account sections keep their icons. */}
              <Show when={props.authenticated}>
                <span class="auth-icon" aria-hidden="true">{icon()}</span>
              </Show>
              <div>
                <h2 id={headingId}>{label(heading())}</h2>
                {/* Who is inviting, in plain words, before anything is asked of the invitee. */}
                <Show when={chip() && invitedLine()}><p class="auth-invited">{invitedLine()}</p></Show>
                <p class="muted">{label(introLine())}</p>
              </div>
            </div>
            <Show when={chip()}>
              {/* The invitation stays in view while it is accepted. The older typed form offers the
                  way out here; with a locked address the way out sits under that address. */}
              <div class="auth-invitation">
                <span class="auth-chip">
                  <CircleCheck size={16} aria-hidden="true" />{' '}
                  {preview() ? fill(label('authInviteChip'), { institution: preview()!.institution_name }) : label('authInvitationAttached')}
                </span>
                <Show when={!lockedEmail()}>
                  <button type="button" class="link-button auth-quiet" onClick={otherInvitation}>
                    {label('authInvitationOther')}
                  </button>
                </Show>
              </div>
            </Show>
            <Show when={shown() === 'invite'}>
              <div class="auth-field">
                <label>
                  {label('authInvitationLink')}
                  <input
                    ref={linkField}
                    name="link"
                    type="text"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck={false}
                    maxLength={2048}
                    required
                    aria-invalid={invalidField() === 'link' ? 'true' : undefined}
                    aria-describedby={invalidField() === 'link' ? `${emailHintId} ${alertId}` : emailHintId}
                    onInput={() => amend('link')}
                  />
                </label>
                <p id={emailHintId} class="muted auth-fine auth-hint">{label('authInvitationLinkHint')}</p>
              </div>
            </Show>
            {/* Reset is two steps: the email asks for a link; the link (carrying the token) asks only for the new password. */}
            <Show when={shown() !== 'invite' && !(shown() === 'reset' && resetToken())}>
              <div class="auth-field" classList={{ 'auth-locked': !!lockedEmail() }}>
                <label>
                  {label(creating() === 'student' ? 'authUniversityEmail' : 'authEmail')}
                  <span class="auth-input">
                    <input
                      ref={emailField}
                      name="email"
                      type="email"
                      // "webauthn" lets the browser offer saved passkeys from this field.
                      autocomplete={lockedEmail() ? 'username' : shown() === 'signIn' && canPasskey() ? 'username webauthn' : 'email'}
                      autofocus={creating() === 'typed'}
                      value={emailPrefill()}
                      readOnly={!!lockedEmail()}
                      required={shown() !== 'reset' || !resetToken()}
                      aria-invalid={invalidField() === 'email' || invalidField() === 'credentials' || verdict()?.state === 'not' ? 'true' : undefined}
                      aria-describedby={
                        [
                          lockedEmail() || shown() === 'create' ? emailHintId : '',
                          verdict() && verdict()!.state !== 'checking' ? `${emailHintId}-verdict` : '',
                          invalidField() === 'email' || invalidField() === 'credentials' ? alertId : '',
                        ].filter(Boolean).join(' ') || undefined
                      }
                      onInput={() => { amend('email'); if (verdict()) setVerdict(undefined); }}
                      onChange={(e) => checkTyped(e.currentTarget.value)}
                    />
                    <Show when={lockedEmail()}><Lock class="auth-lock" size={16} aria-hidden="true" /></Show>
                  </span>
                </label>
                <Show when={lockedEmail()}>
                  <p id={emailHintId} class="muted auth-fine auth-hint">{label('authEmailLocked')}</p>
                  <p class="auth-fine auth-notyou">
                    {label('authNotYou')}{' '}
                    <button type="button" class="link-button auth-quiet" onClick={otherInvitation}>{label('authInvitationOther')}</button>
                  </p>
                </Show>
                <Show when={!lockedEmail() && shown() === 'create'}>
                  <p id={emailHintId} class="muted auth-fine auth-hint">{label(creating() === 'student' ? 'authUniversityEmailHint' : 'authEmailHint')}</p>
                </Show>
                {/* What the public eligibility check said about this address's domain. */}
                <Show when={creating() === 'student' ? verdict() : undefined} keyed>
                  {(current) => (
                    // Nothing is drawn while the check runs: a line appearing as the field loses focus
                    // would move the button out from under the pointer that is pressing it.
                    <Switch>
                      <Match when={current.state === 'eligible'}>
                        <p id={`${emailHintId}-verdict`} class="auth-fine auth-verdict" data-state="eligible" role="status">
                          <CircleCheck size={16} aria-hidden="true" />
                          <span>{fill(label('authEligible'), { institution: current.institution ?? '' })}</span>
                        </p>
                      </Match>
                      <Match when={current.state === 'not'}>
                        <div id={`${emailHintId}-verdict`} class="auth-verdict" data-state="not" role="alert">
                          <p><CircleAlert size={16} aria-hidden="true" /> <span>{label('authNotEligible')}</span></p>
                          <p class="auth-fine">{label('authNotEligibleNext')}</p>
                          <p class="auth-verdict-links">
                            <a href="#/universities">{label('authRequestSpaceLink')}</a>
                            <button type="button" class="link-button" onClick={() => go('invite')}>{label('authHaveInvitation')}</button>
                          </p>
                        </div>
                      </Match>
                    </Switch>
                  )}
                </Show>
              </div>
            </Show>
            <Show when={shown() === 'signIn' || shown() === 'create' || (shown() === 'reset' && !!resetToken())}>
              <PasswordField
                lang={props.lang}
                label={label(shown() === 'reset' ? 'authNewPassword' : 'authPassword')}
                autocomplete={shown() === 'signIn' ? 'current-password' : 'new-password'}
                required={shown() !== 'reset' || !!resetToken()}
                rule={shown() !== 'signIn'}
                invalid={invalidField() === 'credentials'}
                describedBy={invalidField() === 'credentials' ? alertId : undefined}
                amend={() => amend('credentials')}
                field={(element) => { secretField = element; }}
              >
                <Show when={shown() === 'signIn'}>
                  <Show
                    when={emailReady()}
                    fallback={<p class="muted auth-fine auth-forgot">{label('authResetNeedsEmail')}</p>}
                  >
                    <button type="button" class="link-button auth-forgot" onClick={() => go('reset')}>
                      {label('authForgot')}
                    </button>
                  </Show>
                </Show>
              </PasswordField>
            </Show>
            <Show when={shown() === 'reset' && resetToken()}>
              <input name="token" type="hidden" value={tokenPrefill()} />
            </Show>
            <button
              class="primary auth-submit"
              type="submit"
              disabled={busy() || !identityReady() || (shown() === 'reset' && !resetToken() && !emailReady())}
            >
              <Show when={busy()}><Loader size="sm" /></Show>
              {label(
                busy() ? 'authWait'
                  : shown() === 'verify' ? 'authSendVerification'
                    : shown() === 'reset' ? (resetToken() ? 'authUpdatePassword' : 'authSendReset')
                      : shown() === 'invite' ? 'authContinue'
                      : shown() === 'create' ? 'authModeCreate'
                        : 'authModeSignIn',
              )}
            </button>
          </form>
          </Show>
          {/* An invitation that is still being read, or that the server no longer accepts. */}
          <Show when={!props.authenticated && creating() === 'checking'}>
            <p class="loading-status auth-invite-wait" aria-busy="true"><Loader size="sm" /> <span>{label('authInviteChecking')}</span></p>
          </Show>
          <Show when={!props.authenticated && creating() === 'invalid'}>
            <section class="auth-outcome" data-tone="problem" aria-labelledby={headingId}>
              <h2 id={headingId}>{label('authInviteInvalidTitle')}</h2>
              <p role="alert">{label('authInviteInvalidBody')}</p>
              <p class="muted">{label('authInviteInvalidNext')}</p>
              <div class="auth-outcome-actions">
                <button type="button" onClick={otherInvitation}>{label('authInvitationOther')}</button>
              </div>
            </section>
          </Show>
          <Show when={shown() === 'inbox' ? awaiting() : undefined} keyed>
            {(sent) => (
              <section class="auth-outcome" aria-labelledby={headingId}>
                <span class="auth-icon" aria-hidden="true"><MailCheck size={18} /></span>
                <h2 id={headingId}>{label('authInboxTitle')}</h2>
                <p>{fill(label('authInboxBody'), { email: sent.email })}</p>
                <Show when={sent.institution}>
                  <p class="muted">{fill(label('authInboxJoin'), { institution: sent.institution ?? '' })}</p>
                </Show>
                <p class="muted auth-fine">{label('authInboxSpam')}</p>
                <div class="auth-outcome-actions">
                  <button
                    type="button"
                    disabled={busy()}
                    onClick={() => void requested('send-verification-email', { email: sent.email, callbackURL: callbackURL() }, 'authInboxResent')}
                  >
                    {label('authInboxResend')}
                  </button>
                  <button type="button" class="link-button auth-quiet" onClick={() => { setAwaiting(undefined); go('create'); }}>
                    {label('authInboxOther')}
                  </button>
                </div>
              </section>
            )}
          </Show>
          {/* Signed in with an invitation in hand: one card to confirm, never a token to type. */}
          <Show when={shown() === 'account' && invitation()}>
            <section class="auth-outcome auth-confirm" aria-labelledby={headingId}>
              <Switch>
                <Match when={inviteStatus() === 'loading'}>
                  <p class="loading-status" aria-busy="true"><Loader size="sm" /> <span>{label('authInviteChecking')}</span></p>
                </Match>
                <Match when={inviteStatus() === 'invalid'}>
                  <h2 id={headingId}>{label('authInviteInvalidTitle')}</h2>
                  <p role="alert">{label('authInviteInvalidBody')}</p>
                  <p class="muted">{label('authInviteInvalidNext')}</p>
                  <div class="auth-outcome-actions">
                    <button type="button" onClick={setAside}>{label('authNotNow')}</button>
                  </div>
                </Match>
                <Match when={mismatch()} keyed>
                  {(addresses) => (
                    <>
                      <h2 id={headingId}>{label('authMismatchTitle')}</h2>
                      <p role="alert">{fill(label('authMismatchBody'), { invited: addresses.invited, email: addresses.mine })}</p>
                      <div class="auth-outcome-actions">
                        <button type="button" class="primary" disabled={busy()} onClick={() => void signOut()}>{label('authMismatchSignOut')}</button>
                        <button type="button" onClick={setAside}>{label('authNotNow')}</button>
                      </div>
                    </>
                  )}
                </Match>
                <Match when={true}>
                  <h2 id={headingId}>
                    {preview()
                      ? fill(label('authConfirmTitle'), { institution: preview()!.institution_name, role: label(preview()!.role === 'admin' ? 'authRoleAdmin' : 'authRoleStudent') })
                      : label('authConfirmGeneric')}
                  </h2>
                  <p class="muted">
                    {props.account?.email ? fill(label('authConfirmBody'), { email: props.account.email }) : label('authConfirmBodyNoEmail')}
                  </p>
                  <div class="auth-outcome-actions">
                    <button type="button" class="primary" disabled={busy() || !identityReady()} onClick={() => void redeem(invitation())}>
                      <Show when={busy()}><Loader size="sm" /></Show>
                      {label(busy() ? 'authWait' : 'authConfirmAccept')}
                    </button>
                    <button type="button" disabled={busy()} onClick={setAside}>{label('authNotNow')}</button>
                  </div>
                </Match>
              </Switch>
            </section>
          </Show>
          <Show when={!props.authenticated && identityReady()}>
            <div class="auth-switch">
              <Switch>
                <Match when={tabs()}>
                  {/* The tabs already say "Sign in" and "Create account": only what they do not cover is listed. */}
                  <Show when={creating() === 'student'}>
                    <p><button type="button" class="link-button" onClick={() => go('invite')}>{label('authHaveInvitation')}</button></p>
                  </Show>
                  <Show when={shown() === 'signIn' && emailReady()}>
                    <p class="auth-more">
                      <button type="button" class="link-button" onClick={() => go('verify')}>{label('authResend')}</button>
                    </p>
                  </Show>
                </Match>
                <Match when={shown() === 'create' || shown() === 'invite' || shown() === 'inbox'}>
                  <p>
                    {label(shown() === 'inbox' ? 'authInboxConfirmed' : 'authHaveAccount')}{' '}
                    <button
                      type="button"
                      class="link-button"
                      onClick={() => { if (shown() === 'inbox') setKnownEmail(awaiting()?.email ?? ''); go('signIn'); }}
                    >
                      {label('authModeSignIn')}
                    </button>
                  </p>
                  <Show when={shown() === 'invite'}>
                    <p class="auth-more auth-student-invite">{label('authStudentInvite')}</p>
                    <p class="auth-more">{label('authUniversityRequest')} <a href="#/universities">{label('authRequestSpaceLink')}</a></p>
                  </Show>
                </Match>
                <Match when={canPassword()}>
                  {/* Password recovery offers only the way back to sign-in; sign-up and resend would distract. */}
                  <Show
                    when={shown() === 'reset'}
                    fallback={
                      <p>
                        {label('authNewHere')}{' '}
                        <button type="button" class="link-button" onClick={() => go('create')}>{label('authModeCreate')}</button>
                      </p>
                    }
                  >
                    <p>
                      {label('authRemembered')}{' '}
                      <button type="button" class="link-button" onClick={() => go('signIn')}>{label('authModeSignIn')}</button>
                    </p>
                  </Show>
                  <Show when={emailReady() && shown() !== 'verify' && shown() !== 'reset'}>
                    <p class="auth-more">
                      <button type="button" class="link-button" onClick={() => go('verify')}>{label('authResend')}</button>
                    </p>
                  </Show>
                </Match>
                <Match when={true}>
                  {/* One calm line instead of a sign-up path that cannot work. */}
                  <p>
                    {label('authSignUpUnavailable')}
                    <Show when={invitation()}> {label('authInvitationKept')}</Show>
                  </p>
                </Match>
              </Switch>
            </div>
          </Show>
        </div>
        {/* Failures are an alert, inserted when they happen; everything else is a polite status line. */}
        <Show when={failed()} keyed>
          {(current) => (
            <p role="alert" id={alertId} class="auth-message" data-tone="problem" tabIndex={-1} ref={alertLine}>
              {label(current.key)}
            </p>
          )}
        </Show>
        <p role="status" class="auth-message" data-tone={failed() ? undefined : notice()?.tone} tabIndex={-1} ref={statusLine}>
          {failed() || !notice() ? '' : label(notice()!.key)}
        </p>
        {/* No passkey capability, no passkey section: nothing is listed, offered or requested. */}
        <Show when={props.authenticated && identityReady() && ready('passkey')}>
          <Passkeys
            lang={props.lang}
            busy={busy()}
            offer={passkeyOffer()}
            dismissOffer={() => setPasskeyOffer(false)}
            report={report}
          />
        </Show>
        <Show when={props.authenticated}>
          <details
            class="account-danger"
            open={dangerOpen()}
            onToggle={(e) => setDangerOpen(e.currentTarget.open)}
          >
            <summary>
              <Trash2 size={16} aria-hidden="true" />
              <span>{label('authDelete')}</span>
              <ChevronDown size={16} class="account-chevron" aria-hidden="true" />
            </summary>
            <div class="account-danger-body">
              <Show
                when={emailReady()}
                // Deletion is confirmed by email; without mail there is no action to offer.
                fallback={<p class="muted">{label('authDeletionNeedsEmail')}</p>}
              >
                <p class="muted">{label('authDeleteAbout')}</p>
                <button type="button" class="danger-quiet" disabled={busy()} onClick={() => {
                  if (confirm(label('authDeletePrompt'))) void deleteAccount();
                }}>{label(deleteToken() ? 'authDeleteConfirm' : 'authDeleteRequest')}</button>
              </Show>
            </div>
          </details>
        </Show>
      </div>
      </div>
    </section>
  );
}

/**
 * A password box with a show/hide switch. The switch sits outside the label so the field keeps its
 * plain name. With `rule`, a line under the box follows the length as it is typed: its icon and
 * its wording both change once the length fits, and the change is announced politely. It only
 * informs; submitting is left to the field's own minlength and maxlength.
 */
function PasswordField(props: {
  lang: Lang;
  label: string;
  autocomplete: 'current-password' | 'new-password';
  required: boolean;
  rule: boolean;
  /** The last attempt refused what was typed here; cleared by `amend` on the next keystroke. */
  invalid?: boolean;
  describedBy?: string | undefined;
  amend?: () => void;
  field?: (element: HTMLInputElement) => void;
  children?: JSX.Element;
}) {
  const id = createUniqueId();
  const [visible, setVisible] = createSignal(false);
  const [length, setLength] = createSignal(0);
  const met = () => length() >= PASSWORD_MIN && length() <= PASSWORD_MAX;
  return (
    <div class="auth-password">
      <label for={id}>{props.label}</label>
      <div class="auth-secret">
        <input
          id={id}
          name="password"
          type={visible() ? 'text' : 'password'}
          autocomplete={props.autocomplete}
          minlength={PASSWORD_MIN}
          maxlength={PASSWORD_MAX}
          required={props.required}
          ref={(element) => props.field?.(element)}
          aria-invalid={props.invalid ? 'true' : undefined}
          aria-describedby={[props.rule ? `${id}-rule` : '', props.describedBy ?? ''].filter(Boolean).join(' ') || undefined}
          onInput={(event) => { setLength(event.currentTarget.value.length); props.amend?.(); }}
        />
        <button
          type="button"
          class="auth-reveal"
          aria-label={t(props.lang, 'authShowPassword')}
          aria-pressed={visible()}
          title={t(props.lang, visible() ? 'authHidePassword' : 'authShowPassword')}
          onClick={() => setVisible((value) => !value)}
        >
          <Show when={visible()} fallback={<Eye size={18} aria-hidden="true" />}>
            <EyeOff size={18} aria-hidden="true" />
          </Show>
        </button>
      </div>
      <Show when={props.rule}>
        <p id={`${id}-rule`} class="auth-fine auth-rule" data-met={met() ? 'true' : 'false'} aria-live="polite">
          <Show when={met()} fallback={<Circle size={16} aria-hidden="true" />}>
            <CircleCheck size={16} aria-hidden="true" />
          </Show>
          <span>{t(props.lang, met() ? 'authPasswordRuleMet' : 'authPasswordHint')}</span>
        </p>
      </Show>
      {props.children}
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.2 5.6c4.2-3.9 7.1-9.6 7.1-17.1z" />
      <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C1 16.6 0 20.2 0 24s1 7.4 2.6 10.8l7.9-6.2z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.2-5.6c-2.2 1.5-5 2.4-8.7 2.4-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.2C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}
