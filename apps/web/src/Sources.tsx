import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { LoadingStatus, SkeletonList } from './ui/Loader';
import { createRemoteResource as createResource, accessScope } from './resource';
import { ArrowLeft, BookOpen, ExternalLink, Globe, Search, X } from 'lucide-solid';
import { get, errorText, safeLink } from './api';
import { scoped } from './App';
import Pagination, { pageSuffix } from './Pagination';
import { SourceRow, formatLabel, type SourceItem, type VersionItem } from './CollectionPreview';
import { DownloadButton, fileName } from './ui/Download';
import { formatDate, type Lang } from './ui/format';
import { fill, t } from './ui/i18n';
import { ConfidenceDetails } from './ui/Confidence';
import { FetchedDate, OriginTag } from './ui/Origin';
import './ui/sources.css';

// Diacritic- and case-insensitive matching so "quy che" finds "Quy chế".
const fold = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const squash = (value: string) => value.replace(/\s+/g, ' ').trim();
export const ended = (v: VersionItem) => !!v.effective_until && Date.parse(v.effective_until) < Date.now();

/** In-app reader for one edition; a cited passage and page bring the reader to that spot. */
export const documentHref = (sourceId: string, versionId: string, locate?: { page?: number | null; chunk?: string; fromAnswer?: boolean }) => {
  const query = new URLSearchParams();
  if (locate?.page) query.set('page', String(locate.page));
  if (locate?.chunk) query.set('chunk', locate.chunk);
  if (locate?.fromAnswer) query.set('from', 'answer');
  const suffix = query.toString();
  return `#/sources/${sourceId}/versions/${versionId}${suffix ? `?${suffix}` : ''}`;
};

/** Student-facing wording for review states; approved needs no extra words. */
const statusWords: Record<Lang, Record<VersionItem['status'], string>> = {
  en: {
    draft: 'Draft · not yet published',
    quarantined: 'Held for safety checks',
    pending_review: 'Awaiting review',
    approved: '',
    archived: '',
    failed: 'Could not be processed',
  },
  vi: {
    draft: 'Bản nháp · chưa công bố',
    quarantined: 'Đang tạm giữ để kiểm tra an toàn',
    pending_review: 'Đang chờ duyệt',
    approved: '',
    archived: '',
    failed: 'Không xử lý được',
  },
};
const indexingWords: Record<Lang, Record<VersionItem['indexing'], string>> = {
  en: {
    pending: 'Being prepared for search',
    running: 'Being prepared for search',
    ready: '',
    failed: 'Not searchable right now',
    disabled: 'Not used for answers',
  },
  vi: {
    pending: 'Đang chuẩn bị để tìm kiếm',
    running: 'Đang chuẩn bị để tìm kiếm',
    ready: '',
    failed: 'Hiện chưa tìm kiếm được',
    disabled: 'Không dùng để trả lời',
  },
};

