import {
  createComputed,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  on,
  onCleanup,
  untrack,
} from 'solid-js';
import { createRemoteResource as createResource, accessScope, setAccessScope } from './resource';
import {
  ArrowUp,
  ArrowRight,
  Pause,
  Play,
  School,
  X,
} from 'lucide-solid';
import {
  AskRequest,
  QUESTION_MAX_CHARACTERS,
  QUESTION_MAX_BYTES,
  type AnswerOutput,
  type Schemas,
} from '@noti/contracts';
import type { z } from 'zod';
import {
  get,
  post,
  readAnswer,
  errorText,
  loadDraft,
  saveDraft,
  loadDraftConversation,
  endpoint,
  takeAuthCallback,
  legacyInvitationHash,
  operationKey,
  clearOperations,
  retainOperations,
  retireOperation,
  forgetOperations,
  isDefinitiveOutcome,
  isAuthError,
} from './api';
import Archive from './Archive';
import Sources from './Sources';
import Auth from './Auth';
import Admin from './Admin';
import Operator from './Operator';
import { isSiteRoute, sitePages, SiteHeader, SiteFooter } from './site/SiteShell';
import { ScrollFx, Words, heroIntro } from './site/Flash';
import { fill, t, tx, type StringKey } from './ui/i18n';
import type { Lang } from './ui/format';
import { style, scrollTimeline } from './ui/style-flag';
import './ui/glass.css';
import MarketingPages from './site/MarketingPages';
import { HomeSections, MemberHome } from './site/Sections';
import './site/site.css';
import { pageSuffix } from './Pagination';
import AnswerView from './AnswerView';
import DocumentView from './DocumentView';
import History from './History';
import { Select } from './ui/Select';
import type { Turn } from './Thread';
import { detectLanguage, forgetQuestions, questionFor, rememberQuestion } from './questions';
import RecentQuestions from './RecentQuestions';
type Institution = z.infer<typeof Schemas.Institution>;
const institutionPath = '/api/v1/institutions/{institution_id}';
export const scoped = (institution: string, suffix: string, params: Record<string, string> = {}) =>
  endpoint(`${institutionPath}${suffix}`, { institution_id: institution, ...params });

// The hash carries a path and an optional query: #/answer/<conversation>?c=<citation>.
// Old or alternative addresses map onto their canonical route so saved links keep working.
const canonical = (path: string) => {
  if (path === '/account') return '/auth';
  const oldDetail = path.match(/^\/history\/([^/]+)$/);
  return oldDetail ? `/answer/${oldDetail[1]}` : path;
};
const readHash = () => {
  const [raw = '/', query = ''] = location.hash.slice(1).split('?');
  const path = canonical(raw || '/');
  return { path, query, redirected: path !== (raw || '/'), fromHistory: /^\/history\/./.test(raw) };
};
const writeHash = (path: string, query: string) =>
  window.history.replaceState(null, '', `#${path}${query ? `?${query}` : ''}`);
const citationParam = (query: string) => {
  const value = new URLSearchParams(query).get('c') ?? '';
  return /^[0-9a-f-]{1,64}$/i.test(value) ? value : '';
};
type NavigateEvent = Event & { navigationType?: string };

// intent: stable prompt-first HTML with truthful service state; status: implemented.
// intent: HCMIU suggestions are questions an approved document answers directly (checked against the
// stored passages on 16 Dec 2026: final/midterm exam notices HK I 2026-27, tuition notices, scholarship
// regulation 877/QĐ-ĐHQT, Chỉ thị 37 notice). Update them when those documents are archived.
const hcmiuSuggestions: Record<Lang, string[]> = {
  vi: [
    'Thi cuối kỳ học kỳ I năm học 2026-2027 diễn ra từ ngày nào đến ngày nào?',
    'Học phí mỗi học kỳ của ngành Công nghệ Sinh học khóa 2026 là bao nhiêu?',
    'Đến trễ bao nhiêu phút thì không được dự thi cuối kỳ?',
    'Điểm rèn luyện phải đạt loại gì để được xét học bổng học tập?',
  ],
  en: [
    'When is the Semester I 2026-2027 final exam period?',
    'How much is the tuition per semester for Biotechnology, intake 2026?',
    'How late can I arrive before I am not allowed into a final exam?',
    'How do I pay tuition at HCMIU?',
  ],
};

