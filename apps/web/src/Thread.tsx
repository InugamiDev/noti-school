import { createSignal, createUniqueId, For, Show, type JSX } from 'solid-js';
import { ChevronDown, FileCheck2, FileWarning, Globe, SearchX } from 'lucide-solid';
import type { AnswerOutput } from '@noti/contracts';
import { fill, t } from './ui/i18n';
import { ConfidenceDetails, ConfidenceTag } from './ui/Confidence';
import { FetchedDate, OriginTag } from './ui/Origin';
import { confidenceLevel, sentenceKey } from './ui/confidence-level';
import './ui/thread.css';

export type Turn = { key: string; question: string | undefined; answer?: AnswerOutput };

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

type AnswerEvidence = AnswerOutput['evidence'][number];
/** "p. 12" or the section name; the page label follows the answer's language (p. / tr.). */
export const locatorText = (e: AnswerEvidence, lang: AnswerOutput['language'] | undefined) =>
  e.locator.page ? `${t(lang, 'pageShort')} ${e.locator.page}` : (e.locator.section ?? '');
/** Document, version and locator in one line, for a chip's name and a quote's caption. */
export const citationName = (e: AnswerEvidence, lang: AnswerOutput['language'] | undefined) =>
  [e.title, e.version_label, locatorText(e, lang)].filter(Boolean).join(', ');
const statusIcon = { answered: FileCheck2, qualified: FileWarning, abstained: SearchX } as const;
/** How many quoted passages are shown under an answer before the rest are left to the sources list. */
const QUOTES_SHOWN = 3;

/** "Why this answer": what the confidence is, what was found, and the standing limit. Open by
 *  default when support is not strong, so a weak answer explains itself without a click. */