// Page copy for the collection, a document's editions and the reader. The reader's shared words live in i18n.ts.
const copy = {
  en: {
    intro: 'Original documents available to your account, with their current editions.',
    allSources: 'All sources',
    sourceDocument: 'Source document',
    unavailable: 'The collection is unavailable. Please return when the institution list is available.',
    opening: 'Opening the passage…',
    loading: 'Loading sources…',
    search: 'Search documents',
    placeholder: 'Title, e.g. regulation',
    filter: 'Filter by format',
    allFormats: 'All formats',
    pageOnly: 'Search covers the documents on this page.',
    count: '{shown} of {total} documents',
    none: 'No sources are available to your account yet.',
    redeem: 'Redeem an invitation',
    noneMiddle: ' from your institution, or ',
    howAdded: 'read how collections are added',
    noMatch: 'No documents on this page match',
    thatFormat: ' that format',
    clear: 'Clear search',
    sourcePages: 'Source pages',
    editions: 'Editions',
    noEditions: 'No editions of this document are available yet.',
    openVersion: 'Open original version',
    versionPages: 'Version pages',
    expired: 'Expired version · historical citation',
    ended: 'Ended',
    from: 'In effect from',
    until: 'until',
    untilOnly: 'In effect until',
  },
  vi: {
    intro: 'Tài liệu gốc mà tài khoản của bạn được xem, kèm ấn bản hiện hành.',
    allSources: 'Tất cả nguồn',
    sourceDocument: 'Tài liệu nguồn',
    unavailable: 'Chưa xem được thư viện tài liệu. Hãy quay lại khi danh sách trường đã sẵn sàng.',
    opening: 'Đang mở đoạn trích…',
    loading: 'Đang tải nguồn…',
    search: 'Tìm tài liệu',
    placeholder: 'Tên tài liệu, ví dụ: quy chế',
    filter: 'Lọc theo định dạng',
    allFormats: 'Mọi định dạng',
    pageOnly: 'Chỉ tìm trong các tài liệu ở trang này.',
    count: '{shown} trên {total} tài liệu',
    none: 'Tài khoản của bạn chưa có nguồn nào.',
    redeem: 'Dùng lời mời',
    noneMiddle: ' từ trường của bạn, hoặc ',
    howAdded: 'đọc cách thêm tài liệu vào thư viện',
    noMatch: 'Không có tài liệu nào ở trang này khớp với',
    thatFormat: ' định dạng đó',
    clear: 'Xóa tìm kiếm',
    sourcePages: 'Các trang nguồn',
    editions: 'Các ấn bản',
    noEditions: 'Tài liệu này chưa có ấn bản nào.',
    openVersion: 'Mở bản gốc',
    versionPages: 'Các trang ấn bản',
    expired: 'Ấn bản đã hết hiệu lực · trích dẫn lịch sử',
    ended: 'Hết hiệu lực ngày',
    from: 'Có hiệu lực từ',
    until: 'đến',
    untilOnly: 'Có hiệu lực đến',
  },
} as const;

export function validity(v: VersionItem, lang: Lang = 'en') {
  const c = copy[lang];
  if (ended(v)) return `${c.ended} ${formatDate(v.effective_until!, lang)}`;
  if (v.effective_from) {
    const from = `${c.from} ${formatDate(v.effective_from, lang)}`;
    return v.effective_until ? `${from} ${c.until} ${formatDate(v.effective_until, lang)}` : from;
  }
  if (v.effective_until) return `${c.untilOnly} ${formatDate(v.effective_until, lang)}`;
  return v.status === 'archived' ? '' : t(lang, 'inEffect');
}

