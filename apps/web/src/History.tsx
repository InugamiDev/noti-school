import { createSignal, For, Show } from 'solid-js';
import { LoadingStatus, SkeletonList } from './ui/Loader';
import { ChevronDown, ChevronRight, LogIn, MessageCircle, Trash2 } from 'lucide-solid';
import type { z } from 'zod';
import type { Schemas } from '@noti/contracts';
import { get, request, errorText, requestScope } from './api';
import { createRemoteResource } from './resource';
import Pagination from './Pagination';
import { scoped } from './App';
import { conversationTitle } from './questions';
import { relativeDate, formatDate, type Lang } from './ui/format';
import { t } from './ui/i18n';
import './ui/history.css';

type ConversationPage = z.infer<typeof Schemas.ConversationPage>;
type Conversation = ConversationPage['items'][number];

export const fallbackTitle = (created: string, lang: Lang = 'en') => `${t(lang, 'conversationFrom')} ${formatDate(created, lang)}`;

// intent: owner-scoped saved conversations. Each row opens the same answer workspace as a live
// conversation (#/answer/<id>), so reading, citing and continuing happen in one place.
export default function History(props: {
  institution: string;
  institutionName: (id: string) => string | undefined;
  setInstitution: (id: string) => void;
  historyLoading: boolean;
  historyError: unknown;
  history: ConversationPage | undefined;
  listCursor: string;
  setListCursor: (cursor: string) => void;
  /** Called when a row is opened so the workspace shows "All conversations" as its back link. */
  opening: () => void;
  lang: Lang;
  /** Whether a session exists, once that is known. Signed out, the page says so instead of "none yet". */
  session: 'unknown' | 'signedOut' | 'signedIn';
  /** The signed-in account belongs to the selected institution. */
  member: boolean;
}) {
  const label = (key: Parameters<typeof t>[1]) => t(props.lang, key);
  // intent: an empty list must not read as "you have never asked anything" to someone who is only
  // signed out (review finding, 24 Nov 2026). status: done | confidence: high
  return (
    <div class="page history" lang={props.lang}>
      <h1 tabIndex={-1}>{label('historyTitle')}</h1>
      <Show
        when={props.session !== 'signedOut'}
        fallback={
          <div class="history-empty history-signed-out">
            <LogIn size={28} aria-hidden="true" />
            <h2>{label('historySignedOut')}</h2>
            <p>{label('historySignedOutBody')}</p>
            <a class="primary" href="#/auth">{label('signIn')}</a>
          </div>
        }
      >
      <p class="muted">{label('historyIntro')}</p>
      <Show when={!props.historyError && (props.historyLoading || props.session === 'unknown')}>
        <LoadingStatus>{label('historyLoading')}</LoadingStatus>
        <SkeletonList rows={3} />
      </Show>
      <Show when={props.historyError}>
        <p role="alert" class="notice">{errorText(props.historyError, props.lang)}</p>
      </Show>
      <ol class="conversation-list">
        <For
          each={props.history?.items}
          fallback={
            <Show when={!props.historyLoading && !props.historyError && props.session === 'signedIn'}>
              <li class="history-empty">
                <MessageCircle size={28} aria-hidden="true" />
                <p>{label(props.member ? 'historyEmpty' : 'historyNoAccess')}</p>
                <a class="primary" href="#/">{label('askQuestion')}</a>
              </li>
            </Show>
          }
        >
          {(row, i) => (
            <ConversationRow
              row={row}
              index={i()}
              lang={props.lang}
              institutionName={props.institutionName}
              open={() => {
                props.setInstitution(row.institution_id);
                props.opening();
              }}
            />
          )}
        </For>
      </ol>
      <Pagination
        cursor={props.listCursor}
        next={props.history?.next_cursor}
        change={props.setListCursor}
        label={label('historyPages')}
      />
      </Show>
    </div>
  );
}

