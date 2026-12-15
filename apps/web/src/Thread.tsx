import { For, Show, type JSX } from 'solid-js';
import { BookOpen, Globe, SearchX } from 'lucide-solid';
import type { AnswerOutput } from '@noti/contracts';
import { fill, t, tx } from './ui/i18n';
import { get } from './api';
import { createRemoteResource } from './resource';
import { scoped } from './App';
import type { Lang } from './ui/format';
import { ConfidenceDetails, ConfidenceTag } from './ui/Confidence';
import { FetchedDate, OriginTag } from './ui/Origin';
import { confidenceLevel, sentenceKey } from './ui/confidence-level';
import './ui/thread.css';

export type Turn = { key: string; question: string | undefined; answer?: AnswerOutput };

/** Intake or cohort wording in a cited passage: "K2025", "khóa 2021", "trở về trước", "intake", "cohort". */
const COHORT = /\bK\s?20\d{2}\b|khóa\s*(?:tuyển|\d)|trở về trước|\bintakes?\b|\bcohorts?\b/i;
const statusKey = (status: AnswerOutput['status']) =>
  status === 'abstained' ? 'notEnoughEvidence' : status === 'qualified' ? 'answerWithLimits' : 'answerWithSources';

/** Hover/focus on a chip or card marks its evidence id "hot", so both ends of the link light up. */
export type Linking = {
  citation?: string;
  setCitation?: (id: string) => void;
  hot?: string;
  setHot?: (id: string) => void;
};
const hotHandlers = (props: Linking, id: string) => ({
  onMouseEnter: () => props.setHot?.(id),
  onMouseLeave: () => props.setHot?.(''),
  onFocus: () => props.setHot?.(id),
  onBlur: () => props.setHot?.(''),
});

/** One question and its answer. Citation chips are numbered by their order in the answer's evidence. */
export function TurnView(
  props: Linking & {
    turn: Turn;
    /** Position in a list, for staggered entrances. */
    index?: number;
    /** Name of the school whose staff have not reviewed web pages; omitted when unknown. */
    school?: string | undefined;
    /** The answer was asked in the reader's private space, which has no staff. */
    personal?: boolean;
    /** An earlier answer in this conversation already showed the web-pages note. */
    hideWebNotice?: boolean;
    /** The page title already shows this question, so the bubble would repeat it. */
    hideQuestion?: boolean;
    /** Interface language for labels; the answer text keeps its own language (WCAG 3.1.2). */
    ui?: Lang | undefined;
    children?: JSX.Element;
  },
) {
  const answer = () => props.turn.answer;
  const lang = () => answer()?.language;
  // intent: labels follow the interface language, answer prose keeps lang={answer language}, so a Vietnamese
  // answer under an English interface reads Vietnamese text inside English chrome (council, 15 Dec 2026).
  const ui = () => props.ui ?? answer()?.language;
  // Web pages are never presented as approved: any cited web evidence adds the notice.
  const webNotice = () => {
    const a = answer();
    if (props.hideWebNotice || !a?.evidence.some((e) => e.origin === 'web')) return '';
    // A label like the others: interface language, inside the container marked lang={ui()}.
    const l = ui() ?? a.language;
    if (props.personal) return t(l, 'webNoticePersonal');
    return props.school
      ? fill(t(l, 'webNotice'), { school: props.school })
      : t(l, 'webNoticeGeneric');
  };
  const number = (id: string) => (answer()?.evidence.findIndex((e) => e.id === id) ?? -1) + 1;
  return (
    <article
      class="turn"
      data-key={props.turn.key}
      classList={{ 'stagger-in': props.index !== undefined }}
      style={props.index !== undefined ? { '--i': props.index } : undefined}
      data-status={answer()?.status}
    >
      <Show when={!props.hideQuestion && props.turn.question}>
        <div class="turn-question" tabIndex={-1}>
          <span class="sr-only">{t(ui(), 'youAsked')}: </span>
          <p lang={lang()}>{props.turn.question}</p>
        </div>
      </Show>
      <Show when={answer()}>
        {(a) => (
          <div class="turn-answer" lang={ui()}>
            <p class="answer-status" data-status={a().status}>{t(ui(), statusKey(a().status))}</p>
            <Show when={a().confidence !== null ? { value: a().confidence! } : undefined} keyed>
              {(overall) => (
                <p class="answer-confidence">
                  <ConfidenceTag value={overall.value} lang={ui()} />
                  <span>{t(ui(), sentenceKey[confidenceLevel(overall.value)])}</span>
                </p>
              )}
            </Show>
            {/* intent: a cited passage that names an intake or cohort may not bind this student; say so in one
                fixed line until applicability data exists (council, 15 Dec 2026). status: done | confidence: medium */}
            <Show when={a().status !== 'abstained' && a().evidence.some((e) => COHORT.test(`${e.title} ${e.quote}`))}>
              <p class="answer-note cohort-note" role="note">{t(ui(), 'cohortHedge')}</p>
            </Show>
            <Show when={webNotice()}>
              {(notice) => (
                <p class="web-notice" role="note">
                  <Globe size={16} aria-hidden="true" />
                  <span>{notice()}</span>
                </p>
              )}
            </Show>
            <Show
              when={a().status !== 'abstained'}
              fallback={
                <div class="abstain">
                  <SearchX size={22} aria-hidden="true" />
                  <div>
                    <h3 class="abstain-title">{t(ui(), 'abstainTitle')}</h3>
                    <p lang={a().explanation ? a().language : ui()}>{a().explanation || t(ui(), 'noCoverage')}</p>
                    <p class="abstain-next">{t(ui(), 'nextSteps')}</p>
                    {/* intent: next steps are actions, not a bullet list; the office line stays plain text because
                        no verified office contact exists yet. status: done | confidence: high */}
                    <div class="abstain-actions">
                      <a class="abstain-action" href="#/sources">{t(ui(), 'browseSources')}</a>
                      <button
                        type="button"
                        class="abstain-action"
                        onClick={() => {
                          const box = document.getElementById('question') as HTMLTextAreaElement | null;
                          box?.focus();
                          box?.scrollIntoView({ block: 'center' });
                        }}
                      >
                        {t(ui(), 'rephrase')}
                      </button>
                    </div>
                    <p class="abstain-office">{t(ui(), 'askOffice')}.</p>
                    <SearchedDocuments institution={a().institution_id} lang={ui() ?? a().language} />
                  </div>
                </div>
              }
            >
              <For each={a().claims}>
                {(claim) => (
                  <p class="claim" lang={a().language}>
                    {claim.text}
                    <span class="citation-buttons">
                      <For each={claim.evidence_ids}>
                        {(id) => (
                          <Show
                            when={props.setCitation}
                            fallback={<span class="citation-chip">{number(id)}</span>}
                          >
                            <button
                              title={t(ui(), 'openCitation')}
                              aria-label={`Open source citation ${number(id)}`}
                              aria-pressed={props.citation === id}
                              data-hot={props.hot === id && props.citation !== id ? 'true' : undefined}
                              onClick={() => props.setCitation?.(id)}
                              {...hotHandlers(props, id)}
                            >
                              <BookOpen size={14} />
                              {number(id)}
                            </button>
                          </Show>
                        )}
                      </For>
                    </span>
                    {/* With one claim the overall score above is the same number; show it once. */}
                    {/* A claim shows its own confidence only when it differs in level from the answer's overall score. */}
                    <Show when={claim.confidence !== null && (a().confidence === null || confidenceLevel(claim.confidence!) !== confidenceLevel(a().confidence!))}>
                      <ConfidenceTag class="claim-confidence" value={claim.confidence} lang={ui()} />
                    </Show>
                  </p>
                )}
              </For>
              <Show when={a().explanation}>
                <p class="answer-note" lang={a().language}>{a().explanation}</p>
              </Show>
            </Show>
            {props.children}
          </div>
        )}
      </Show>
    </article>
  );
}

