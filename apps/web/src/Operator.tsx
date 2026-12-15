import { createSignal, createUniqueId, For, Show } from 'solid-js';
import { AtSign, Building2, ShieldAlert } from 'lucide-solid';
import type { z } from 'zod';
import { InstitutionRequestDecision, Schemas } from '@noti/contracts';
import { request, RequestError, safeLink } from './api';
import { createRemoteResource as createResource } from './resource';
import { OperatorEmailDomain, OperatorEmailDomainPage, problemKey, saasEndpoint, suggestSlug } from './saas';
import { createActions } from './ui/actions';
import { LoadingStatus, SkeletonLines } from './ui/Loader';
import { Select } from './ui/Select';
import { formatDate, type Lang } from './ui/format';
import { fill, t, type StringKey } from './ui/i18n';
import Pagination, { pageSuffix } from './Pagination';
import './ui/admin.css';

// intent: the people who run noti.school decide which universities get a space and which claimed
// email domains really belong to their institution (owner decision 2026-11-24). The page exists
// only for accounts the server marks as operators (Me.operator); nothing is requested for anyone
// else, and every route is authorised again by the server. Approving creates the institution, its
// email domain and the administrator invitation; the short name (slug) can be edited first.
// status: done | next: rehearse against the Rust operator routes
// confidence: medium (verified against route mocks and the synthetic demo server only)
type InstitutionRequest = z.infer<typeof Schemas.InstitutionRequest>;
type ClaimedDomain = z.infer<typeof OperatorEmailDomain>;
const slugPattern = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;