function WhyAnswer(props: { answer: AnswerOutput; personal?: boolean | undefined }) {
  const id = `why-${createUniqueId()}`;
  const a = () => props.answer;
  const [open, setOpen] = createSignal(a().confidence !== null && confidenceLevel(a().confidence!) !== 'high');
  const web = () => a().evidence.filter((e) => e.origin === 'web').length;
  const found = () =>
    fill(t(a().language, props.personal ? 'whyFoundPersonal' : 'whyFound'), {
      approved: String(a().evidence.length - web()),
      web: String(web()),
    });
  return (
    <div class="why-answer">
      <button type="button" class="why-toggle" aria-expanded={open()} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        {t(a().language, 'whyThisAnswer')}
        <ChevronDown class="why-chevron" size={14} aria-hidden="true" />
      </button>
      <div id={id} class="why-panel" hidden={!open()}>
        <Show when={a().confidence !== null ? { value: a().confidence! } : undefined} keyed>
          {(overall) => (
            <p class="answer-confidence">
              <ConfidenceTag value={overall.value} lang={a().language} />
              <span>{t(a().language, sentenceKey[confidenceLevel(overall.value)])}</span>
            </p>
          )}
        </Show>
        <Show when={a().evidence.length}>
          <p>{found()}</p>
        </Show>
        <p>{t(a().language, 'whyLimit')}</p>
      </div>
    </div>
  );
}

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
    children?: JSX.Element;
  },
) {
  const answer = () => props.turn.answer;
  const lang = () => answer()?.language;
  // Web pages are never presented as approved: any cited web evidence adds the notice.
  const webNotice = () => {
    const a = answer();
    if (!a?.evidence.some((e) => e.origin === 'web')) return '';
    if (props.personal) return t(a.language, 'webNoticePersonal');
    return props.school
      ? fill(t(a.language, 'webNotice'), { school: props.school })
      : t(a.language, 'webNoticeGeneric');
  };
  const number = (id: string) => (answer()?.evidence.findIndex((e) => e.id === id) ?? -1) + 1;
  const evidenceFor = (id: string) => answer()?.evidence.find((e) => e.id === id);
  // Passages the claims actually cite, in the order they are numbered.
  const cited = () => {
    const a = answer();
    if (!a) return [];
    const used = new Set(a.claims.flatMap((claim) => claim.evidence_ids));
    return a.evidence.filter((e) => used.has(e.id));
  };
  return (
    <article
      class="turn"
      data-key={props.turn.key}
      classList={{ 'stagger-in': props.index !== undefined }}
      style={props.index !== undefined ? { '--i': props.index } : undefined}
      data-status={answer()?.status}
    >
      <Show when={props.turn.question}>
        <div class="turn-question" tabIndex={-1}>
          <span class="turn-label">{t(lang(), 'youAsked')}<span class="sr-only">: </span></span>
          <p lang={lang()}>{props.turn.question}</p>
        </div>
      </Show>
      <Show when={answer()}>
        {(a) => (
          <div class="turn-answer" lang={a().language}>
            <div class="answer-head">
              <p class="answer-status" data-status={a().status}>
                {(() => {
                  const Icon = statusIcon[a().status];
                  return <Icon size={16} aria-hidden="true" />;
                })()}
                {t(a().language, statusKey(a().status))}
              </p>
              <WhyAnswer answer={a()} personal={props.personal} />
            </div>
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
                    <p>{a().explanation || t(a().language, 'noCoverage')}</p>
                    <p class="abstain-next">{t(a().language, 'nextSteps')}</p>
                    <ul>
                      <li><a class="text-link" href="#/sources">{t(a().language, 'browseSources')}</a></li>
                      <li>{t(a().language, 'rephrase')}</li>
                      <li>{t(a().language, 'askOffice')}</li>
                    </ul>
                  </div>
                </div>
              }
            >
              <h3 class="answer-part">{t(a().language, 'partShortAnswer')}</h3>
              <For each={a().claims}>
                {(claim) => (
                  <p class="claim">
                    {claim.text}
                    <span class="citation-buttons">
                      <For each={claim.evidence_ids}>
                        {(id) => (
                          <Show
                            when={props.setCitation}
                            fallback={<span class="citation-chip">{number(id)}</span>}
                          >
                            <button
                              title={evidenceFor(id) ? citationName(evidenceFor(id)!, a().language) : t(a().language, 'openCitation')}
                              aria-label={`Open source citation ${number(id)}${evidenceFor(id) ? `: ${citationName(evidenceFor(id)!, a().language)}` : ''}`}
                              aria-pressed={props.citation === id}
                              data-hot={props.hot === id && props.citation !== id ? 'true' : undefined}
                              onClick={() => props.setCitation?.(id)}
                              {...hotHandlers(props, id)}
                            >
                              {number(id)}
                            </button>
                          </Show>
                        )}
                      </For>
                    </span>
                    <Show when={claim.confidence !== null}>
                      <ConfidenceTag class="claim-confidence" value={claim.confidence} lang={a().language} />
                    </Show>
                  </p>
                )}
              </For>
              <Show when={cited().length}>
                <h3 class="answer-part">{t(a().language, 'partQuotes')}</h3>
                <For each={cited().slice(0, QUOTES_SHOWN)}>
                  {(e) => (
                    <figure class="quote-card" data-origin={e.origin}>
                      <span class="cite-number" aria-hidden="true">{number(e.id)}</span>
                      <blockquote>{e.quote}</blockquote>
                      <figcaption>
                        <span class="quote-source">
                          <span class="quote-title">{e.title}</span>
                          <span class="locator">
                            {e.version_label} · {locatorText(e, a().language)}
                          </span>
                        </span>
                        <Show when={props.setCitation}>
                          <button
                            type="button"
                            class="link-button quote-open"
                            aria-label={`${t(a().language, 'viewInContext')}: ${number(e.id)}, ${e.title}`}
                            onClick={() => props.setCitation?.(e.id)}
                          >
                            {t(a().language, 'viewInContext')}
                          </button>
                        </Show>
                      </figcaption>
                    </figure>
                  )}
                </For>
                <Show when={cited().length > QUOTES_SHOWN}>
                  <p class="quote-more">
                    {fill(t(a().language, 'quotesMore'), { count: String(cited().length - QUOTES_SHOWN) })}
                  </p>
                </Show>
              </Show>
              <Show when={a().explanation}>
                <h3 class="answer-part">{t(a().language, 'partConditions')}</h3>
                <p class="answer-note">{a().explanation}</p>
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
  },
) {
  const lang = () => props.answer.language;
  return (
    <ol class="source-list">
      <For each={props.answer.evidence}>
        {(e, i) => {
          const body = () => (
            <>
              <span class="source-number" aria-hidden="true">{i() + 1}</span>
              <span class="source-name">
                {e.title}
                <small class="locator">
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
