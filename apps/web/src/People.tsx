import { createSignal, createUniqueId, For, Show } from 'solid-js';
import { AtSign, CircleCheck, Clock, Copy, MailPlus, UsersRound } from 'lucide-solid';
import type { z } from 'zod';
import { EmailDomainCreate, InvitationCreate, MemberUpdate, Schemas } from '@noti/contracts';
import { get, post, request, RequestError } from './api';
import { createRemoteResource as createResource } from './resource';
import { isWebmail, problemKey, saasEndpoint } from './saas';
import { asciiHost } from './ui/domains';
import { createActions } from './ui/actions';
import { LoadingStatus, SkeletonLines } from './ui/Loader';
import { Select } from './ui/Select';
import { formatDate, type Lang } from './ui/format';
import { fill, t, type StringKey } from './ui/i18n';
import Pagination, { pageSuffix } from './Pagination';

// intent: institution administrators manage people in the app instead of through operator scripts
// (owner decision 2026-11-24): who belongs, who is invited, and which email domains let students
// join on their own. Schools only: a private space never reaches these tabs. Every request is
// scoped to the institution in the path and the server stays the authority for every guard; the
// client only refuses what is plainly impossible and explains refusals in words.
// status: done | next: rehearse against the Rust member, invitation and email-domain routes
// confidence: medium (verified against route mocks and the synthetic demo server only)
type Member = z.infer<typeof Schemas.Member>;
type Invitation = z.infer<typeof Schemas.InvitationSummary>;
type EmailDomain = z.infer<typeof Schemas.EmailDomain>;
type TabProps = { institution: string; lang: Lang };
const scoped = (template: Parameters<typeof saasEndpoint>[0], institution: string, params: Record<string, string> = {}) =>
  saasEndpoint(template, { institution_id: institution, ...params });
const useLabels = (props: { lang: Lang }) => (key: StringKey, values?: Record<string, string>) =>
  values ? fill(t(props.lang, key), values) : t(props.lang, key);
const roleOptions = (lang: Lang) => [
  { value: 'student', label: t(lang, 'authRoleStudent') },
  { value: 'admin', label: t(lang, 'authRoleAdmin') },
];

/** The outcome line under a tab: failures are an alert, everything else a polite status. */
function Outcome(props: { message: string; failed: boolean; line: (element: HTMLElement) => void }) {
  return (
    <>
      <Show when={props.failed && props.message}>
        <p role="alert" class="admin-message" data-tone="problem">{props.message}</p>
      </Show>
      <p role="status" class="admin-message" ref={props.line} tabIndex={-1}>{props.failed ? '' : props.message}</p>
    </>
  );
}