export default function Operator(props: { lang: Lang; signedIn: boolean; operator: boolean; checking: boolean }) {
  const label = (key: StringKey, values?: Record<string, string>) => (values ? fill(t(props.lang, key), values) : t(props.lang, key));
  // A 409 means "already decided or taken" for a decision, but "the school already has an admin" for a reissue.
  let reissuing = false;
  const { busy, message, failed, act, line } = createActions((error) =>
    label(error instanceof RequestError && (error.code === 'conflict' || error.status === 409)
      ? (reissuing ? 'operatorReissueConflict' : 'operatorConflict')
      : problemKey(error)));
  // The newest reissued admin invitation, shown once on its request card (code review 16 Dec 2026, M2).
  const [reissued, setReissued] = createSignal<{ id: string; name: string; emailed: boolean; link: string }>();
  const [status, setStatus] = createSignal<InstitutionRequest['status']>('pending');
  const [requestCursor, setRequestCursor] = createSignal('');
  const [domainCursor, setDomainCursor] = createSignal('');
  const [rejecting, setRejecting] = createSignal('');
  const [verifying, setVerifying] = createSignal('');
  const [slugProblem, setSlugProblem] = createSignal('');
  const [requests, { refetch: refreshRequests }] = createResource(
    () => (props.operator ? { status: status(), cursor: requestCursor() } : false),
    (key) =>
      request(
        `${saasEndpoint('/api/v1/operator/institution-requests')}?status=${key.status}${key.cursor ? `&cursor=${encodeURIComponent(key.cursor)}` : ''}`,
        Schemas.InstitutionRequestPage,
      ),
  );
  const [domains, { refetch: refreshDomains }] = createResource(
    () => (props.operator ? { cursor: domainCursor() } : false),
    (key) =>
      request(
        `${saasEndpoint('/api/v1/operator/email-domains')}?verified=false${key.cursor ? `&cursor=${encodeURIComponent(key.cursor)}` : ''}`,
        OperatorEmailDomainPage,
      ),
  );
  const decide = (item: InstitutionRequest, decision: 'approve' | 'reject', form: HTMLFormElement) => {
    const data = new FormData(form);
    const slug = String(data.get('slug') ?? '').trim();
    const reason = String(data.get('reason') ?? '').trim();
    if (decision === 'approve' && !slugPattern.test(slug)) {
      setSlugProblem(item.id);
      form.querySelector<HTMLInputElement>('input[name="slug"]')?.focus();
      return;
    }
    setSlugProblem('');
    reissuing = false;
    setReissued(undefined);
    void act(async () => {
      const body = InstitutionRequestDecision.parse({ decision, ...(decision === 'approve' ? { slug } : {}), ...(reason ? { reason } : {}) });
      const decided = await request(
        saasEndpoint('/api/v1/operator/institution-requests/{request_id}/decision', { request_id: item.id }),
        Schemas.InstitutionRequestDecided,
        { method: 'POST', body: JSON.stringify(body) },
      );
      setRejecting('');
      // An approval reports its first admin invitation; the link is shown once, above the list (M2).
      setReissued(decided.link ? { id: item.id, name: item.name, emailed: decided.emailed === true, link: decided.link } : undefined);
      // An approval also verifies the institution's domain, so both lists are read again.
      await Promise.all([refreshRequests(), refreshDomains()]);
    }, decision === 'approve' ? label('operatorApprovedDone', { email: item.contact_email }) : label('operatorRejectedDone'));
  };
  const reissue = (item: InstitutionRequest) => {
    reissuing = true;
    setReissued(undefined);
    void act(async () => {
      const result = await request(
        saasEndpoint('/api/v1/operator/institution-requests/{request_id}/invitation', { request_id: item.id }),
        Schemas.InvitationResent,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setReissued({ id: item.id, name: item.name, ...result });
    }, label('operatorReissuedDone'));
  };
  const verify = (domain: ClaimedDomain) => {
    reissuing = false;
    return act(async () => {
      await request(
        saasEndpoint('/api/v1/operator/email-domains/{domain}/verify', { domain: domain.domain }),
        OperatorEmailDomain,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setVerifying('');
      await refreshDomains();
    }, label('operatorVerifiedDone'));
  };
  const statusOptions = () => [
    { value: 'pending', label: label('operatorStatusPending') },
    { value: 'approved', label: label('operatorStatusApproved') },
    { value: 'rejected', label: label('operatorStatusRejected') },
  ];
  return (
    <div class="admin-page operator-page" lang={props.lang}>
      <div class="admin-head">
        <h1 tabIndex={-1}>{label('operatorTitle')}</h1>
        <p class="muted">{label('operatorAbout')}</p>
      </div>
      <Show
        when={props.operator}
        fallback={
          <Show when={!props.checking} fallback={<LoadingStatus>{label('authChecking')}</LoadingStatus>}>
            <section class="admin-card admin-gate stagger-in" aria-labelledby="operator-gate-title">
              <span class="admin-icon" aria-hidden="true"><ShieldAlert size={18} /></span>
              <div>
                <h2 id="operator-gate-title">{label('operatorGateTitle')}</h2>
                <p class="muted">{label(props.signedIn ? 'operatorGateSignedIn' : 'operatorGateSignedOut')}</p>
                <div class="actions">
                  <a class="admin-primary admin-gate-link" href="#/auth">{label(props.signedIn ? 'navAccount' : 'signIn')}</a>
                </div>
              </div>
            </section>
          </Show>
        }
      >
        <section class="admin-card people stagger-in" style={{ '--i': 0 }} aria-labelledby="operator-requests">
          <div class="admin-card-head">
            <span class="admin-icon" aria-hidden="true"><Building2 size={18} /></span>
            <div>
              <h2 id="operator-requests">{label('operatorRequests')}</h2>
              <p class="muted">{label('operatorRequestsAbout')}</p>
            </div>
          </div>
          <div class="operator-filter">
            <Select
              label={label('operatorShow')}
              class="people-role operator-status"
              value={status()}
              onChange={(value) => { setRequestCursor(''); setRejecting(''); setStatus(value as InstitutionRequest['status']); }}
              options={statusOptions()}
            />
          </div>
          <Show when={requests.loading && !requests()}><LoadingStatus>{label('operatorRequestsLoading')}</LoadingStatus><SkeletonLines lines={3} /></Show>
          <Show when={requests.error}><p role="alert" class="notice admin-notice">{label(problemKey(requests.error))}</p></Show>
          <Show when={reissued()} keyed>
            {(result) => (
              <div class="people-issued" data-emailed={result.emailed ? 'true' : 'false'} role="group" aria-label={label('operatorIssuedFor', { name: result.name })}>
                <p class="people-issued-state" role={result.emailed ? 'status' : 'alert'}>{label(result.emailed ? 'operatorIssuedEmailed' : 'operatorIssuedNotEmailed', { name: result.name })}</p>
                <label for="operator-issued-link">{label('authInvitationLink')}</label>
                <input id="operator-issued-link" readOnly value={result.link} aria-describedby="operator-issued-note" onFocus={(e) => e.currentTarget.select()} />
                <p class="admin-hint" id="operator-issued-note">{label('inviteLinkOnce')}</p>
                <button type="button" class="admin-quiet" onClick={() => setReissued(undefined)}>{label('inviteDismiss')}</button>
              </div>
            )}
          </Show>
          <Show when={requests()}>
            <ul class="people-list operator-requests" aria-label={label('operatorRequests')}>
              <For each={requests()!.items} fallback={<li class="people-empty"><Building2 size={22} aria-hidden="true" /><span>{label('operatorRequestsEmpty')}</span></li>}>
                {(item) => <RequestCard item={item} />}
              </For>
            </ul>
            <Pagination cursor={requestCursor()} next={requests()?.next_cursor} change={setRequestCursor} label={label('operatorRequests')} />
          </Show>
        </section>
        <section class="admin-card people stagger-in" style={{ '--i': 1 }} aria-labelledby="operator-domains">
          <div class="admin-card-head">
            <span class="admin-icon" aria-hidden="true"><AtSign size={18} /></span>
            <div>
              <h2 id="operator-domains">{label('operatorDomains')}</h2>
              <p class="muted">{label('operatorDomainsAbout')}</p>
            </div>
          </div>
          <Show when={domains.loading && !domains()}><LoadingStatus>{label('operatorDomainsLoading')}</LoadingStatus><SkeletonLines lines={2} /></Show>
          <Show when={domains.error}><p role="alert" class="notice admin-notice">{label(problemKey(domains.error))}</p></Show>
          <Show when={domains()}>
            <ul class="people-list" aria-label={label('operatorDomains')}>
              <For each={domains()!.items.filter((domain) => !domain.verified)} fallback={<li class="people-empty"><AtSign size={22} aria-hidden="true" /><span>{label('operatorDomainsEmpty')}</span></li>}>
                {(domain) => (
                  <li class="people-row">
                    <div class="people-who">
                      <span class="people-name">@{domain.domain}</span>
                      <span class="people-detail">
                        {label('operatorClaimedBy', { institution: domain.institution_name })} · {label('addedOn', { date: formatDate(domain.created_at, props.lang) })}
                      </span>
                    </div>
                    <div class="people-actions">
                      <button type="button" class="admin-quiet" disabled={busy()} aria-label={label('operatorVerifyNamed', { domain: domain.domain })} onClick={() => setVerifying(domain.domain)}>{label('operatorVerify')}</button>
                    </div>
                    <Show when={verifying() === domain.domain}>
                      <div class="confirm-row" role="group" aria-label={label('operatorVerifyYes')}>
                        <p>{label('operatorVerifyConfirm', { domain: domain.domain, institution: domain.institution_name })}</p>
                        <div class="actions">
                          <button type="button" class="admin-primary" disabled={busy()} onClick={() => void verify(domain)}>{label('operatorVerifyYes')}</button>
                          <button type="button" disabled={busy()} onClick={() => setVerifying('')}>{label('cancel')}</button>
                        </div>
                      </div>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
            <Pagination cursor={domainCursor()} next={domains()?.next_cursor} change={setDomainCursor} label={label('operatorDomains')} />
          </Show>
        </section>
        <Show when={failed() && message()}><p role="alert" class="admin-message" data-tone="problem">{message()}</p></Show>
        <p role="status" class="admin-message" ref={line} tabIndex={-1}>{failed() ? '' : message()}</p>
      </Show>
    </div>
  );

  function RequestCard(card: { item: InstitutionRequest }) {
    const id = createUniqueId();
    const item = card.item;
    let form: HTMLFormElement | undefined;
    return (
      <li class="people-row operator-request">
        <div class="people-who">
          <span class="people-name">{item.name}</span>
          <span class="people-detail">{label('operatorRequested', { date: formatDate(item.created_at, props.lang) })}</span>
        </div>
        <dl class="operator-facts">
          <dt>{label('operatorWebsite')}</dt>
          <dd>
            <Show when={safeLink(item.website)} fallback={item.website}>
              {(url) => <a href={url()} target="_blank" rel="noopener noreferrer">{item.website}</a>}
            </Show>
          </dd>
          <dt>{label('emailDomainLabel')}</dt>
          <dd>@{item.email_domain}</dd>
          <dt>{label('operatorContact')}</dt>
          <dd>{item.contact_name}{item.role_title ? `, ${item.role_title}` : ''} · {item.contact_email}</dd>
          <Show when={item.message}>
            <dt>{label('operatorMessage')}</dt>
            <dd class="operator-message">{item.message}</dd>
          </Show>
          <Show when={item.decided_at}>
            <dt>{label(item.status === 'approved' ? 'operatorStatusApproved' : 'operatorStatusRejected')}</dt>
            <dd>{label('operatorDecided', { date: formatDate(item.decided_at!, props.lang) })}</dd>
          </Show>
          <Show when={item.decision_reason}>
            <dt>{label('operatorDecisionReason')}</dt>
            <dd class="operator-message">{item.decision_reason}</dd>
          </Show>
        </dl>
        <Show when={item.status === 'pending'}>
          <form class="people-form operator-decision" ref={form} noValidate onSubmit={(event) => {
            // Enter in a text field submits this form. While the reject confirmation is open the operator is
            // rejecting, so Enter must never approve (code review 16 Dec 2026, M1); it does nothing then.
            event.preventDefault();
            if (rejecting() === item.id) return;
            decide(item, 'approve', event.currentTarget);
          }}>
            <div class="people-field">
              <label for={`${id}-slug`}>{label('operatorSlug')}</label>
              <input
                id={`${id}-slug`}
                name="slug"
                value={suggestSlug(item.email_domain) || suggestSlug(item.name)}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                maxLength={40}
                required
                aria-invalid={slugProblem() === item.id ? 'true' : undefined}
                aria-describedby={`${id}-slug-hint${slugProblem() === item.id ? ` ${id}-slug-error` : ''}`}
                onInput={() => setSlugProblem('')}
              />
              <p class="admin-hint" id={`${id}-slug-hint`}>{label('operatorSlugHint')}</p>
              <Show when={slugProblem() === item.id}><p class="people-error" id={`${id}-slug-error`} role="alert">{label('operatorSlugInvalid')}</p></Show>
            </div>
            <div class="people-field">
              <label for={`${id}-reason`}>{label('operatorReason')}</label>
              <input id={`${id}-reason`} name="reason" maxLength={1000} autocomplete="off"
                onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
            </div>
            <div class="actions">
              <button class="admin-primary" type="submit" disabled={busy()} aria-label={label('operatorApproveNamed', { name: item.name })}>{label('operatorApprove')}</button>
              <button type="button" class="admin-quiet" disabled={busy()} aria-label={label('operatorRejectNamed', { name: item.name })} onClick={() => setRejecting(item.id)}>{label('operatorReject')}</button>
            </div>
            <Show when={rejecting() === item.id}>
              <div class="confirm-row" role="group" aria-label={label('operatorRejectYes')}>
                <p>{label('operatorRejectConfirm', { name: item.name })}</p>
                <div class="actions">
                  <button type="button" class="danger" disabled={busy()} onClick={() => form && decide(item, 'reject', form)}>{label('operatorRejectYes')}</button>
                  <button type="button" disabled={busy()} onClick={() => setRejecting('')}>{label('cancel')}</button>
                </div>
              </div>
            </Show>
          </form>
        </Show>
        <Show when={item.status === 'approved'}>
          <div class="operator-reissue">
            <p class="admin-hint" id={`${id}-reissue-hint`}>{label('operatorReissueHint')}</p>
            <div class="actions">
              <button type="button" class="admin-quiet" disabled={busy()} aria-describedby={`${id}-reissue-hint`}
                aria-label={label('operatorReissueNamed', { name: item.name })} onClick={() => reissue(item)}>{label('operatorReissue')}</button>
            </div>
          </div>
        </Show>
      </li>
    );
  }
}
