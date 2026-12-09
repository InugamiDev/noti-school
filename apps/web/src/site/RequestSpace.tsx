import { createSignal, createUniqueId, For, Show } from 'solid-js';
import { Building2, CircleCheck } from 'lucide-solid';
import { post, RequestError } from '../api';
import { problemKey, saasEndpoint } from '../saas';
import { readRequest, type Field, type Problem } from './request';
import { Loader } from '../ui/Loader';
import { fill, t, type StringKey } from '../ui/i18n';
import type { Lang } from '../ui/format';

// intent: a university asks for its own space (owner decision 2026-11-24). The form sends an
// InstitutionRequestCreate to the public endpoint; a platform operator decides. The contact address
// must be at the claimed email domain, because the administrator invitation mailed there is what
// proves control of a university mailbox (the database enforces the same rule). Nothing is sent
// until the form is submitted, and a success is reported only for the server's 201.
// status: done | next: rehearse against the Rust endpoint and its per-visitor rate limit
// confidence: medium (verified against route mocks and the synthetic demo server only)
const fields: { name: Field; label: StringKey; hint?: StringKey; type?: string; autocomplete?: string; inputmode?: 'url' | 'email'; maxLength: number; optional?: boolean }[] = [
  { name: 'name', label: 'requestName', autocomplete: 'organization', maxLength: 200 },
  { name: 'website', label: 'requestWebsite', hint: 'requestWebsiteHint', type: 'url', inputmode: 'url', autocomplete: 'url', maxLength: 500 },
  { name: 'email_domain', label: 'requestDomain', hint: 'requestDomainHint', maxLength: 253 },
  { name: 'contact_name', label: 'requestContactName', autocomplete: 'name', maxLength: 200 },
  // Name and role share a row; the university email runs full width so its rule reads on one line.
  { name: 'role_title', label: 'requestRole', autocomplete: 'organization-title', maxLength: 200, optional: true },
  { name: 'contact_email', label: 'requestContactEmail', hint: 'requestContactEmailHint', type: 'email', inputmode: 'email', autocomplete: 'email', maxLength: 254 },
];

export default function RequestSpace(props: { lang: Lang }) {
  const label = (key: StringKey) => t(props.lang, key);
  const id = createUniqueId();
  const [problems, setProblems] = createSignal<Partial<Record<Field, Problem>>>({});
  const [failure, setFailure] = createSignal<StringKey>();
  const [busy, setBusy] = createSignal(false);
  const [sent, setSent] = createSignal('');
  let form: HTMLFormElement | undefined;
  let doneTitle: HTMLHeadingElement | undefined;
  const said = (problem: Problem) => fill(label(problem.key), problem.values ?? {});
  async function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
    event.preventDefault();
    if (busy()) return;
    const data = new FormData(event.currentTarget);
    const raw = Object.fromEntries(['name', 'website', 'email_domain', 'contact_name', 'contact_email', 'role_title', 'message'].map((name) => [name, String(data.get(name) ?? '')])) as Record<Field, string>;
    const read = readRequest(raw);
    setProblems(read.problems);
    setFailure(undefined);
    if (!read.body) {
      setFailure('requestErrSummary');
      // The first field that needs attention takes focus, so the correction starts there.
      const first = [...fields.map((field) => field.name), 'message' as const].find((name) => read.problems[name]);
      queueMicrotask(() => form?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus());
      return;
    }
    setBusy(true);
    try {
      await post(saasEndpoint('/api/v1/institution-requests'), 'InstitutionRequestReceived', read.body);
      setSent(read.body.contact_email);
      queueMicrotask(() => doneTitle?.focus());
    } catch (error) {
      setFailure(error instanceof RequestError && (error.code === 'conflict' || error.status === 409) ? 'requestConflict' : problemKey(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section class="site-request" id="request-space" lang={props.lang} aria-labelledby={`${id}-title`}>
      <div class="site-request-intro">
        <Building2 size={28} aria-hidden="true" />
        <span class="site-label">{label('requestLabel')}</span>
        <h2 id={`${id}-title`}>{label('requestTitle')}</h2>
        <p>{label('requestAbout')}</p>
      </div>
      <Show
        when={!sent()}
        fallback={
          <div class="site-request-done" role="status">
            <CircleCheck size={26} aria-hidden="true" />
            <h3 tabIndex={-1} ref={doneTitle}>{label('requestDoneTitle')}</h3>
            <p>{fill(label('requestDoneBody'), { email: sent() })}</p>
            <p class="site-fine">{label('requestDoneNext')}</p>
            <button type="button" onClick={() => { setSent(''); setProblems({}); }}>{label('requestAnother')}</button>
          </div>
        }
      >
        <form class="site-request-form" ref={form} noValidate onSubmit={submit}>
          <For each={fields}>
            {(field) => (
              <div class="site-request-field" classList={{ 'site-request-wide': field.name === 'name' || field.name === 'contact_email' }}>
                <label for={`${id}-${field.name}`}>{label(field.label)}</label>
                <input
                  id={`${id}-${field.name}`}
                  name={field.name}
                  type={field.type ?? 'text'}
                  inputMode={field.inputmode}
                  autocomplete={field.autocomplete ?? 'off'}
                  autocapitalize={field.name === 'name' || field.name === 'contact_name' || field.name === 'role_title' ? undefined : 'off'}
                  spellcheck={false}
                  maxLength={field.maxLength}
                  required={!field.optional}
                  aria-required={field.optional ? undefined : 'true'}
                  aria-invalid={problems()[field.name] ? 'true' : undefined}
                  aria-describedby={[field.hint ? `${id}-${field.name}-hint` : '', problems()[field.name] ? `${id}-${field.name}-error` : ''].filter(Boolean).join(' ') || undefined}
                  onInput={() => { if (problems()[field.name]) setProblems((all) => ({ ...all, [field.name]: undefined })); }}
                />
                <Show when={field.hint}>
                  <p class="site-fine" id={`${id}-${field.name}-hint`}>{label(field.hint!)}</p>
                </Show>
                <Show when={problems()[field.name]} keyed>
                  {(problem) => <p class="site-request-error" id={`${id}-${field.name}-error`}>{said(problem)}</p>}
                </Show>
              </div>
            )}
          </For>
          <div class="site-request-field site-request-wide">
            <label for={`${id}-message`}>{label('requestMessage')}</label>
            <textarea
              id={`${id}-message`}
              name="message"
              rows={4}
              maxLength={2000}
              aria-invalid={problems().message ? 'true' : undefined}
              aria-describedby={problems().message ? `${id}-message-error` : undefined}
            />
            <Show when={problems().message} keyed>
              {(problem) => <p class="site-request-error" id={`${id}-message-error`}>{said(problem)}</p>}
            </Show>
          </div>
          <div class="site-request-actions site-request-wide">
            <button class="primary" type="submit" disabled={busy()}>
              <Show when={busy()}><Loader size="sm" /></Show>
              {label(busy() ? 'requestSending' : 'requestSubmit')}
            </button>
            <Show when={failure()} keyed>
              {(key) => <p class="site-request-error" role="alert">{label(key)}</p>}
            </Show>
          </div>
        </form>
      </Show>
    </section>
  );
}