export function Members(props: TabProps & { userId: string }) {
  const label = useLabels(props);
  // A refused role change or removal is almost always one of the two guards; say so.
  const { busy, message, failed, act, line } = createActions((error) =>
    label(error instanceof RequestError && [403, 409].includes(error.status) ? 'memberGuardRefused' : problemKey(error)));
  const [cursor, setCursor] = createSignal('');
  const [removing, setRemoving] = createSignal('');
  const [members, { refetch }] = createResource(
    () => (props.institution ? { id: props.institution, cursor: cursor() } : false),
    (key) => get(scoped('/api/v1/institutions/{institution_id}/members', key.id) + pageSuffix(key.cursor), 'MemberPage'),
  );
  const active = () => (members()?.items ?? []).filter((member) => !member.revoked);
  // Only counted when the whole list is on this page; otherwise the server's guard decides.
  const onlyAdmin = (member: Member) =>
    member.role === 'admin' && !cursor() && members()?.next_cursor === null && active().filter((m) => m.role === 'admin').length === 1;
  const guard = (member: Member): StringKey | undefined =>
    member.revoked ? undefined : member.user_id === props.userId ? 'memberGuardSelf' : onlyAdmin(member) ? 'memberGuardLastAdmin' : undefined;
  const nameOf = (member: Member) => member.name || member.email || label('memberNoEmail');
  const change = (member: Member, body: z.input<typeof MemberUpdate>, doneKey: StringKey) =>
    act(async () => {
      await request(
        scoped('/api/v1/institutions/{institution_id}/members/{user_id}', props.institution, { user_id: member.user_id }),
        Schemas.Member,
        { method: 'PATCH', body: JSON.stringify(MemberUpdate.parse(body)) },
      );
      setRemoving('');
      await refetch();
    }, label(doneKey));
  return (
    <section class="admin-card people" aria-labelledby="people-members" lang={props.lang}>
      <div class="admin-card-head">
        <span class="admin-icon" aria-hidden="true"><UsersRound size={18} /></span>
        <div>
          <h2 id="people-members">{label('adminTabMembers')}</h2>
          <p class="muted">{label('membersAbout')}</p>
        </div>
      </div>
      <Show when={members.loading && !members()}><LoadingStatus>{label('membersLoading')}</LoadingStatus><SkeletonLines lines={3} /></Show>
      <Show when={members.error}><p role="alert" class="notice admin-notice">{label(problemKey(members.error))}</p></Show>
      <Show when={members()}>
        <ul class="people-list" aria-label={label('membersList')}>
          <For each={members()!.items} fallback={<li class="people-empty"><UsersRound size={22} aria-hidden="true" /><span>{label('membersEmpty')}</span></li>}>
            {(member) => (
              <li class="people-row" classList={{ 'is-removed': member.revoked }}>
                <div class="people-who">
                  <span class="people-name">
                    {nameOf(member)}
                    <Show when={member.user_id === props.userId}> <span class="admin-chip" data-tone="teal">{label('memberYou')}</span></Show>
                    <Show when={member.revoked}> <span class="admin-chip" data-tone="plain">{label('memberRemoved')}</span></Show>
                  </span>
                  <Show when={member.name && member.email}><span class="people-detail">{member.email}</span></Show>
                </div>
                <Show when={!member.revoked}>
                  <div class="people-actions">
                    <Select
                      label={label('memberRole', { name: nameOf(member) })}
                      hideLabel
                      class="people-role"
                      value={member.role}
                      disabled={busy() || !!guard(member)}
                      options={roleOptions(props.lang)}
                      onChange={(role) => { if (role !== member.role) void change(member, { role: role as Member['role'] }, 'memberRoleChanged'); }}
                    />
                    <button
                      type="button"
                      class="admin-quiet"
                      aria-label={label('memberRemoveNamed', { name: nameOf(member) })}
                      disabled={busy() || !!guard(member)}
                      onClick={() => setRemoving(member.user_id)}
                    >
                      {label('memberRemove')}
                    </button>
                  </div>
                  <Show when={guard(member)}>{(key) => <p class="admin-hint people-guard">{label(key())}</p>}</Show>
                  <Show when={removing() === member.user_id}>
                    <div class="confirm-row" role="group" aria-label={label('memberRemoveYes')}>
                      <p>{label('memberRemoveConfirm', { name: nameOf(member) })}</p>
                      <div class="actions">
                        <button type="button" class="danger" disabled={busy()} onClick={() => void change(member, { revoked: true }, 'memberRemovedDone')}>{label('memberRemoveYes')}</button>
                        <button type="button" disabled={busy()} onClick={() => setRemoving('')}>{label('cancel')}</button>
                      </div>
                    </div>
                  </Show>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <Pagination cursor={cursor()} next={members()?.next_cursor} change={setCursor} label={label('membersList')} />
      </Show>
      <Outcome message={message()} failed={failed()} line={line} />
    </section>
  );
}

export function Invitations(props: TabProps) {
  const label = useLabels(props);
  const { busy, message, failed, act, line } = createActions((error) => label(problemKey(error)));
  const id = createUniqueId();
  const [cursor, setCursor] = createSignal('');
  const [role, setRole] = createSignal('student');
  const [emailProblem, setEmailProblem] = createSignal(false);
  const [revoking, setRevoking] = createSignal('');
  // intent: the link is a credential shown once. It lives in this signal only, never in storage or
  // the address, and is dropped when the administrator dismisses it or leaves the tab.
  const [issued, setIssued] = createSignal<{ email: string; link: string; emailed: boolean; resent: boolean }>();
  const [copied, setCopied] = createSignal<'' | 'yes' | 'no'>('');
  let linkField: HTMLInputElement | undefined;
  let emailField: HTMLInputElement | undefined;
  const [invitations, { refetch }] = createResource(
    () => (props.institution ? { id: props.institution, cursor: cursor() } : false),
    (key) => get(scoped('/api/v1/institutions/{institution_id}/invitations', key.id) + pageSuffix(key.cursor), 'InvitationPage'),
  );
  const show = (next: NonNullable<ReturnType<typeof issued>>) => {
    setIssued(next);
    setCopied('');
    queueMicrotask(() => linkField?.focus());
  };
  const create = (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault();
    const parsed = InvitationCreate.safeParse({ email: String(new FormData(event.currentTarget).get('email') ?? '').trim(), role: role() });
    setEmailProblem(!parsed.success);
    if (!parsed.success) return void emailField?.focus();
    const form = event.currentTarget;
    void act(async () => {
      const created = await post(scoped('/api/v1/institutions/{institution_id}/invitations', props.institution), 'InvitationCreated', parsed.data);
      form.reset();
      show({ email: parsed.data.email, link: created.link, emailed: created.emailed, resent: false });
      await refetch();
    }, '');
  };
  const resend = (invitation: Invitation) =>
    act(async () => {
      const sent = await post(
        scoped('/api/v1/institutions/{institution_id}/invitations/{invitation_id}/resend', props.institution, { invitation_id: invitation.id }),
        'InvitationResent',
        {},
      );
      show({ email: invitation.email ?? '', link: sent.link, emailed: sent.emailed, resent: true });
      await refetch();
    }, '');
  const revoke = (invitation: Invitation) =>
    act(async () => {
      await post(
        scoped('/api/v1/institutions/{institution_id}/invitations/{invitation_id}/revoke', props.institution, { invitation_id: invitation.id }),
        'InvitationSummary',
        {},
      );
      setRevoking('');
      await refetch();
    }, label('inviteRevokedDone'));
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(issued()?.link ?? '');
      setCopied('yes');
    } catch {
      // No Clipboard API (plain HTTP, or refused): the field is selected so Ctrl+C works.
      linkField?.select();
      setCopied('no');
    }
  };
  const stateLabel: Record<Invitation['state'], StringKey> = { pending: 'inviteStatePending', redeemed: 'inviteStateRedeemed', expired: 'inviteStateExpired', revoked: 'inviteStateRevoked' };
  const stateTone: Record<Invitation['state'], string> = { pending: 'butter', redeemed: 'sage', expired: 'plain', revoked: 'warm' };
  const addressOf = (invitation: Invitation) => invitation.email ?? label('inviteAddressErased');
  return (
    <section class="admin-card people" aria-labelledby="people-invitations" lang={props.lang}>
      <div class="admin-card-head">
        <span class="admin-icon" aria-hidden="true"><MailPlus size={18} /></span>
        <div>
          <h2 id="people-invitations">{label('adminTabInvitations')}</h2>
          <p class="muted">{label('invitationsAbout')}</p>
        </div>
      </div>
      {/* One row on wide screens: address, role, send. Notes and refusals span the row beneath. */}
      <form class="people-form people-form-invite" noValidate onSubmit={create}>
        <div class="people-field">
          <label for={`${id}-email`}>{label('inviteEmail')}</label>
          <input
            id={`${id}-email`}
            ref={emailField}
            name="email"
            type="email"
            inputMode="email"
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            maxLength={254}
            required
            aria-invalid={emailProblem() ? 'true' : undefined}
            aria-describedby={emailProblem() ? `${id}-email-error` : undefined}
            onInput={() => setEmailProblem(false)}
          />
        </div>
        <Select label={label('inviteRole')} class="people-role" value={role()} onChange={setRole} options={roleOptions(props.lang)} />
        <button class="admin-primary" type="submit" disabled={busy()}><MailPlus size={16} aria-hidden="true" /> {label('inviteSend')}</button>
        <Show when={emailProblem()}><p class="people-error" id={`${id}-email-error`} role="alert">{label('inviteEmailInvalid')}</p></Show>
      </form>
      <Show when={issued()} keyed>
        {(result) => (
          <div class="people-issued" data-emailed={result.emailed ? 'true' : 'false'} role="group" aria-label={label('authInvitationLink')}>
            <p class="people-issued-state" role={result.emailed ? 'status' : 'alert'}>
              <Show when={result.emailed} fallback={<Clock size={16} aria-hidden="true" />}><CircleCheck size={16} aria-hidden="true" /></Show>
              <span>
                {result.resent
                  ? label(result.emailed ? 'inviteResentEmailed' : 'inviteResentNotEmailed')
                  : label(result.emailed ? 'inviteEmailed' : 'inviteNotEmailed', { email: result.email })}
              </span>
            </p>
            <label for={`${id}-link`}>{label('authInvitationLink')}</label>
            <div class="people-link">
              <input id={`${id}-link`} ref={linkField} readOnly value={result.link} aria-describedby={`${id}-link-note`} onFocus={(e) => e.currentTarget.select()} />
              <button type="button" onClick={() => void copy()}><Copy size={15} aria-hidden="true" /> {label('inviteCopy')}</button>
            </div>
            <p class="admin-hint" id={`${id}-link-note`}>{label('inviteLinkOnce')}</p>
            <Show when={copied()}><p role="status" class="people-copied">{label(copied() === 'yes' ? 'inviteCopied' : 'inviteCopyFailed')}</p></Show>
            <button type="button" class="admin-quiet" onClick={() => setIssued(undefined)}>{label('inviteDismiss')}</button>
          </div>
        )}
      </Show>
      <Show when={invitations.loading && !invitations()}><LoadingStatus>{label('invitationsLoading')}</LoadingStatus><SkeletonLines lines={3} /></Show>
      <Show when={invitations.error}><p role="alert" class="notice admin-notice">{label(problemKey(invitations.error))}</p></Show>
      <Show when={invitations()}>
        <ul class="people-list" aria-label={label('invitationsList')}>
          <For each={invitations()!.items} fallback={<li class="people-empty"><MailPlus size={22} aria-hidden="true" /><span>{label('invitationsEmpty')}</span></li>}>
            {(invitation) => (
              <li class="people-row">
                <div class="people-who">
                  <span class="people-name" classList={{ muted: !invitation.email }}>{addressOf(invitation)}</span>
                  <span class="people-detail">
                    {label(invitation.role === 'admin' ? 'authRoleAdmin' : 'authRoleStudent')} · {label('inviteSentOn', { date: formatDate(invitation.created_at, props.lang) })}
                    <Show when={invitation.state === 'pending'}>, {label('inviteExpiresOn', { date: formatDate(invitation.expires_at, props.lang) })}</Show>
                  </span>
                </div>
                <div class="people-actions">
                  <span class="admin-chip" data-tone={stateTone[invitation.state]}>{label(stateLabel[invitation.state])}</span>
                  <Show when={invitation.state === 'pending'}>
                    {/* The API cannot resend an older invitation that stores no address (409); only revoke is offered. */}
                    <Show when={invitation.email}>
                      <button type="button" class="admin-quiet" disabled={busy()} aria-label={label('inviteResendNamed', { email: addressOf(invitation) })} onClick={() => void resend(invitation)}>{label('inviteResend')}</button>
                    </Show>
                    <button type="button" class="admin-quiet" disabled={busy()} aria-label={label('inviteRevokeNamed', { email: addressOf(invitation) })} onClick={() => setRevoking(invitation.id)}>{label('inviteRevoke')}</button>
                  </Show>
                </div>
                <Show when={revoking() === invitation.id}>
                  <div class="confirm-row" role="group" aria-label={label('inviteRevokeYes')}>
                    <p>{label('inviteRevokeConfirm')}</p>
                    <div class="actions">
                      <button type="button" class="danger" disabled={busy()} onClick={() => void revoke(invitation)}>{label('inviteRevokeYes')}</button>
                      <button type="button" disabled={busy()} onClick={() => setRevoking('')}>{label('cancel')}</button>
                    </div>
                  </div>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <Pagination cursor={cursor()} next={invitations()?.next_cursor} change={setCursor} label={label('invitationsList')} />
      </Show>
      <Outcome message={message()} failed={failed()} line={line} />
    </section>
  );
}

export function EmailDomains(props: TabProps & { registration: 'invite_only' | 'institution_domains' }) {
  const label = useLabels(props);
  const { busy, message, failed, act, line } = createActions((error) =>
    label(error instanceof RequestError && (error.code === 'conflict' || error.status === 409) ? 'emailDomainTaken' : problemKey(error)));
  const id = createUniqueId();
  const [cursor, setCursor] = createSignal('');
  const [problem, setProblem] = createSignal<StringKey>();
  const [removing, setRemoving] = createSignal('');
  let field: HTMLInputElement | undefined;
  const [domains, { refetch }] = createResource(
    () => (props.institution ? { id: props.institution, cursor: cursor() } : false),
    (key) => get(scoped('/api/v1/institutions/{institution_id}/email-domains', key.id) + pageSuffix(key.cursor), 'EmailDomainPage'),
  );
  const add = (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault();
    const host = asciiHost(String(new FormData(event.currentTarget).get('domain') ?? '').trim().replace(/^@/, ''));
    const parsed = host ? EmailDomainCreate.safeParse({ domain: host }) : undefined;
    const refused: StringKey | undefined = !parsed?.success ? 'emailDomainInvalid' : isWebmail(parsed.data.domain) ? 'emailDomainWebmail' : undefined;
    setProblem(refused);
    if (refused || !parsed?.success) return void field?.focus();
    const form = event.currentTarget;
    void act(async () => {
      await post(scoped('/api/v1/institutions/{institution_id}/email-domains', props.institution), 'EmailDomain', parsed.data);
      form.reset();
      await refetch();
    }, label('emailDomainAdded'));
  };
  const remove = (domain: EmailDomain) =>
    act(async () => {
      await request(
        scoped('/api/v1/institutions/{institution_id}/email-domains/{domain}', props.institution, { domain: domain.domain }),
        null,
        { method: 'DELETE' },
      );
      setRemoving('');
      await refetch();
    }, label('emailDomainRemovedDone'));
  return (
    <section class="admin-card people" aria-labelledby="people-domains" lang={props.lang}>
      <div class="admin-card-head">
        <span class="admin-icon" aria-hidden="true"><AtSign size={18} /></span>
        <div>
          <h2 id="people-domains">{label('adminTabDomains')}</h2>
          <p class="muted">{label('emailDomainsAbout')}</p>
        </div>
      </div>
      <Show when={props.registration === 'invite_only'}><p class="notice admin-notice">{label('emailDomainsOff')}</p></Show>
      <form class="people-form" noValidate onSubmit={add}>
        <div class="people-field">
          <label for={`${id}-domain`}>{label('emailDomainLabel')}</label>
          <input
            id={`${id}-domain`}
            ref={field}
            name="domain"
            inputMode="url"
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            maxLength={253}
            required
            aria-invalid={problem() ? 'true' : undefined}
            aria-describedby={`${id}-domain-hint${problem() ? ` ${id}-domain-error` : ''}`}
            onInput={() => setProblem(undefined)}
          />
        </div>
        <button class="admin-primary" type="submit" disabled={busy()}>{label('emailDomainAdd')}</button>
        <p class="admin-hint" id={`${id}-domain-hint`}>{label('emailDomainHint')}</p>
        <Show when={problem()}>{(key) => <p class="people-error" id={`${id}-domain-error`} role="alert">{label(key())}</p>}</Show>
      </form>
      <Show when={domains.loading && !domains()}><LoadingStatus>{label('emailDomainsLoading')}</LoadingStatus><SkeletonLines lines={2} /></Show>
      <Show when={domains.error}><p role="alert" class="notice admin-notice">{label(problemKey(domains.error))}</p></Show>
      <Show when={domains()}>
        <ul class="people-list" aria-label={label('emailDomainsList')}>
          <For each={domains()!.items} fallback={<li class="people-empty"><AtSign size={22} aria-hidden="true" /><span>{label('emailDomainsEmpty')}</span></li>}>
            {(domain) => (
              <li class="people-row">
                <div class="people-who">
                  <span class="people-name">@{domain.domain}</span>
                  <span class="people-detail">{label('addedOn', { date: formatDate(domain.created_at, props.lang) })}</span>
                </div>
                <div class="people-actions">
                  <span class="admin-chip" data-tone={domain.verified ? 'sage' : 'butter'}>{label(domain.verified ? 'emailDomainVerified' : 'emailDomainPending')}</span>
                  <button type="button" class="admin-quiet" disabled={busy()} aria-label={label('emailDomainRemoveNamed', { domain: domain.domain })} onClick={() => setRemoving(domain.domain)}>{label('memberRemove')}</button>
                </div>
                <Show when={!domain.verified}><p class="admin-hint people-guard">{label('emailDomainPendingAbout')}</p></Show>
                <Show when={removing() === domain.domain}>
                  <div class="confirm-row" role="group" aria-label={label('emailDomainRemoveYes')}>
                    <p>{label('emailDomainRemoveConfirm', { domain: domain.domain })}</p>
                    <div class="actions">
                      <button type="button" class="danger" disabled={busy()} onClick={() => void remove(domain)}>{label('emailDomainRemoveYes')}</button>
                      <button type="button" disabled={busy()} onClick={() => setRemoving('')}>{label('cancel')}</button>
                    </div>
                  </div>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <Pagination cursor={cursor()} next={domains()?.next_cursor} change={setCursor} label={label('emailDomainsList')} />
      </Show>
      <Outcome message={message()} failed={failed()} line={line} />
    </section>
  );
}