export default function Sources(props: {
  institution: string;
  source?: string;
  citation?: string;
  lang?: Lang;
  /** The citation belongs to the reader's private space, where a kept page reads "Saved by you". */
  personal?: boolean | undefined;
  /** Closes the citation reader; rendered as a close button when supplied. */
  onClose?: () => void;
}) {
  const [cursor, setCursor] = createSignal('');
  const [versionCursor, setVersionCursor] = createSignal('');
  const [query, setQuery] = createSignal('');
  const [format, setFormat] = createSignal<SourceItem['kind'] | ''>('');
  let reader: HTMLElement | undefined;
  let searchInput: HTMLInputElement | undefined;
  const [sources] = createResource(
    () =>
      props.institution && !props.source && !props.citation
        ? { id: props.institution, cursor: cursor() }
        : false,
    (key) =>
      get(
        scoped(key.id, '/sources') +
          (key.cursor ? `?cursor=${encodeURIComponent(key.cursor)}` : ''),
        'SourcePage',
      ),
  );
  const [source] = createResource(
    () =>
      props.institution && props.source ? { id: props.institution, source: props.source } : false,
    (key) => get(scoped(key.id, '/sources/{source_id}', { source_id: key.source }), 'Source'),
  );
  const [versions] = createResource(
    () => (source() ? { source: source()!, cursor: versionCursor() } : false),
    (key) =>
      get(
        scoped(key.source.institution_id, '/sources/{source_id}/versions', {
          source_id: key.source.id,
        }) + pageSuffix(key.cursor),
        'VersionPage',
      ),
  );
  const [evidence] = createResource(
    () =>
      props.institution && props.citation
        ? { id: props.institution, citation: props.citation }
        : false,
    (key) =>
      get(scoped(key.id, '/citations/{citation_id}', { citation_id: key.citation }), 'Evidence'),
  );
  // A web page is not a library document: it has no edition, stored passage or file to read here.
  const approved = () => {
    const e = evidence();
    return e && e.origin !== 'web' ? e : false;
  };
  const [version] = createResource(
    approved,
    (e) =>
      get(
        scoped(e.institution_id, '/versions/{version_id}', { version_id: e.version_id }),
        'Version',
      ),
  );
  const [chunk] = createResource(
    approved,
    (e) => get(scoped(e.institution_id, '/chunks/{chunk_id}', { chunk_id: e.chunk_id }), 'Chunk'),
  );
  // The cited document's format decides the download's file extension.
  const [origin] = createResource(
    approved,
    (e) => get(scoped(e.institution_id, '/sources/{source_id}', { source_id: e.source_id }), 'Source'),
  );
  createEffect(() => {
    if (evidence()) queueMicrotask(() => reader?.focus());
  });
  // Search and format chips only filter the page already loaded; nothing extra is requested.
  const formats = createMemo(() => [...new Set(sources()?.items.map((s) => s.kind) ?? [])]);
  const visible = createMemo(() => {
    const needle = fold(query().trim());
    return (sources()?.items ?? []).filter(
      (s) => (!format() || s.kind === format()) && (!needle || fold(s.title).includes(needle)),
    );
  });
  const filtering = () => !!query().trim() || !!format();
  const clearFilters = () => {
    setQuery('');
    setFormat('');
    searchInput?.focus();
  };
  const changePage = (next: string) => {
    setCursor(next);
    setQuery('');
    setFormat('');
  };
  // The session check runs first; requests start once the access scope is known.
  const loading = () =>
    (accessScope() === 'initial' && !!props.institution) ||
    sources.loading ||
    source.loading ||
    evidence.loading ||
    versions.loading;
  const error = () =>
    sources.error || source.error || evidence.error || versions.error || version.error || chunk.error;
  const lang = () => props.lang ?? 'en';
  const c = () => copy[lang()];
  return (
    <section class="sources">
      <Show when={!props.citation && !props.source}>
        <h1 tabIndex={-1}>{t(lang(), 'navSources')}</h1>
        <p class="muted">{c().intro}</p>
      </Show>
      <Show when={props.source}>
        <a class="back-link" href="#/sources">
          <ArrowLeft size={16} aria-hidden="true" />
          {c().allSources}
        </a>
        {/* Always rendered so route focus lands here; the title fills in once loaded. */}
        <h1 tabIndex={-1} class="source-title">
          {source()?.title ?? c().sourceDocument}
        </h1>
      </Show>
      <Show when={!props.institution}>
        <p class="notice">{c().unavailable}</p>
      </Show>
      <Show when={loading()}>
        <LoadingStatus>{props.citation ? c().opening : c().loading}</LoadingStatus>
        <SkeletonList rows={props.citation ? 1 : 4} />
      </Show>
      <Show when={error()}>
        <div class="notice" role="alert">
          {errorText(error())} <a href="#/auth">{t(lang(), 'signIn')}</a>
        </div>
      </Show>
      <Show when={sources()}>
        {(data) => (
          <>
            <Show when={data().items.length}>
              <div class="source-filters">
                <label class="source-search">
                  <span class="source-search-label">{c().search}</span>
                  <span class="source-search-field">
                    <Search size={18} aria-hidden="true" />
                    <input
                      ref={searchInput}
                      type="search"
                      value={query()}
                      onInput={(e) => setQuery(e.currentTarget.value)}
                      placeholder={c().placeholder}
                      autocomplete="off"
                    />
                  </span>
                </label>
                <Show when={formats().length > 1}>
                  <div class="format-chips" role="group" aria-label={c().filter}>
                    <button
                      type="button"
                      class="chip-button"
                      aria-pressed={format() === ''}
                      onClick={() => setFormat('')}
                    >
                      {c().allFormats}
                    </button>
                    <For each={formats()}>
                      {(kind) => (
                        <button
                          type="button"
                          class="chip-button"
                          aria-pressed={format() === kind}
                          onClick={() => setFormat(format() === kind ? '' : kind)}
                        >
                          {formatLabel(kind, lang())}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
                <Show when={data().next_cursor || cursor()}>
                  <p class="source-filter-hint">{c().pageOnly}</p>
                </Show>
              </div>
            </Show>
            <Show when={filtering()}>
              <p class="source-count" role="status">
                {fill(c().count, { shown: String(visible().length), total: String(data().items.length) })}
              </p>
            </Show>
            <For
              each={visible()}
              fallback={
                <Show
                  when={filtering()}
                  fallback={
                    <div class="source-empty">
                      <p>{c().none}</p>
                      <p>
                        <a href="#/auth">{c().redeem}</a>
                        {c().noneMiddle}
                        <a href="#/help">{c().howAdded}</a>.
                      </p>
                    </div>
                  }
                >
                      <div class="source-empty">
                    <p>
                      {c().noMatch}
                      {query().trim() ? ` “${query().trim()}”` : c().thatFormat}.
                    </p>
                    <button type="button" onClick={clearFilters}>
                      <X size={16} aria-hidden="true" />
                      {c().clear}
                    </button>
                  </div>
                </Show>
              }
            >
              {(s, i) => <SourceRow source={s} index={i()} lang={lang()} />}
            </For>
            <Pagination
              cursor={cursor()}
              next={data().next_cursor}
              change={changePage}
              label={c().sourcePages}
            />
          </>
        )}
      </Show>
      <Show when={source()}>
        {(s) => (
          <>
            <p class="source-facts">
              <span class="format-tag">{formatLabel(s().kind, lang())}</span>
              <Show when={safeLink(s().original_url)}>
                {(url) => (
                  <a href={url()} target="_blank" rel="noopener noreferrer">
                    {t(lang(), 'publisherPage')} <ExternalLink size={16} aria-hidden="true" />
                  </a>
                )}
              </Show>
            </p>
            <h2 class="versions-heading">{c().editions}</h2>
            <For
              each={versions()?.items}
              fallback={
                <Show when={versions()}>
                  <p class="muted">{c().noEditions}</p>
                </Show>
              }
            >
              {(v, i) => {
                const isCurrent = () => v.id === s().current_version_id && v.status !== 'archived' && !ended(v);
                const old = () => v.status === 'archived' || ended(v);
                const note = () =>
                  [statusWords[lang()][v.status], v.status === 'approved' ? indexingWords[lang()][v.indexing] : '']
                    .filter(Boolean)
                    .join(' · ');
                return (
                  <article class="version-row stagger-in" classList={{ 'version-old': old() }} style={{ '--i': i() }}>
                    <div class="version-head">
                      <h3>{v.label}</h3>
                      <Show when={isCurrent()}>
                        <span class="chip chip-current">{t(lang(), 'current')}</span>
                      </Show>
                      <Show when={!isCurrent() && old()}>
                        <span class="chip chip-old">{t(lang(), 'superseded')}</span>
                      </Show>
                    </div>
                    <Show when={validity(v, lang())}>{(text) => <p>{text()}</p>}</Show>
                    <Show when={note()}>{(text) => <p class="version-note">{text()}</p>}</Show>
                    <div class="version-actions">
                      <a href={documentHref(s().id, v.id)}>
                        <BookOpen size={16} aria-hidden="true" />
                        {c().openVersion}
                      </a>
                      <DownloadButton
                        href={scoped(props.institution, '/versions/{version_id}/file', { version_id: v.id })}
                        filename={fileName(s().title, v.label, s().kind)}
                        label={`${t(lang(), 'downloadOriginal')} (${formatLabel(s().kind, lang())})`}
                      />
                    </div>
                  </article>
                );
              }}
            </For>
          </>
        )}
      </Show>
      <Show when={props.source}>
        <Pagination
          cursor={versionCursor()}
          next={versions()?.next_cursor}
          change={setVersionCursor}
          label={c().versionPages}
        />
      </Show>
      <Show when={evidence()}>
        {(e) => {
          const web = () => e().origin === 'web';
          const expired = () => !!version() && ended(version()!);
          const superseded = () => expired() || version()?.status === 'archived';
          const locator = () =>
            [
              e().locator.page ? `${t(lang(), 'page')} ${e().locator.page}` : '',
              e().locator.section ? `${t(lang(), 'section')}: ${e().locator.section}` : '',
            ]
              .filter(Boolean)
              .join(' · ');
          // Only offer the full passage when it adds something beyond the quote.
          const fuller = () => {
            const text = chunk()?.text;
            return text && squash(text) !== squash(e().quote) ? text : undefined;
          };
          return (
            <article class="reader" ref={reader} tabIndex={-1} aria-label="Source citation">
              <Show when={props.onClose}>
                <button type="button" class="reader-close" aria-label={t(lang(), 'closePassage')} onClick={() => props.onClose?.()}>
                  <X size={18} aria-hidden="true" />
                </button>
              </Show>
              <h3>{e().title}</h3>
              <p class="reader-meta">
                <span>{e().version_label}</span>
                <Show when={locator()}>
                  <span>{locator()}</span>
                </Show>
                <Show when={superseded()}>
                  <span class="chip chip-old">{t(lang(), 'superseded')}</span>
                </Show>
                <Show when={version()?.status === 'approved' && !expired()}>
                  <span class="chip chip-current">{t(lang(), 'inEffect')}</span>
                </Show>
              </p>
              <div class="source-meta">
                <OriginTag origin={e().origin} domain={e().domain} lang={lang()} personal={props.personal} />
                <Show when={web()}>
                  <FetchedDate at={e().retrieved_at} lang={lang()} />
                </Show>
                <ConfidenceDetails confidence={e().confidence} lang={lang()} />
              </div>
              <Show when={web()}>
                <p class="web-notice" role="note">
                  <Globe size={16} aria-hidden="true" />
                  <span>{t(lang(), 'webPassageNotice')}</span>
                </p>
              </Show>
              <Show when={expired()}>
                <p class="notice">{c().expired}</p>
              </Show>
              <div class="reader-passage">
                <span class="mono">{t(lang(), 'citedPassage')}</span>
                <blockquote class="settle">{e().quote}</blockquote>
              </div>
              <Show when={fuller()}>
                {(text) => (
                  <details>
                    <summary>{t(lang(), 'showFullPassage')}</summary>
                    <p class="passage">{text()}</p>
                  </details>
                )}
              </Show>
              <div class="reader-links">
                <Show when={!web()}>
                  <a
                    class="reader-open"
                    href={documentHref(e().source_id, e().version_id, { page: e().locator.page, chunk: e().chunk_id, fromAnswer: true })}
                  >
                    <BookOpen size={16} aria-hidden="true" />
                    {t(lang(), 'openOriginal')}
                    {e().locator.page ? ` · ${t(lang(), 'page')} ${e().locator.page}` : ''}
                  </a>
                  <DownloadButton
                    href={scoped(props.institution, '/versions/{version_id}/file', { version_id: e().version_id })}
                    filename={fileName(e().title, e().version_label, origin()?.kind)}
                    label={`${t(lang(), 'downloadOriginal')} (${e().version_label})`}
                  />
                </Show>
                <Show when={safeLink(e().original_url)}>
                  {(url) => (
                    <a href={url()} target="_blank" rel="noopener noreferrer">
                      {t(lang(), web() ? 'openWebPage' : 'publisherPage')} <ExternalLink size={16} aria-hidden="true" />
                    </a>
                  )}
                </Show>
              </div>
            </article>
          );
        }}
      </Show>
    </section>
  );
}