/** Numbered source cards for one answer, matching the chip numbers in the answer text. */
export function SourceList(
  props: Linking & {
    answer: AnswerOutput;
    /** The answer belongs to the reader's private space, where a kept page reads "Saved by you". */
    personal?: boolean | undefined;
    /** Interface language for labels. */
    ui?: Lang | undefined;
  },
) {
  const lang = () => props.ui ?? props.answer.language;
  return (
    <ol class="source-list">
      <For each={props.answer.evidence}>
        {(e, i) => {
          const body = () => (
            <>
              <span class="source-number" aria-hidden="true">{i() + 1}</span>
              <span>
                {e.title}
                <small>
                  {e.version_label} ·{' '}
                  {e.locator.page ? `${t(lang(), 'page')} ${e.locator.page}` : e.locator.section}
                </small>
              </span>
            </>
          );
          return (
            <li data-evidence={e.id}>
              <Show when={props.setCitation} fallback={<div class="source-citation static">{body()}</div>}>
                <button
                  class="source-citation"
                  aria-pressed={props.citation === e.id}
                  data-hot={props.hot === e.id && props.citation !== e.id ? 'true' : undefined}
                  onClick={() => props.setCitation?.(e.id)}
                  {...hotHandlers(props, e.id)}
                >
                  {body()}
                </button>
              </Show>
              <div class="source-meta">
                <OriginTag origin={e.origin} domain={e.domain} lang={lang()} personal={props.personal} />
                <Show when={e.origin === 'web'}>
                  <FetchedDate at={e.retrieved_at} lang={lang()} />
                </Show>
                <ConfidenceDetails confidence={e.confidence} lang={lang()} />
              </div>
            </li>
          );
        }}
      </For>
    </ol>
  );
}

const SHOWN = 5;
/** What an abstained answer searched: the institution's current approved documents, so the reader
 *  can judge whether the gap is a missing document or a question the documents do not cover. */
function SearchedDocuments(props: { institution: string; lang: Lang }) {
  const [page] = createRemoteResource(
    () => props.institution,
    (institution) => get(scoped(institution, '/sources') + '?limit=20', 'SourcePage'),
  );
  const current = () => page()?.items.filter((s) => s.current_version_id !== null && s.institution_id === props.institution) ?? [];
  return (
    <Show when={page()}>
      <Show
        when={current().length}
        fallback={<p class="abstain-searched">{tx(props.lang, 'This collection has no approved documents yet.', 'Bộ tài liệu này chưa có tài liệu nào được duyệt.')}</p>}
      >
        {/* Collapsed: the list matters only to a reader judging whether a document is missing. */}
        <details class="abstain-searched">
          <summary>
            {tx(props.lang, `Documents checked (${current().length}${page()?.next_cursor ? '+' : ''})`, `Tài liệu đã kiểm tra (${current().length}${page()?.next_cursor ? '+' : ''})`)}
          </summary>
          <ul>
            <For each={current().slice(0, SHOWN)}>
              {(source) => (
                <li>
                  <a href={`#/sources/${source.id}`}>{source.title}</a>
                </li>
              )}
            </For>
          </ul>
        </details>
      </Show>
    </Show>
  );
}