export default function App() {
  const readCallback = () => {
    // An older invitation link (#invitation=<token>) is rewritten to the account route as it is read.
    if (!location.hash.startsWith('#/auth') && !legacyInvitationHash(location.hash)) return undefined;
    const callback = takeAuthCallback(location.href);
    window.history.replaceState(null, '', callback.clean);
    return callback;
  };
  // Scrub credentials before creating resources, so same-origin requests cannot carry them in Referer.
  const [authCallback, setAuthCallback] = createSignal(readCallback());
  const initial = readHash();
  if (initial.redirected) writeHash(initial.path, initial.query);
  const [route, setRoute] = createSignal(initial.path);
  const [query, setQuery] = createSignal(initial.query);
  // Arriving from History gives the workspace an "All conversations" back link.
  const [origin, setOrigin] = createSignal<'home' | 'history'>(initial.fromHistory ? 'history' : 'home');
  const isAnswer = () => route() === '/answer' || route().startsWith('/answer/');
  // Back/forward restores the list position you left; fresh navigation starts at the top.
  const scrollMemory = new Map<string, number>();
  let traversing = false;
  let pendingScroll: number | undefined;
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  const onNavigate = (event: NavigateEvent) => {
    if (event.navigationType === 'traverse') traversing = true;
  };
  navigation?.addEventListener('navigate', onNavigate);
  onCleanup(() => navigation?.removeEventListener('navigate', onNavigate));
  const hash = () => {
    scrollMemory.set(route(), window.scrollY);
    setAuthCallback(readCallback());
    const next = readHash();
    if (next.redirected) writeHash(next.path, next.query);
    if (next.fromHistory) setOrigin('history');
    setRoute(next.path);
    setQuery(next.query);
    void refreshCapabilities();
    void refreshMe();
    cancel(false);
    clearTimeout(transitionTimer);
    setTransitioning(false);
    if (route() === '/') {
      setAnswer(undefined);
      setTurns([]);
      setConversation(undefined);
      saveDraft(draft(), draftOwner);
    }
    setCitation(isAnswer() ? citationParam(next.query) : '');
  };
  window.addEventListener('hashchange', hash);
  onCleanup(() => window.removeEventListener('hashchange', hash));
  // Keyboard: "/" jumps to the question box from anywhere outside a field.
  const shortcuts = (event: KeyboardEvent) => {
    if (event.key !== '/' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable)) return;
    event.preventDefault();
    const box = document.getElementById('question');
    if (box) box.focus();
    else location.hash = '/';
  };
  document.addEventListener('keydown', shortcuts);
  onCleanup(() => document.removeEventListener('keydown', shortcuts));
  const [capabilities, { refetch: refreshCapabilities }] = createResource(() =>
    get('/api/v1/capabilities', 'Capabilities'),
  );
  const [institutions, { refetch: reloadInstitutions }] = createResource(() =>
    get('/api/v1/institutions', 'InstitutionPage'),
  );
  const [me, { refetch: refreshMe, mutate: setMe }] = createResource(() => get('/api/v1/me', 'Me'));
  const revalidate = () => {
    if (document.visibilityState === 'visible') void refreshMe();
  };
  window.addEventListener('focus', revalidate);
  document.addEventListener('visibilitychange', revalidate);
  onCleanup(() => {
    window.removeEventListener('focus', revalidate);
    document.removeEventListener('visibilitychange', revalidate);
  });
  // Whether a session exists, as last settled. A background re-read keeps the previous answer, so
  // pages that depend on it do not flicker each time the tab regains focus.
  const [session, setSession] = createSignal<'unknown' | 'signedOut' | 'signedIn'>('unknown');
  createEffect(() => {
    if (me()) setSession('signedIn');
    else if (!me.loading) setSession('signedOut');
  });
  // Signed out for certain: the server said so. An outage or unreadable session is not a sign-out.
  const knownSignedOut = () => session() === 'signedOut' && isAuthError(me.error);
  const [institution, setInstitution] = createSignal('');
  // intent: every signed-in reader has one private space (institution kind "personal") beside the
  // schools. It is offered as "My space", created on first use, and never shown to another account.
  // status: done | next: a read endpoint for the space would let a reload restore it without the
  // create call | confidence: medium (the list endpoint may or may not include the reader's space)
  const [ownSpace, setOwnSpace] = createSignal<{ owner: string; space: Institution }>();
  const [spaceNote, setSpaceNote] = createSignal<{ kind: 'opening' | 'signin' } | { kind: 'error'; text: string }>();
  const schools = () => (institutions()?.items ?? []).filter((i) => i.kind !== 'personal');
  const personalSpace = () => {
    const session = me();
    if (!session) return undefined;
    const created = ownSpace();
    if (created?.owner === session.identity.user_id) return created.space;
    // A listed personal space counts only when this account is a member of it.
    return institutions()?.items.find(
      (i) => i.kind === 'personal' && session.memberships.some((m) => m.institution_id === i.id),
    );
  };
  const available = () => {
    const space = personalSpace();
    return space ? [...schools(), space] : schools();
  };
  createEffect(() => {
    if (!institutions()) return;
    const current = institution();
    if (current && available().some((i) => i.id === current)) return;
    const sessionKnown = !(me.loading && !me());
    if (!current) {
      const saved = readPreference('institution');
      if (available().some((i) => i.id === saved)) return void setInstitution(saved);
      // A saved private space can only be confirmed once the session is known.
      if (!sessionKnown && institutions()!.items.some((i) => i.id === saved && i.kind === 'personal')) return;
      const first = schools()[0];
      if (first) setInstitution(first.id);
      return;
    }
    // The selection is gone (signed out of a private space, or another account): fall back to a school.
    // A session read that only failed (offline, or cut short by a reload) is not a sign-out: falling
    // back then would also save the school as the preference and lose My space on the next load.
    const unread = !!me.error && !isAuthError(me.error);
    const first = schools()[0];
    if (first && sessionKnown && !institutions.loading && !unread) setInstitution(first.id);
  });
  const selected = () => available().find((i) => i.id === institution());
  const institutionLabel = (id: string) => {
    const item = available().find((i) => i.id === id);
    return item?.kind === 'personal' ? t(siteLanguage(), 'mySpace') : item?.name;
  };
  // #/sources/<source>/versions/<version> opens the in-app document reader.
  const documentRoute = () => {
    const parts = route().split('/');
    return parts[1] === 'sources' && parts[3] === 'versions' && parts[2] && parts[4]
      ? { source: parts[2], version: parts[4] }
      : undefined;
  };
  const demo = () => capabilities()?.mode === 'mock' || selected()?.coverage === 'synthetic_demo';
  // Server-reported answer availability. Unavailable blocks Ask; a failed read is shown but the
  // server remains the authority, so asking stays possible.
  const answerState = () => {
    if (capabilities.error) return { key: 'answersUnchecked' as StringKey, blocking: false };
    const answers = capabilities()?.answers;
    if (!answers || answers.state === 'available') return undefined;
    const reasons: Partial<Record<typeof answers.reason, StringKey>> = {
      budget_exhausted: 'answersPaused',
      not_configured: 'answersNotEnabled',
      paid_calls_disabled: 'answersNotEnabled',
      pricing_missing: 'answersPricing',
      provider_failed: 'answersTemporary',
      core_failed: 'answersTemporary',
      quota_exhausted: 'answersTemporary',
      no_approved_evidence: 'answersWaitingSources',
    };
    // A provider failure stays reported until the next successful call, but the server admits asks
    // again after a 30 s cooldown. Blocking Ask on it meant no call could ever clear it (16 Dec 2026).
    return {
      key: reasons[answers.reason] ?? ('answersUnavailable' as StringKey),
      blocking: answers.reason !== 'provider_failed',
    };
  };
  const answersUnavailable = () => !!answerState()?.blocking;
  // Questions also search the web by default (owner decision, 18 Nov 2026): there is no opt-in
  // toggle. Only a server that reports discovery as not available turns it off, so the waiting text
  // never claims a web search that cannot run.
  const discover = () => {
    const discovery = capabilities()?.discovery;
    return !discovery || discovery.state === 'available';
  };
  const answerNotice = (extra = '') => (
    <Show when={answerState()}>
      {(state) => (
        <p class={`answer-state ${extra}`} role="status" lang={siteLanguage()}>
          <span class="unavailable">{t(siteLanguage(), state().key)}</span> <a href="#/sources">{t(siteLanguage(), 'browseSources')}</a>
        </p>
      )}
    </Show>
  );
  createEffect(() => {
    if (institution()) writePreference('institution', institution());
  });
  const [draft, setDraft] = createSignal('');
  // A sample question replaces the draft; a draft the student typed stays one click away (Undo).
  const [replacedDraft, setReplacedDraft] = createSignal('');
  const updateDraft = (text: string) => {
    if (text !== draft()) setReplacedDraft('');
    setDraft(text);
    saveDraft(text, draftOwner, conversation());
    if (!languageChosen) {
      const detected = detectLanguage(text);
      if (detected) setLanguage(detected);
    }
  };
  // Set when the visitor picks a language by hand; reset after each question is sent.
  let languageChosen = false;
  const [paused, setPaused] = createSignal(readPreference('motion-paused') === 'true'),
    [zoom, setZoom] = createSignal(0),
    [transitioning, setTransitioning] = createSignal(false);
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const [reduced, setReduced] = createSignal(motionQuery.matches);
  const motionChange = () => setReduced(motionQuery.matches);
  motionQuery.addEventListener('change', motionChange);
  onCleanup(() => motionQuery.removeEventListener('change', motionChange));
  // Workspace pages get a quieter header and a slim footer. The account page is part of the public site
  // (owner feedback 2026-11-24: the sign-in screen must keep the full navigation).
  const appRoute = () => !isSiteRoute(route());
  const siteChrome = () => !appRoute() || route().startsWith('/auth');
  // intent: tab switches must not restart site motion (owner feedback 2026-11-24: lag on every refocus).
  // Hidden tabs are already throttled by the browser and the hero scene pauses on document.hidden itself;
  // tying data-motion to visibility stripped every animation on blur and replayed them all on focus.
  // status: done | confidence: high
  const siteMotion = () => !paused() && !reduced();
  // Glass header: CSS scroll-driven animation frosts it where supported; elsewhere a top sentinel
  // and an IntersectionObserver set data-scrolled. No scroll handler either way.
  const [scrolled, setScrolled] = createSignal(false);
  let sentinel: HTMLDivElement | undefined;
  let sentinelObserver: IntersectionObserver | undefined;
  createEffect(() => {
    sentinelObserver?.disconnect();
    sentinelObserver = undefined;
    setScrolled(false);
    if (style() !== 'glass' || scrollTimeline || !sentinel || typeof IntersectionObserver === 'undefined') return;
    sentinelObserver = new IntersectionObserver(([entry]) => setScrolled(!entry?.isIntersecting), { threshold: 0 });
    sentinelObserver.observe(sentinel);
  });
  onCleanup(() => sentinelObserver?.disconnect());
  createEffect(() => writePreference('motion-paused', String(paused())));
  createEffect(() => {
    if (paused() || reduced()) setTransitioning(false);
  });
  createEffect(() => {
    const current = route();
    const marketing = isSiteRoute(current) ? sitePages[current] : undefined;
    const appTitle = current.startsWith('/sources')
      ? 'Sources'
      : current.startsWith('/history')
        ? 'History'
        : current.startsWith('/auth')
          ? 'Account'
          : current.startsWith('/admin')
            ? 'Collection administration'
            : current === '/operator'
              ? 'Platform operator'
              : isAnswer()
              ? 'Your answer'
              : 'Page not found';
    document.title = `${marketing?.[0] || appTitle} — noti.school`;
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute(
        'content',
        marketing?.[1] || 'Your noti.school workspace for questions, sources and account access.',
      );
    const saved = traversing ? scrollMemory.get(current) : undefined;
    traversing = false;
    queueMicrotask(() => {
      if (route() !== current) return;
      const heading = document.querySelector<HTMLElement>('main h1, main h2');
      heading?.setAttribute('tabindex', '-1');
      heading?.focus({ preventScroll: true });
      // Lists load asynchronously; their saved position is applied once rows exist.
      if (saved && current === '/history') pendingScroll = saved;
      window.scrollTo({ top: saved && current !== '/history' ? saved : 0, left: 0, behavior: 'instant' });
    });
  });
  // The private space's manager is titled like its heading. Kept apart from the effect above, which
  // also resets scroll and focus and must not re-run when the language or selection changes.
  createEffect(() => {
    if (!route().startsWith('/admin')) return;
    const title = selected()?.kind === 'personal' ? t(siteLanguage(), 'mySpace') : 'Collection administration';
    document.title = `${title} — noti.school`;
  });
  let transitionTimer: ReturnType<typeof setTimeout> | undefined;
  const [busy, setBusy] = createSignal(false),
    [error, setErrorText] = createSignal(''),
    [authError, setAuthError] = createSignal(false),
    [answer, setAnswer] = createSignal<AnswerOutput>(),
    [turns, setTurns] = createSignal<Turn[]>([]),
    [pendingLanguage, setPendingLanguage] = createSignal<'en' | 'vi'>('en'),
    [discovering, setDiscovering] = createSignal(false);
  // Only authentication/authorization failures offer sign-in as recovery.
  const setError = (text: string, auth = false) => {
    setErrorText(text);
    setAuthError(auth);
  };
  const [citation, setCitation] = createSignal(isAnswer() ? citationParam(readHash().query) : '');
  // The open citation lives in the URL (?c=) so a reload or shared link reopens the same passage.
  const chooseCitation = (id: string) => {
    setCitation(id);
    if (!isAnswer()) return;
    const next = id ? `c=${id}` : '';
    setQuery(next);
    window.history.replaceState(null, '', `#${route()}${next ? `?${next}` : ''}`);
  };
  const [conversation, setConversation] = createSignal<{ id: string; institution: string }>();
  // A private space starts with no documents; it has some only after its owner saved pages and chose
  // to use them. Read outside the manager so a change made there is seen on the way back.
  const savedSpace = createMemo(() =>
    selected()?.kind === 'personal' && member() && !route().startsWith('/admin') ? institution() : '',
  );
  const [spaceSaved] = createResource(
    () => savedSpace() || false,
    async (id) => {
      const page = await get(scoped(id, '/sources'), 'SourcePage');
      return page.items.some((source) => source.institution_id === id && source.current_version_id !== null);
    },
  );
  const [feedback, setFeedback] = createSignal(''),
    [feedbackMessage, setFeedbackMessage] = createSignal('');
  const [listCursor, setListCursor] = createSignal('');
  const [history, { refetch: refreshHistory }] = createResource(
    () =>
      route().startsWith('/history') && institution() && member()
        ? { institution: institution(), cursor: listCursor(), user: me()!.identity.user_id }
        : false,
    async (key) => ({
      ...(await get(
        scoped(key.institution, '/conversations') + pageSuffix(key.cursor),
        'ConversationPage',
      )),
      owner: key.user,
      institution: key.institution,
    }),
  );
  const visibleHistory = () =>
    history()?.owner === me()?.identity.user_id && history()?.institution === institution()
      ? history()
      : undefined;
  createEffect(() => {
    if (!visibleHistory()?.items.length || pendingScroll === undefined) return;
    const top = pendingScroll;
    pendingScroll = undefined;
    requestAnimationFrame(() => window.scrollTo({ top, left: 0, behavior: 'instant' }));
  });
  // A deep link or reload at #/answer/<conversation> rebuilds the thread from saved answers.
  const answerConversation = () => (route().startsWith('/answer/') ? route().split('/')[2] : undefined);
  const [restored] = createResource(
    () =>
      answerConversation() && !turns().length && !busy() && institution() && member()
        ? { id: answerConversation()!, institution: institution(), owner: accessScope() }
        : false,
    async (key) => {
      const page = await get(
        scoped(key.institution, '/conversations/{conversation_id}/answers', { conversation_id: key.id }),
        'AnswerPage',
      );
      if (page.items.some((a) => a.institution_id !== key.institution || a.conversation_id !== key.id))
        throw new Error('Scope mismatch');
      return page.items.map(readAnswer);
    },
  );
  createEffect(() => {
    const items = restored();
    const last = items?.at(-1);
    if (!last || untrack(turns).length) return;
    setTurns(items!.map((a) => ({ key: a.id, question: questionFor(a.id) ?? a.question, answer: a })));
    setAnswer(last);
    setConversation({ id: last.conversation_id, institution: last.institution_id });
  });
  const restoring = () =>
    !!answerConversation() && !turns().length && !busy() && (restored.loading || (me.loading && !me()));
  const restoreError = () => {
    if (!answerConversation() || turns().length || busy() || restoring()) return '';
    if (restored.error) return errorText(restored.error, siteLanguage());
    if (!member()) return 'Sign in with a member account to reopen this conversation.';
    if (restored() && !restored()!.length) return 'This conversation has no answers or was deleted.';
    return '';
  };
  function member() {
    return me()?.memberships.some((m) => m.institution_id === institution());
  }
  let draftOwner = 'anonymous';
  // Account a transient deletion callback is bound to; it survives only that account's scope changes.
  let callbackUser: string | undefined;
  let initialized = false;
  let controller: AbortController | undefined;
  createComputed(() => {
    if (!institution() || (me.loading && !me())) return;
    const user = me()?.identity.user_id;
    const memberships =
      me()
        ?.memberships.map((m) => `${m.institution_id}:${m.role}`)
        .sort() || [];
    const anonymous = `anonymous:${institution()}`;
    const owner = user ? JSON.stringify([user, institution(), memberships]) : anonymous;
    const scope = JSON.stringify([owner, institution()]);
    untrack(() => {
      if (scope === accessScope()) return;
      cancel(false);
      const adopt = (draftOwner === 'anonymous' || draftOwner === anonymous) && !!user;
      const nextDraft = !initialized
        ? draft() || loadDraft(owner, adopt ? anonymous : undefined)
        : adopt
          ? draft()
          : '';
      const restoredConversation =
        !initialized && isAnswer() ? loadDraftConversation(owner) : undefined;
      if (initialized) {
        clearOperations();
        // Keep a deletion callback through the first sign-in in this tab, bound to that account.
        const keepDeletion =
          !!user && (callbackUser === user || (!callbackUser && draftOwner.startsWith('anonymous')));
        clearAuthCallback(keepDeletion);
        callbackUser = keepDeletion ? user : undefined;
      } else {
        retainOperations(scope);
        callbackUser = user;
      }
      const firstScope = !initialized;
      draftOwner = owner;
      initialized = true;
      setDraft(nextDraft);
      // Undo may only bring back a draft written in this scope: another account or school never sees it.
      if (!adopt) setReplacedDraft('');
      saveDraft(nextDraft, owner, restoredConversation);
      setAnswer(undefined);
      setTurns([]);
      setConversation(restoredConversation);
      // A citation named in the URL survives the first scope; account changes clear it.
      if (!firstScope) setCitation('');
      setError('');
      setFeedback('');
      setFeedbackMessage('');
      setListCursor('');
      forgetQuestions();
      setAccessScope(scope);
    });
  });
  function clearAuthCallback(keepDeletion = false) {
    const callback = authCallback();
    if (callback)
      setAuthCallback({
        ...callback,
        token: '',
        deletion: keepDeletion ? callback.deletion : '',
        invitation: '',
        error: false,
      });
  }
  function signedOut() {
    cancel(false);
    clearOperations();
    setDraft('');
    setReplacedDraft('');
    setMe(undefined);
    clearAuthCallback();
    callbackUser = undefined;
    setAnswer(undefined);
      setTurns([]);
    setConversation(undefined);
    setCitation('');
    setFeedback('');
    setFeedbackMessage('');
    setError('');
    setListCursor('');
    forgetQuestions();
    draftOwner = `anonymous:${institution()}`;
    setAccessScope(JSON.stringify([draftOwner, institution()]));
  }
  let composer!: HTMLTextAreaElement;
  function cancel(announce = true) {
    if (controller) {
      controller.abort();
      controller = undefined;
      setBusy(false);
      // The unanswered question goes back into the box so it can be resubmitted.
      const pending = turns().find((turn) => !turn.answer);
      setTurns((list) => list.filter((turn) => turn.answer));
      if (pending?.question && !draft()) updateDraft(pending.question);
      if (announce)
        setError(
          'Stopped waiting. Processing may continue. Submit the same question to check the same operation.',
        );
    }
  }
  onCleanup(() => {
    cancel(false);
    clearTimeout(transitionTimer);
  });
  // Choosing "My space" before it exists creates it, then selects it. Nothing is created signed out.
  const newSpace = 'personal:new';
  // A sign-in prompt or failure belongs to the session it was shown in.
  createEffect(on(() => me()?.identity.user_id, () => setSpaceNote(undefined), { defer: true }));
  async function openSpace() {
    if (spaceNote()?.kind === 'opening') return;
    const user = me()?.identity.user_id;
    if (!user) {
      setSpaceNote({ kind: 'signin' });
      return;
    }
    const sameAccount = () => me()?.identity.user_id === user;
    setSpaceNote({ kind: 'opening' });
    try {
      const space = await post(endpoint('/api/v1/me/personal-space'), 'Institution', undefined);
      if (space.kind !== 'personal') throw new Error('Scope mismatch');
      if (!sameAccount()) return;
      setOwnSpace({ owner: user, space });
      // Membership is read before switching, so the access scope settles once and keeps what is typed next.
      await refreshMe();
      if (!sameAccount()) return;
      cancel(false);
      setInstitution(space.id);
      setSpaceNote(undefined);
    } catch (e) {
      setSpaceNote(sameAccount() ? { kind: 'error', text: errorText(e, siteLanguage()) } : undefined);
    }
  }
  async function ask(event: SubmitEvent) {
    event.preventDefault();
    if (busy() || accessScope() === 'initial' || answersUnavailable()) return;
    setError('');
    chooseCitation('');
    setFeedback('');
    if (!institution()) {
      setError('The institution list is unavailable. Please try again later.');
      return;
    }
    // A signed-in account without a membership gets a join hint, not an API 404 about a missing item.
    if (me() && !member()) {
      setError(fill(t(siteLanguage(), 'notMemberBody'), { school: selected()?.name ?? '' }));
      return;
    }
    const previous = conversation();
    const parsed = AskRequest.safeParse({
      institution_id: institution(),
      question: draft(),
      language: language(),
      ...(previous?.institution === institution() ? { conversation_id: previous.id } : {}),
      discover: discover(),
    });
    if (
      !parsed.success ||
      !draft().trim() ||
      new TextEncoder().encode(draft()).length > QUESTION_MAX_BYTES ||
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(draft())
    ) {
      setError(
        `Enter 1 to ${QUESTION_MAX_CHARACTERS.toLocaleString('en')} Unicode characters, at most ${QUESTION_MAX_BYTES.toLocaleString('en')} UTF-8 bytes. Only tab and line breaks are allowed as control characters.`,
      );
      return;
    }
    // intent: a visitor without an account never reaches an empty answer page; the home page explains
    //         why and keeps the draft. status: done | confidence: high
    if (knownSignedOut()) {
      saveDraft(draft(), draftOwner, previous);
      setError(t(siteLanguage(), 'askNeedsAccountTitle'), true);
      queueMicrotask(() => document.getElementById('ask-signin')?.focus());
      return;
    }
    setBusy(true);
    const question = draft();
    const sameConversation = previous?.institution === institution();
    if (!sameConversation) setTurns([]);
    setAnswer(undefined);
    setPendingLanguage(language());
    setDiscovering(parsed.data.discover);
    const active = new AbortController();
    controller = active;
    saveDraft(draft(), draftOwner, previous);
    const owner = accessScope();
    let key: string;
    try {
      key = await operationKey(owner, parsed.data, active.signal);
    } catch {
      if (controller === active) {
        controller = undefined;
        setBusy(false);
      }
      return;
    }
    if (active.signal.aborted || owner !== accessScope()) return;
    // The question moves into the thread; the box is free for the next one. A failure puts it back.
    const pendingTurn: Turn = { key: key, question };
    setTurns((list) => [...list, pendingTurn]);
    const followUp = turns().length > 1;
    setDraft('');
    saveDraft('', draftOwner, previous);
    languageChosen = false;
    // The request starts before any visual transition. No automatic retries of paid work.
    const pending = post('/api/v1/answers', 'Answer', parsed.data, {
      signal: active.signal,
      headers: { 'Idempotency-Key': key },
    });
    setTransitioning(!matchMedia('(prefers-reduced-motion: reduce)').matches && !paused());
    setZoom((v) => v + 1);
    // Leaving home adds a history entry, so Back returns to the question box.
    if (!isAnswer()) {
      window.history.pushState(null, '', '#/answer');
      setRoute('/answer');
      setQuery('');
      setOrigin('home');
    }
    clearTimeout(transitionTimer);
    transitionTimer = setTimeout(() => setTransitioning(false), 600);
    queueMicrotask(() => {
      if (!followUp) {
        document.getElementById('answer-heading')?.focus();
        return;
      }
      // A follow-up stays where the reader is: focus and reveal the new question, not the page top.
      const bubble = document.querySelector<HTMLElement>('.turn:last-of-type .turn-question');
      bubble?.focus({ preventScroll: true });
      bubble?.scrollIntoView({ block: 'start', behavior: siteMotion() ? 'smooth' : 'instant' });
    });
    try {
      const response = await pending;
      // A completed response is definitive: "New question" with the same text must not replay it.
      retireOperation(key);
      const result = readAnswer(response);
      if (active.signal.aborted || owner !== accessScope() || controller !== active) return;
      if (result.institution_id !== institution()) throw new Error('Scope mismatch');
      setAnswer(result);
      rememberQuestion(result, question);
      setTurns((list) => list.map((turn) => (turn === pendingTurn ? { ...turn, answer: result } : turn)));
      setConversation({ id: result.conversation_id, institution: result.institution_id });
      // intent: the evidence is the product; on a wide screen the first cited passage opens beside the
      // answer without a click. Phones keep the sheet closed so the answer stays readable. status: done
      const firstEvidence = result.status === 'abstained' ? undefined : result.evidence[0]?.id;
      if (firstEvidence && matchMedia('(min-width: 1024px)').matches) chooseCitation(firstEvidence);
      // The address now names the conversation, so reload, Back/Forward and sharing reopen it.
      const path = `/answer/${result.conversation_id}`;
      if (isAnswer() && route() !== path) {
        setRoute(path);
        window.history.replaceState(null, '', `#${path}${query() ? `?${query()}` : ''}`);
      }
    } catch (e) {
      // Ambiguous outcomes (stop, disconnect, timeout, conflict) keep the key for an explicit replay.
      if (isDefinitiveOutcome(e)) retireOperation(key);
      if (!active.signal.aborted && owner === accessScope() && controller === active) {
        setError(errorText(e, siteLanguage()), isAuthError(e));
        setTurns((list) => list.filter((turn) => turn !== pendingTurn));
        if (!draft()) updateDraft(question);
      }
    } finally {
      if (controller === active) {
        controller = undefined;
        setBusy(false);
      }
    }
  }
  // intent: one language for the whole interface. A choice made by hand is the visitor's preference
  // and is kept in localStorage; a language only guessed from what is being typed lasts for the tab.
  // With neither, a browser set to Vietnamese starts in Vietnamese. The document's lang follows it,
  // so assistive technology reads the page with the right voice.
  // status: done | confidence: high
  // The site language (header, footer, marketing pages) follows only a hand choice or the browser,
  // so a guess from a half-typed question never rewrites the page around the composer.
  const [language, setLanguage] = createSignal<Lang>(initialLanguage());
  // intent: the interface language comes only from the header switch (localStorage) or the browser. The tab's
  // answer language (sessionStorage) no longer seeds it, so a Vietnamese answer does not turn the page
  // Vietnamese after a reload (council, 15 Dec 2026). status: done | confidence: high
  const [siteLanguage, setSiteLanguage] = createSignal<Lang>(initialSiteLanguage());
  /** Header switch: sets the interface language and, as a default, the answer language. */
  const chooseLanguage = (value: Lang) => {
    languageChosen = true;
    setLanguage(value);
    setSiteLanguage(value);
    try {
      localStorage.setItem('noti.language', value);
    } catch {
      /* Storage is optional. */
    }
  };
  /** Composer select: the answer language only; the interface stays as it is. */
  const chooseAnswerLanguage = (value: Lang) => {
    languageChosen = true;
    setLanguage(value);
  };
  createEffect(() => writePreference('language', language()));
  createEffect(() => {
    document.documentElement.lang = siteLanguage();
  });
  // Sign-in methods the server reports as available; public copy names only these.
  const methods = () => {
    const current = capabilities();
    if (!current || current.identity.state !== 'available') return [];
    return (['password', 'passkey', 'google'] as const).filter((name) => current[name].state === 'available');
  };
  const registration = () => capabilities()?.registration ?? 'invite_only';
  const form = () => (
    <form class="composer" onSubmit={ask} lang={siteLanguage()}>
      <label for="question">{t(siteLanguage(), 'yourQuestion')}</label>
      <textarea
        id="question"
        ref={composer}
        lang={language()}
        aria-describedby="question-limits"
        value={draft()}
        onInput={(e) => updateDraft(e.currentTarget.value)}
        onKeyDown={(e) => {
          // Enter asks; Shift+Enter keeps a new line. IME composition (Vietnamese input) is left alone.
          if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.keyCode === 229)
            return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
        placeholder={t(siteLanguage(), 'placeholder')}
        required
      />
      <span id="question-limits" class="sr-only">
        {QUESTION_MAX_CHARACTERS} / {QUESTION_MAX_BYTES} UTF-8. {t(siteLanguage(), 'limits')}
      </span>
      <div class="composer-tools">
        <span class="composer-hint" aria-hidden="true">
          {t(siteLanguage(), 'enterHint')}
        </span>
        <span class="answer-in" aria-hidden="true">
          {t(siteLanguage(), 'answerIn')}
        </span>
        <Select
          label={t(siteLanguage(), 'answerLanguage')}
          hideLabel
          class="language-select"
          value={language()}
          onChange={(value) => chooseAnswerLanguage(value as Lang)}
          options={[
            { value: 'en', label: 'English' },
            { value: 'vi', label: 'Tiếng Việt' },
          ]}
        />
        <Show
          when={busy()}
          fallback={
            <button
              class="primary"
              type="submit"
              title={t(siteLanguage(), 'askTitle')}
              disabled={accessScope() === 'initial' || answersUnavailable()}
            >
              {t(siteLanguage(), 'ask')} <ArrowUp size={18} />
            </button>
          }
        >
          <button type="button" onClick={() => cancel()}>
            <X size={18} /> {t(siteLanguage(), 'stopWaiting')}
          </button>
        </Show>
      </div>
    </form>
  );
  return (
    <div
      class="app-shell"
      data-motion={siteMotion() ? 'on' : 'off'}
      data-scrolled={scrolled() ? 'true' : 'false'}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        const link = event.target instanceof Element ? event.target.closest('a') : null;
        if (link?.getAttribute('href') !== `#${route()}`) return;
        // A same-route hash link emits no route change; still return to the primary task.
        event.preventDefault();
        const target =
          route() === '/'
            ? document.getElementById('question')
            : document.querySelector<HTMLElement>('main h1, main h2');
        target?.focus({ preventScroll: true });
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      }}
    >
      <a
        class="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        {t(siteLanguage(), 'skipToContent')}
      </a>
      <ScrollFx motion={siteMotion() && !appRoute()} home={route() === '/'} />
      <Show when={style() === 'glass'}>
        {/* Refraction source for the hero composer's backdrop (Chromium only, see style-flag.ts). */}
        <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
          <filter id="glass-refract" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.011 0.019" numOctaves="2" seed="7" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="12" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
      </Show>
      <SiteHeader route={route()} signedIn={!!me()} app={!siteChrome()} lang={siteLanguage()} setLang={chooseLanguage} />
      <main id="main" tabIndex={-1}>
        <div class="scroll-sentinel" ref={sentinel} aria-hidden="true" />
        <Show when={route() === '/' || transitioning()}>
          <div class="site-home" data-site-page="home">
            <section
              ref={(node) => heroIntro(node)}
              class="hero"
              classList={{ leaving: route() !== '/' }}
              aria-hidden={route() !== '/'}
              inert={route() !== '/'}
            >
              <Archive paused={paused()} zoom={zoom()} />
              <div class="hero-content">
                <div class="institution">
                  <Show
                    when={!(institutions.error && !institutions.loading)}
                    fallback={
                      <button type="button" class="institution-retry" onClick={() => void reloadInstitutions()}>
                        <School size={17} aria-hidden="true" /> {t(siteLanguage(), 'institutionRetry')}
                      </button>
                    }
                  >
                    <Select
                      id="institution"
                      label={t(siteLanguage(), 'institution')}
                      hideLabel
                      icon={<School size={17} aria-hidden="true" />}
                      value={institution()}
                      placeholder={t(siteLanguage(), institutions.loading ? 'institutionsLoading' : 'institutionChoose')}
                      onChange={(value) => {
                        if (value === newSpace) return void openSpace();
                        setSpaceNote(undefined);
                        cancel(false);
                        setInstitution(value);
                        setAnswer(undefined);
      setTurns([]);
                      }}
                      options={[
                        ...schools().map((item: Institution) => ({
                          value: item.id,
                          label: item.name + (item.coverage === 'synthetic_demo' ? ' · Demo' : item.coverage === 'none' ? ` · ${t(siteLanguage(), 'coverageNoneShort')}` : ''),
                        })),
                        // The private space sits after the schools; before it exists the entry creates it.
                        ...(institutions()
                          ? [
                              {
                                value: personalSpace()?.id ?? newSpace,
                                label: t(siteLanguage(), 'mySpace'),
                                hint: t(siteLanguage(), me() ? 'mySpaceHint' : 'mySpaceSignInHint'),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </Show>
                </div>
                <h1 tabIndex={-1} aria-label="noti.school">
                  <For each={[...'noti.school']}>
                    {(c, i) => (
                      <span class="ch" classList={{ dot: c === '.' }} style={{ '--i': i() }}>
                        {c}
                      </span>
                    )}
                  </For>
                </h1>
                <p class="promise" lang={siteLanguage()}>
                  <Words text={t(siteLanguage(), 'heroPromise1')} />
                  <br class="mobile-break" /> <Words class="shine" text={t(siteLanguage(), 'heroPromise2')} />
                </p>
                {/* A school with no approved documents can only answer "not enough evidence": say so instead of
                    offering a question box that is known to fail (review, 15 Dec 2026). */}
                <Show when={route() === '/' && selected()?.coverage !== 'none'}>{form()}</Show>
                <Show when={route() === '/' && selected()?.coverage === 'none'}>
                  <div class="coverage-empty" role="status" lang={siteLanguage()}>
                    <h2>{t(siteLanguage(), 'coverageEmptyTitle')}</h2>
                    <p>{fill(t(siteLanguage(), 'coverageEmptyBody'), { school: selected()?.name ?? '' })}</p>
                    <div class="coverage-empty-actions">
                      <button type="button" class="primary" onClick={() => document.getElementById('institution')?.focus()}>
                        {t(siteLanguage(), 'coverageSwitch')}
                      </button>
                      <Show when={me()?.memberships.some((m) => m.institution_id === institution() && m.role === 'admin')}>
                        <a href="#/admin">{t(siteLanguage(), 'coverageAddFirst')}</a>
                      </Show>
                      <a href="#/sources">{t(siteLanguage(), 'coverageBrowse')}</a>
                    </div>
                  </div>
                </Show>
                {answerNotice('suggestions')}
                <div class="suggestions" hidden={!!answerState() || selected()?.coverage === 'none'}>
                  <span lang={siteLanguage()}>{t(siteLanguage(), 'heroSuggestions')}</span>
                  <For
                    each={
                      selected()?.slug === 'hcmiu'
                        ? hcmiuSuggestions[siteLanguage()]
                        : siteLanguage() === 'vi'
                          ? ['Tôi có thể tìm sổ tay sinh viên ở đâu?', 'Làm sao để tìm đúng mẫu đơn môn học?', 'Where can I find the student handbook?']
                          : ['Where can I find the student handbook?', 'How do I find the right course form?', 'Tôi có thể tìm quy chế học vụ ở đâu?']
                    }
                  >
                    {(question) => (
                      <button
                        onClick={() => {
                          const previous = draft().trim();
                          updateDraft(question);
                          if (previous && previous !== question) setReplacedDraft(previous);
                          composer.focus();
                        }}
                      >
                        {question}
                        <ArrowRight size={15} />
                      </button>
                    )}
                  </For>
                </div>
                <Show when={replacedDraft()}>
                  <p class="coverage draft-undo" role="status" lang={siteLanguage()}>
                    {t(siteLanguage(), 'draftReplaced')}{' '}
                    <button
                      type="button"
                      class="link-button"
                      onClick={() => {
                        const previous = replacedDraft();
                        updateDraft(previous);
                        composer.focus();
                      }}
                    >
                      {t(siteLanguage(), 'draftRestore')}
                    </button>
                  </p>
                </Show>
                <RecentQuestions institution={institution()} member={!!member()} lang={siteLanguage()} hidden={!!answerState()} />
                {/* One quiet line under the box: the demo note and, for visitors, that answers need an account. */}
                <Show when={selected()?.coverage === 'synthetic_demo' || (knownSignedOut() && !error())}>
                  <p class="coverage" lang={siteLanguage()}>
                    {[
                      selected()?.coverage === 'synthetic_demo' ? t(siteLanguage(), 'heroDemo') : '',
                      knownSignedOut() && !error() ? t(siteLanguage(), 'askSignedOutHint') : '',
                    ].filter(Boolean).join(' ')}
                  </p>
                </Show>
                <Show when={selected()?.kind === 'personal'}>
                  <p class="coverage space-note" lang={siteLanguage()}>{t(siteLanguage(), 'mySpaceAbout')}</p>
                </Show>
                <Show when={spaceNote()} keyed>
                  {(note) => (
                    <p class="coverage space-note" role={note.kind === 'error' ? 'alert' : 'status'} lang={siteLanguage()}>
                      {note.kind === 'error'
                        ? note.text
                        : t(siteLanguage(), note.kind === 'opening' ? 'mySpaceOpening' : 'mySpaceSignIn')}
                      <Show when={note.kind === 'signin'}>
                        {' '}
                        <a href="#/auth">{t(siteLanguage(), 'signIn')}</a>
                      </Show>
                    </p>
                  )}
                </Show>
                <Show when={error() && !authError()}>
                  <p role="alert" class="error">
                    {error()}
                  </p>
                </Show>
                <Show when={error() && authError()}>
                  <div class="ask-signin" role="alert" lang={siteLanguage()}>
                    <h2 id="ask-signin" tabIndex={-1}>{t(siteLanguage(), 'askNeedsAccountTitle')}</h2>
                    <p>{t(siteLanguage(), 'askNeedsAccountBody')}</p>
                    <div class="ask-signin-actions">
                      <a class="primary" href="#/auth">{t(siteLanguage(), 'signIn')}</a>
                      <a href="#/auth?mode=create">{t(siteLanguage(), 'askNoInvitation')}</a>
                    </div>
                  </div>
                </Show>

              </div>
              <button
                class="motion-control"
                title={t(siteLanguage(), paused() ? 'motionResume' : 'motionPause')}
                aria-label={t(siteLanguage(), paused() ? 'motionResume' : 'motionPause')}
                aria-pressed={paused()}
                disabled={reduced()}
                aria-describedby={reduced() ? 'system-motion' : undefined}
                onClick={() => setPaused((v) => !v)}
              >
                {paused() ? <Play size={16} /> : <Pause size={16} />}
                {/* A visible word, so the lone control reads as "pause the scene", not a stray icon. */}
                <span class="motion-label" aria-hidden="true">{t(siteLanguage(), paused() ? 'motionResume' : 'motionPause')}</span>
              </button>
              <Show when={reduced()}>
                <span id="system-motion" class="sr-only">
                  {t(siteLanguage(), 'motionSystem')}
                </span>
              </Show>
            </section>
            <Show when={route() === '/'}>
              <Show
                when={member()}
                fallback={<HomeSections motion={siteMotion()} institution={institution()} lang={siteLanguage()} registration={registration()} methods={methods()} />}
              >
                <MemberHome motion={siteMotion()} institution={institution()} lang={siteLanguage()} />
              </Show>
            </Show>
          </div>
        </Show>
        <Show
          when={
            isSiteRoute(route()) && route() !== '/'
              ? (route() as Exclude<keyof typeof sitePages, '/'>)
              : undefined
          }
          keyed
        >
          {(page) => <MarketingPages route={page} motion={siteMotion()} lang={siteLanguage()} registration={registration()} methods={methods()} />}
        </Show>
        <Show when={isAnswer()}>
          <AnswerView
            ui={siteLanguage()}
            institution={institution()}
            institutionName={selected()?.name}
            personal={selected()?.kind === 'personal'}
            discovering={discovering()}
            savedPages={spaceSaved() === true}
            demo={demo()}
            busy={busy()}
            restoring={restoring()}
            restoreError={restoreError()}
            error={error()}
            authError={authError()}
            pendingLanguage={pendingLanguage()}
            turns={turns()}
            citation={citation()}
            setCitation={chooseCitation}
            feedback={feedback()}
            toggleFeedback={(id) => {
              setFeedbackMessage('');
              setFeedback((current) => (current === id ? '' : id));
            }}
            feedbackMessage={feedbackMessage()}
            setFeedbackMessage={setFeedbackMessage}
            origin={origin()}
            conversationId={conversation()?.institution === institution() ? conversation()?.id : undefined}
            canDelete={!!member()}
            refreshHistory={refreshHistory}
            deleted={(id) => {
              // Fingerprints are one-way, so retained identities cannot be matched to this
              // conversation; drop them all so no later ask replays into deleted history.
              forgetOperations();
              if (conversation()?.id === id) {
                setConversation(undefined);
                saveDraft(draft(), draftOwner);
              }
              setTurns([]);
              setAnswer(undefined);
            }}
            notice={answerNotice()}
            form={form()}
          />
        </Show>
        <Show when={route().startsWith('/sources')}>
          <div class="page">
            <Show when={accessScope()} keyed>
              {(_scope) => (
                <Show
                  when={documentRoute()}
                  keyed
                  fallback={
                    <Show
                      when={!me() || member()}
                      fallback={
                        <section class="sources" lang={siteLanguage()}>
                          <h1 tabIndex={-1}>{t(siteLanguage(), 'notMemberTitle')}</h1>
                          <p class="notice" role="status">{fill(t(siteLanguage(), 'notMemberBody'), { school: selected()?.name ?? '' })}</p>
                        </section>
                      }
                    >
                      <Sources institution={institution()} source={route().split('/')[2] || ''} lang={siteLanguage()} signedIn={!!me()} />
                    </Show>
                  }
                >
                  {(doc) => (
                    <DocumentView institution={institution()} source={doc.source} version={doc.version} query={query()} />
                  )}
                </Show>
              )}
            </Show>
          </div>
        </Show>
        <Show when={route().startsWith('/auth') ? authCallback() : undefined} keyed>
          <div class="page auth-page">
            <Show when={accessScope()} keyed>
              {(_scope) => (
                <Auth
                  callback={authCallback()}
                  capabilities={capabilities()}
                  checking={capabilities.loading && !capabilities()}
                  authenticated={!!me()}
                  lang={siteLanguage()}
                  setLang={chooseLanguage}
                  draftWaiting={!!draft().trim()}
                  account={
                    me()
                      ? {
                          email: me()!.email,
                          operator: me()!.operator,
                          memberships: me()!.memberships.map((m) => ({
                            id: m.institution_id,
                            institution: institutionLabel(m.institution_id) ?? 'Unknown institution',
                            role: m.role,
                            // Only schools have a management console with members and invitations.
                            school: schools().some((i) => i.id === m.institution_id),
                          })),
                        }
                      : undefined
                  }
                  manage={setInstitution}
                  refresh={async () => {
                    // The account page waits for the session read before it selects a joined institution.
                    await Promise.allSettled([refreshMe(), refreshCapabilities()]);
                  }}
                  joined={(id) => {
                    void reloadInstitutions();
                    setInstitution(id);
                  }}
                  signedOut={signedOut}
                  deletionSpent={() => {
                    // Mutate in place: replacing the keyed callback would remount and clear the result message.
                    const callback = untrack(authCallback);
                    if (callback) callback.deletion = '';
                  }}
                  invitationTaken={() => {
                    // Same in-place rule: the account page now holds the invitation in memory.
                    const callback = untrack(authCallback);
                    if (callback) callback.invitation = '';
                  }}
                />
              )}
            </Show>
          </div>
        </Show>
        <Show when={route().startsWith('/admin')}>
          <div class="page">
            <Show when={accessScope()} keyed>
              {(_scope) => (
                <Admin
                  institution={institution()}
                  personal={selected()?.kind === 'personal'}
                  lang={siteLanguage()}
                  domains={selected()?.domains ?? []}
                  institutionUpdated={(next) => {
                    const own = ownSpace();
                    if (own?.space.id === next.id) setOwnSpace({ owner: own.owner, space: next });
                    void reloadInstitutions();
                  }}
                  signedIn={!!me()}
                  userId={me()?.identity.user_id ?? ''}
                  registration={registration()}
                  allowed={
                    me()?.memberships.some(
                      (m) => m.institution_id === institution() && m.role === 'admin',
                    ) ?? false
                  }
                />
              )}
            </Show>
          </div>
        </Show>
        <Show when={route() === '/operator'}>
          <div class="page">
            <Show when={accessScope()} keyed>
              {(_scope) => (
                <Operator lang={siteLanguage()} signedIn={!!me()} operator={me()?.operator ?? false} checking={me.loading && !me()} />
              )}
            </Show>
          </div>
        </Show>
        <Show when={route().startsWith('/history')}>
          <History
            lang={siteLanguage()}
            /* An outage is not a sign-out: only a server answer of "no session" shows the sign-in prompt. */
            session={session() === 'signedOut' && !knownSignedOut() ? 'unknown' : session()}
            member={!!member()}
            institution={institution()}
            setInstitution={setInstitution}
            historyLoading={history.loading}
            historyError={history.error}
            history={visibleHistory()}
            listCursor={listCursor()}
            setListCursor={setListCursor}
            institutionName={institutionLabel}
            opening={() => setOrigin('history')}
          />
        </Show>
        <Show
          when={
            !isSiteRoute(route()) &&
            !/^\/(?:$|answer(?:\/|$)|sources(?:\/|$)|auth(?:\/|$)|admin(?:\/|$)|history(?:\/|$)|operator$)/.test(
              route(),
            )
          }
        >
          {/* intent: a 404 that helps: it names the address that was not found and offers the four
              places people usually want, as tiles, in the site language.
              status: done | confidence: high */}
          <div class="page not-found" lang={siteLanguage()}>
            <p class="not-found-code" aria-hidden="true">404</p>
            <h1 tabIndex={-1}>{tx(siteLanguage(), 'Page not found', 'Không tìm thấy trang')}</h1>
            <p class="muted">
              {tx(siteLanguage(), 'Nothing is at ', 'Không có gì tại ')}
              <code class="not-found-path">{route()}</code>
              {tx(siteLanguage(), '. The link may be incomplete, or the page may have moved.', '. Liên kết có thể chưa đầy đủ, hoặc trang đã được chuyển.')}
            </p>
            <nav class="not-found-links" aria-label={tx(siteLanguage(), 'Where to go instead', 'Nơi bạn có thể đến')}>
              <For
                each={[
                  { href: '#/', primary: true, title: draft().trim() ? tx(siteLanguage(), 'Return to your question', 'Quay lại câu hỏi của bạn') : tx(siteLanguage(), 'Ask a question', 'Đặt câu hỏi'), about: tx(siteLanguage(), 'Get an answer with its sources.', 'Nhận câu trả lời kèm nguồn.') },
                  { href: '#/sources', title: tx(siteLanguage(), 'Browse sources', 'Xem nguồn'), about: tx(siteLanguage(), 'Read the approved documents.', 'Đọc các tài liệu đã duyệt.') },
                  { href: '#/history', title: tx(siteLanguage(), 'History', 'Lịch sử'), about: tx(siteLanguage(), 'Open your earlier questions.', 'Mở các câu hỏi trước của bạn.') },
                  { href: '#/help', title: tx(siteLanguage(), 'Help', 'Trợ giúp'), about: tx(siteLanguage(), 'Guides and answers about the pilot.', 'Hướng dẫn và giải đáp về chương trình thử nghiệm.') },
                ]}
              >
                {(item) => (
                  <a href={item.href} classList={{ 'not-found-tile': true, lead: !!item.primary }}>
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.about}</small>
                    </span>
                    <ArrowRight size={18} aria-hidden="true" />
                  </a>
                )}
              </For>
            </nav>
          </div>
        </Show>
      </main>
      <SiteFooter slim={!siteChrome()} lang={siteLanguage()} />
    </div>
  );
}
/** A hand-made choice first, then this tab's language, then a browser set to Vietnamese. */
function initialLanguage(): Lang {
  let chosen = '';
  try {
    chosen = localStorage.getItem('noti.language') || '';
  } catch {
    /* Storage is optional. */
  }
  const saved = readPreference('language') || chosen;
  if (saved === 'vi' || saved === 'en') return saved;
  return typeof navigator !== 'undefined' && /^vi\b/i.test(navigator.language || '') ? 'vi' : 'en';
}
/** The interface language: a hand choice in the header, else a browser set to Vietnamese. */
function initialSiteLanguage(): Lang {
  let chosen = '';
  try {
    chosen = localStorage.getItem('noti.language') || '';
  } catch {
    /* Storage is optional. */
  }
  if (chosen === 'vi' || chosen === 'en') return chosen;
  return typeof navigator !== 'undefined' && /^vi\b/i.test(navigator.language || '') ? 'vi' : 'en';
}
function readPreference(key: string) {
  try {
    return sessionStorage.getItem(`noti.${key}`) || '';
  } catch {
    return '';
  }
}
function writePreference(key: string, value: string) {
  try {
    sessionStorage.setItem(`noti.${key}`, value);
  } catch {
    /* Optional tab storage. */
  }
}
