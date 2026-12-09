import { createMemo, createSignal, For, Show } from 'solid-js';
import { ArrowUpRight, Search, ArrowRight } from 'lucide-solid';
import { questions } from './Sections';
import type { Lang } from '../ui/format';
import type { Access } from './access';
import { t, tx } from '../ui/i18n';

const categories = [
  { value: 'All', vi: 'Tất cả' },
  { value: 'Answers', vi: 'Câu trả lời' },
  { value: 'Sources', vi: 'Tài liệu' },
  { value: 'Accounts', vi: 'Tài khoản' },
  { value: 'Pilot', vi: 'Thử nghiệm' },
] as const;

export function Help(props: { lang: Lang; access: Access }) {
  const [query, setQuery] = createSignal('');
  const [category, setCategory] = createSignal('All');
  const x = (en: string, vi: string) => tx(props.lang, en, vi);
  const results = createMemo(() => {
    const term = query().trim().toLocaleLowerCase();
    return questions(props.lang, props.access).filter(
      (item) =>
        (category() === 'All' || item.category === category()) &&
        `${item.question} ${item.answer}`.toLocaleLowerCase().includes(term),
    );
  });
  return (
    <div class="site-help" lang={props.lang}>
      <div class="site-help-tools">
        <label for="help-search">{x('Search help', 'Tìm trong trợ giúp')}</label>
        <div class="site-search">
          <Search size={18} />
          <input
            id="help-search"
            type="search"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            placeholder={x('Try sources, Vietnamese or sign in', 'Thử: tài liệu, tiếng Việt, đăng nhập')}
          />
        </div>
        <div class="site-help-categories" role="group" aria-label={x('Help categories', 'Nhóm trợ giúp')}>
          <For each={categories}>
            {(item) => (
              <button aria-pressed={category() === item.value} onClick={() => setCategory(item.value)}>
                {x(item.value, item.vi)}
              </button>
            )}
          </For>
        </div>
      </div>
      <p role="status" class="site-fine">
        {props.lang === 'vi' ? `Tìm thấy ${results().length} câu trả lời` : `${results().length} ${results().length === 1 ? 'answer' : 'answers'} found`}
      </p>
      <div class="site-faq">
        <For each={results()}>
          {(item) => (
            <details lang={item.lang}>
              <summary>{item.question}</summary>
              <p>{item.answer}</p>
              <a class="site-inline-link" href={item.href}>
                {item.action} <ArrowRight size={16} />
              </a>
            </details>
          )}
        </For>
      </div>
      <Show when={!results().length}>
        <div class="site-empty">
          <h2>{x('No matching help articles.', 'Không có bài trợ giúp phù hợp.')}</h2>
          <p>{x('Try a broader phrase or another category. You can also contact us.', 'Thử cụm từ rộng hơn hoặc nhóm khác. Bạn cũng có thể liên hệ với chúng tôi.')}</p>
          <button
            onClick={() => {
              setQuery('');
              setCategory('All');
            }}
          >
            {x('Clear filters', 'Xóa bộ lọc')}
          </button>
          <a class="site-inline-link" href="#/contact">
            {x('Contact us', 'Liên hệ')} <ArrowRight size={16} />
          </a>
        </div>
      </Show>
    </div>
  );
}

const topics = [
  {
    value: 'Pilot access',
    vi: 'Tham gia thử nghiệm',
    en_detail: 'Describe your role, what you want to learn from the pilot and whether you need student or institutional access.',
    vi_detail: 'Mô tả vai trò của bạn, điều bạn muốn tìm hiểu từ chương trình thử nghiệm và bạn cần quyền truy cập cho sinh viên hay cho trường.',
  },
  {
    value: 'Institutional documents',
    vi: 'Tài liệu của trường',
    en_detail: 'Describe the document types, who owns them and who can review updates. Start with public document titles, not private attachments.',
    vi_detail: 'Mô tả loại tài liệu, ai phụ trách và ai có thể duyệt bản cập nhật. Hãy bắt đầu bằng tên các tài liệu công khai, không gửi tệp đính kèm riêng tư.',
  },
  {
    value: 'Incorrect answer',
    vi: 'Câu trả lời sai',
    en_detail: 'Identify the question topic, questionable claim and source title or version. Leave out private conversation text and personal records.',
    vi_detail: 'Nêu chủ đề câu hỏi, nhận định đáng ngờ và tên hoặc phiên bản của nguồn. Đừng kèm nội dung trò chuyện riêng hay hồ sơ cá nhân.',
  },
  {
    value: 'Account or privacy concern',
    vi: 'Tài khoản hoặc quyền riêng tư',
    en_detail: 'Ask for a suitable private contact method first. Never post passwords, session links, tokens or student records.',
    vi_detail: 'Hãy hỏi trước một kênh liên hệ riêng phù hợp. Không bao giờ đăng mật khẩu, liên kết phiên, mã truy cập hay hồ sơ sinh viên.',
  },
] as const;

export function Contact(props: { lang: Lang }) {
  const x = (en: string, vi: string) => tx(props.lang, en, vi);
  return (
    <div class="site-contact-grid" lang={props.lang}>
      <div>
        <h2>{x('Get in touch.', 'Liên hệ.')}</h2>
        <p>
          {x(
            'Universities can request a space directly; it reaches the operator for review. For anything else, noti.school is built by InugamiDev and reachable through GitHub.',
            'Trường đại học có thể gửi yêu cầu mở không gian trực tiếp; yêu cầu sẽ đến người vận hành để xem xét. Với các vấn đề khác, noti.school do InugamiDev xây dựng và có thể liên hệ qua GitHub.',
          )}
        </p>
        <div class="site-actions">
          <a class="primary" href="#/universities">
            {t(props.lang, 'requestTitle')} <ArrowRight size={18} />
          </a>
          <a class="site-inline-link" href="https://github.com/InugamiDev">
            {x('Open GitHub profile', 'Mở hồ sơ GitHub')} <ArrowUpRight size={18} />
          </a>
        </div>
        <p class="site-fine">{x('Please don’t post passwords or personal records in public.', 'Vui lòng không đăng mật khẩu hay hồ sơ cá nhân ở nơi công khai.')}</p>
      </div>
      {/* intent: every topic and what to prepare is visible at once, each with a real next step; the
          old topic menu only changed this text and led nowhere. status: done | confidence: high */}
      <ul class="site-contact-topics">
        <For each={topics}>
          {(item) => (
            <li>
              <h3>{x(item.value, item.vi)}</h3>
              <p>{props.lang === 'vi' ? item.vi_detail : item.en_detail}</p>
              <Show when={item.value === 'Pilot access' || item.value === 'Institutional documents'}>
                <a class="site-inline-link" href="#/universities">{t(props.lang, 'requestTitle')} <ArrowRight size={16} /></a>
              </Show>
              <Show when={item.value === 'Incorrect answer'}>
                <span class="site-fine">{x('Use “Report an issue” under the answer.', 'Dùng nút “Báo lỗi” bên dưới câu trả lời.')}</span>
              </Show>
              <Show when={item.value === 'Account or privacy concern'}>
                <a class="site-inline-link" href="https://github.com/InugamiDev">{x('Ask on GitHub for a private channel', 'Hỏi qua GitHub để có kênh riêng')} <ArrowUpRight size={16} /></a>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}