function ConversationRow(props: {
  row: Conversation;
  index: number;
  lang: Lang;
  institutionName: (id: string) => string | undefined;
  open: () => void;
}) {
  // Titles come from questions asked in this tab; otherwise the first answer previews the topic.
  const [preview] = createRemoteResource(
    () => ({ institution: props.row.institution_id, id: props.row.id }),
    (key) => get(scoped(key.institution, '/conversations/{conversation_id}/answers', { conversation_id: key.id }), 'AnswerPage'),
  );
  // The API returns the owner's own question; the in-tab memory covers an answer still in flight.
  const known = () => conversationTitle(props.row.id) ?? preview()?.items[0]?.question;
  const firstClaim = () => preview()?.items[0]?.claims[0]?.text;
  // intent: every row reads the same way: a title, then one line about the answer. Without the
  // question, the answer's first claim becomes the title instead of a bare date; an answer without
  // claims says "Not enough evidence". status: done | confidence: high
  const title = () => known() ?? firstClaim();
  const snippet = () =>
    !known()
      ? undefined
      : firstClaim() ?? (preview()?.items[0]?.status === 'abstained' ? t(props.lang, 'notEnoughEvidence') : undefined);
  const turns = () => preview()?.items.length;
  return (
    <li class="stagger-in" style={{ '--i': props.index }}>
      <a class="conversation-row" href={`#/answer/${props.row.id}`} onClick={props.open}>
        <span class="conversation-text">
          <strong>{title() ?? fallbackTitle(props.row.created_at, props.lang)}</strong>
          <Show when={snippet()}>
            <span class="conversation-snippet">{snippet()}</span>
          </Show>
          <small>
            {relativeDate(props.row.created_at, props.lang)}
            {props.institutionName(props.row.institution_id) ? ` · ${props.institutionName(props.row.institution_id)}` : ''}
            {turns() ? ` · ${turns()}${preview()?.next_cursor ? '+' : ''} ${t(props.lang, turns() === 1 ? 'answerOne' : 'answersCount')}` : ''}
          </small>
        </span>
        <ChevronRight size={18} aria-hidden="true" />
        <span class="sr-only">{t(props.lang, 'historyOpen')}</span>
      </a>
    </li>
  );
}

/** "Remove from history" with an inline confirmation; used by the answer workspace. */
export function DeleteConversation(props: {
  institution: string;
  id: string;
  deleted: (conversationId: string) => void;
  refreshHistory: () => unknown;
  lang?: Lang;
}) {
  const label = (key: Parameters<typeof t>[1]) => t(props.lang, key);
  const [confirming, setConfirming] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);
  const [error, setError] = createSignal('');
  let keep: HTMLButtonElement | undefined;
  const remove = async () => {
    if (deleting()) return;
    setDeleting(true);
    setError('');
    const owner = requestScope(),
      deleted = props.id;
    try {
      await request(
        scoped(props.institution, '/conversations/{conversation_id}', { conversation_id: deleted }),
        null,
        { method: 'DELETE' },
      );
      if (owner.aborted) return;
      props.deleted(deleted);
      await props.refreshHistory();
      if (owner.aborted) return;
      location.hash = '/history';
    } catch (e) {
      if (!owner.aborted) setError(errorText(e, props.lang));
    } finally {
      setDeleting(false);
    }
  };
  return (
    <details class="danger-zone">
      <summary>
        <Trash2 size={16} aria-hidden="true" />
        <span>{label('historyRemove')}</span>
        <ChevronDown size={16} class="danger-chevron" aria-hidden="true" />
      </summary>
      <p>{label('historyRemoveAbout')}</p>
      <Show
        when={!confirming()}
        fallback={
          <div class="confirm-row" role="group" aria-label={label('historyDeleteConfirm')}>
            <p>{label('historyDeleteAsk')}</p>
            <div class="actions">
              <button class="danger" disabled={deleting()} onClick={() => void remove()}>
                <Trash2 size={16} /> {label(deleting() ? 'historyDeleting' : 'historyDeleteYes')}
              </button>
              <button type="button" ref={keep} disabled={deleting()} onClick={() => setConfirming(false)}>
                {label('keep')}
              </button>
            </div>
          </div>
        }
      >
        <button
          class="danger"
          onClick={() => {
            setConfirming(true);
            queueMicrotask(() => keep?.focus());
          }}
        >
          <Trash2 size={16} /> {label('historyDelete')}
        </button>
      </Show>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
    </details>
  );
}
