import { createSignal, For, Show } from 'solid-js';
import { ArrowRight } from 'lucide-solid';
import { Band } from './Band';
import './home.css';
import CollectionPreview from '../CollectionPreview';
import { t, type StringKey } from '../ui/i18n';
import type { Lang } from '../ui/format';
import { byRegistration, methodsLine, type Access } from './access';

/** Picks the copy for the page language; marketing copy lives beside its markup, in both languages. */
export const tr = (lang: Lang, en: string, vi: string) => (lang === 'vi' ? vi : en);
type Pair = readonly [en: string, vi: string];
const pick = (lang: Lang, pair: Pair) => pair[lang === 'vi' ? 1 : 0];

type Question = { category: string; question: string; answer: string; href: string; action: string; lang?: Lang };
type Entry = { category: string; question: Pair; answer: Pair; href: string; action: Pair };

const entries: readonly Entry[] = [
  {
    category: 'Answers',
    question: ['Can I ask in Vietnamese?', 'Tôi hỏi bằng tiếng Việt được không?'],
    answer: [
      'Yes. Choose Tiếng Việt in the question composer, or English. You can switch for any question.',
      'Được. Hãy chọn Tiếng Việt hoặc English trong ô đặt câu hỏi. Bạn có thể đổi ngôn ngữ cho từng câu hỏi.',
    ],
    href: '#/',
    action: ['Go to the question composer', 'Đến ô đặt câu hỏi'],
  },
  {
    category: 'Sources',
    question: ['Does noti.school have all HCMIU documents?', 'noti.school có đủ mọi tài liệu của HCMIU không?'],
    answer: [
      'Not yet. The collection grows as documents are reviewed and published. The source library shows every document available to your account, with its version.',
      'Chưa. Bộ sưu tập lớn dần khi tài liệu được duyệt và công bố. Thư viện tài liệu liệt kê mọi tài liệu tài khoản của bạn xem được, kèm phiên bản.',
    ],
    href: '#/sources',
    action: ['Check source availability', 'Xem những tài liệu đang có'],
  },
  {
    category: 'Answers',
    question: ['What if there is no supported answer?', 'Nếu không có câu trả lời đủ căn cứ thì sao?'],
    answer: [
      'noti.school tells you so instead of guessing. Try a more specific question, browse the source library, or ask the responsible university office.',
      'noti.school sẽ nói rõ điều đó thay vì đoán. Hãy thử hỏi cụ thể hơn, xem thư viện tài liệu, hoặc hỏi phòng ban phụ trách của trường.',
    ],
    href: '#/sources',
    action: ['Look for a source', 'Tìm một tài liệu'],
  },
  {
    category: 'Sources',
    question: ['Can I report an incorrect answer?', 'Tôi có thể báo một câu trả lời sai không?'],
    answer: [
      'Use the feedback action on an answer. Identify the claim and the relevant source passage. Avoid including student IDs, personal records or other sensitive information in a report.',
      'Hãy dùng nút báo lỗi ở câu trả lời. Nêu rõ nội dung sai và đoạn nguồn liên quan. Đừng đưa mã số sinh viên, hồ sơ cá nhân hay thông tin nhạy cảm khác vào báo cáo.',
    ],
    href: '#/history',
    action: ['Find a previous answer', 'Tìm một câu trả lời trước đây'],
  },
  {
    category: 'Pilot',
    question: ['Is this an official university service?', 'Đây có phải dịch vụ chính thức của trường không?'],
    answer: [
      'No. noti.school is an independent service and is not affiliated with any university. For important decisions, confirm with the original document and the responsible office.',
      'Không. noti.school là dịch vụ độc lập và không trực thuộc trường đại học nào. Với những quyết định quan trọng, hãy đối chiếu với văn bản gốc và phòng ban phụ trách.',
    ],
    href: '#/about',
    action: ['About the project', 'Về dự án'],
  },
  {
    category: 'Accounts',
    question: ['Why can’t I sign in or reset my password?', 'Vì sao tôi không đăng nhập hoặc đặt lại mật khẩu được?'],
    answer: [
      'The account page shows when sign-in or email is temporarily unavailable. Your question draft stays in this tab, so you can come back to it. Contact us if it keeps happening.',
      'Trang tài khoản cho biết khi việc đăng nhập hoặc gửi email tạm thời chưa dùng được. Bản nháp câu hỏi vẫn nằm trong thẻ này để bạn quay lại. Hãy liên hệ nếu tình trạng này kéo dài.',
    ],
    href: '#/contact',
    action: ['Get access help', 'Nhờ hỗ trợ truy cập'],
  },
  {
    category: 'Answers',
    question: ['Why did my answer stop or become unavailable?', 'Vì sao câu trả lời bị dừng hoặc không dùng được?'],
    answer: [
      'A stopped request may still finish in the background. Ask the same question again and noti.school picks up the same request instead of starting over.',
      'Một yêu cầu đã dừng vẫn có thể hoàn tất ở phía sau. Hãy hỏi lại đúng câu đó, noti.school sẽ tiếp tục yêu cầu cũ thay vì bắt đầu lại.',
    ],
    href: '#/answer',
    action: ['Return to the answer workspace', 'Quay lại trang trả lời'],
  },
  {
    category: 'Sources',
    question: ['Why can’t I open a source?', 'Vì sao tôi không mở được một tài liệu?'],
    answer: [
      'The document may be restricted to a different institution or account, or a version may no longer be current. Sign in with the right account and check the library. A citation does not grant access to a restricted document.',
      'Tài liệu có thể chỉ dành cho trường hoặc tài khoản khác, hoặc phiên bản đó không còn hiện hành. Hãy đăng nhập đúng tài khoản và xem trong thư viện. Một trích dẫn không cấp quyền xem tài liệu bị giới hạn.',
    ],
    href: '#/sources',
    action: ['Open the source library', 'Mở thư viện tài liệu'],
  },
  {
    category: 'Pilot',
    question: ['Can my institution contribute documents?', 'Trường của tôi có thể đóng góp tài liệu không?'],
    answer: [
      'Start by discussing scope, ownership and who can approve updates. A proposed document is not shown as an approved source until it has been reviewed and published into the collection.',
      'Hãy bắt đầu bằng việc trao đổi về phạm vi, đơn vị quản lý và người được duyệt cập nhật. Tài liệu đề xuất chỉ được hiển thị là nguồn đã duyệt sau khi được xem xét và công bố vào bộ sưu tập.',
    ],
    href: '#/universities',
    action: ['Explore institutional participation', 'Tìm hiểu cách trường tham gia'],
  },
];
const read = (lang: Lang, entry: Entry): Question => ({
  category: entry.category,
  question: pick(lang, entry.question),
  answer: pick(lang, entry.answer),
  href: entry.href,
  action: pick(lang, entry.action),
  lang,
});

// Where answers come from: the promise the product makes about evidence.
const evidenceQuestion = (lang: Lang): Question => ({
  category: 'Answers',
  question: t(lang, 'faqEvidenceQuestion'),
  answer: t(lang, 'faqEvidenceAnswer'),
  href: '#/sources',
  action: t(lang, 'faqEvidenceAction'),
  lang,
});

// How to join follows the registration mode the server reports and names only available sign-in methods.
const joinQuestion = (lang: Lang, access: Access): Question => ({
  category: 'Accounts',
  question: t(lang, 'faqJoinQuestion'),
  answer: [t(lang, byRegistration(access, 'faqJoinInvite', 'faqJoinDomains')), methodsLine(lang, access.methods)].filter(Boolean).join(' '),
  href: '#/auth',
  action: t(lang, 'faqJoinAction'),
  lang,
});

/** Help answers for a reader, with the evidence answer first after the language question. */
export const questions = (lang: Lang, access: Access): readonly Question[] => [
  read(lang, entries[0]!),
  evidenceQuestion(lang),
  ...entries.slice(1, 3).map((entry) => read(lang, entry)),
  joinQuestion(lang, access),
  ...entries.slice(3).map((entry) => read(lang, entry)),
];

export function FAQ(props: { compact?: boolean; lang: Lang; access: Access }) {
  const items = () => (props.compact ? questions(props.lang, props.access).slice(0, 6) : questions(props.lang, props.access));
  return (
    <div class="site-faq">
      <For each={items()}>
        {(item) => (
          <details lang={item.lang}>
            <summary>{item.question}</summary>
            <p>{item.answer}</p>
            <a class="site-inline-link" href={item.href}>
              {item.action} <ArrowRight size={15} />
            </a>
          </details>
        )}
      </For>
    </div>
  );
}

const stages: readonly { label: Pair; title: Pair; body: Pair; detail: Pair }[] = [
  {
    label: ['Collect', 'Thu thập'],
    title: ['Start with documents you can stand behind.', 'Bắt đầu từ những tài liệu bạn chịu trách nhiệm được.'],
    body: [
      'Identify the handbooks, course information and procedures students actually ask about. Establish who owns each source before proposing an upload or official URL.',
      'Xác định sổ tay, thông tin môn học và quy trình mà sinh viên thật sự hay hỏi. Làm rõ đơn vị quản lý từng nguồn trước khi đề xuất tải lên hoặc dùng một địa chỉ chính thức.',
    ],
    detail: ['Source owner · document scope · original location', 'Đơn vị quản lý · phạm vi tài liệu · nơi lưu bản gốc'],
  },
  {
    label: ['Review', 'Xem xét'],
    title: ['Read what the system will read.', 'Đọc đúng những gì hệ thống sẽ đọc.'],
    body: [
      'Check extracted passages, page boundaries and version information. Unreadable scans and incomplete material need attention before a source can support an answer.',
      'Kiểm tra các đoạn đã trích, ranh giới trang và thông tin phiên bản. Bản quét khó đọc và tài liệu thiếu cần được xử lý trước khi một nguồn có thể làm căn cứ cho câu trả lời.',
    ],
    detail: ['Readable text · version · effective dates', 'Văn bản đọc được · phiên bản · ngày hiệu lực'],
  },
  {
    label: ['Publish', 'Công bố'],
    title: ['Make an approved version available.', 'Đưa phiên bản đã duyệt vào sử dụng.'],
    body: [
      'An authorized administrator approves the source and checks indexing status. A submitted file alone is not a published source, and a new version should not quietly inherit trust.',
      'Quản trị viên có thẩm quyền duyệt nguồn và kiểm tra tình trạng lập chỉ mục. Một tệp vừa gửi lên chưa phải là nguồn đã công bố, và phiên bản mới không mặc nhiên được tin cậy như bản cũ.',
    ],
    detail: ['Approval · current version · indexing status', 'Phê duyệt · phiên bản hiện hành · tình trạng lập chỉ mục'],
  },
  {
    label: ['Improve', 'Cải thiện'],
    title: ['Use questions to find information gaps.', 'Dùng câu hỏi để tìm chỗ còn thiếu thông tin.'],
    body: [
      'Review reported answers, outdated sources and ingestion failures. Correct the source or its metadata, then review the update before making it available to students.',
      'Xem lại các câu trả lời bị báo lỗi, nguồn đã cũ và lỗi khi nhập tài liệu. Sửa nguồn hoặc thông tin mô tả, rồi xem xét bản cập nhật trước khi đưa đến sinh viên.',
    ],
    detail: ['Student feedback · source correction · renewed review', 'Phản hồi của sinh viên · sửa nguồn · xem xét lại'],
  },
];

export function Workflow(props: { lang?: Lang }) {
  const lang = () => props.lang ?? 'en';
  const [stage, setStage] = createSignal(0);
  return (
    <div class="site-workflow" lang={lang()}>
      <div class="site-process-controls" role="group" aria-label={tr(lang(), 'Document approval stages', 'Các bước duyệt tài liệu')}>
        <For each={stages}>
          {(item, index) => (
            <button aria-pressed={stage() === index()} aria-controls="workflow-preview" onClick={() => setStage(index())}>
              <span aria-hidden="true">0{index() + 1}</span>
              {pick(lang(), item.label)}
            </button>
          )}
        </For>
      </div>
      <div id="workflow-preview" class="site-process-preview" aria-live="polite">
        <Show when={stages[stage()]} keyed>
          {(item) => (
            <div class="site-fade">
              <span class="site-label">{pick(lang(), item.label)}</span>
              <h3>{pick(lang(), item.title)}</h3>
              <p>{pick(lang(), item.body)}</p>
              <p class="site-process-detail">{pick(lang(), item.detail)}</p>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}

const documentKinds: readonly { title: Pair; detail: Pair }[] = [
  {
    title: ['Handbooks & regulations', 'Sổ tay và quy chế'],
    detail: ['Find a rule in context, with its section and version.', 'Tìm một quy định trong đúng ngữ cảnh, kèm mục và phiên bản.'],
  },
  {
    title: ['Course information', 'Thông tin môn học'],
    detail: ['Connect a course question to the document that describes it.', 'Nối câu hỏi về môn học với tài liệu mô tả môn đó.'],
  },
  {
    title: ['Forms & procedures', 'Biểu mẫu và quy trình'],
    detail: ['Locate the relevant form and read the steps around it.', 'Tìm đúng biểu mẫu và đọc các bước liên quan.'],
  },
  {
    title: ['FAQs & guidance', 'Hỏi đáp và hướng dẫn'],
    detail: ['Return to the original explanation when an answer needs context.', 'Xem lại lời giải thích gốc khi câu trả lời cần thêm ngữ cảnh.'],
  },
];

/** The kinds of document a collection holds, as a numbered index. */
export function DocumentRows(props: { lang?: Lang }) {
  const lang = () => props.lang ?? 'en';
  return (
    <ol class="site-document-rows" lang={lang()}>
      <For each={documentKinds}>
        {(item, index) => (
          <li>
            <span class="site-row-number" aria-hidden="true">0{index() + 1}</span>
            <h3>{pick(lang(), item.title)}</h3>
            <p>{pick(lang(), item.detail)}</p>
          </li>
        )}
      </For>
    </ol>
  );
}

// Where answers come from: reviewed documents first, then the web, with every part labelled. It
// follows the chosen language, like the labels around an answer.
const steps = [
  { title: 'storyAskTitle', body: 'storyAskBody' },
  { title: 'storyEvidenceTitle', body: 'storyEvidenceBody' },
  { title: 'storyCitedTitle', body: 'storyCitedBody' },
  { title: 'storyGapsTitle', body: 'storyGapsBody' },
] as const satisfies readonly { title: StringKey; body: StringKey }[];

/** How it works, as a numbered list set like the clauses of a document. */
export function Steps(props: { lang: Lang }) {
  return (
    <section class="site-band site-story" aria-labelledby="story-heading">
      <div class="story-copy" lang={props.lang}>
        <span class="site-label">{t(props.lang, 'storyLabel')}</span>
        <h2 id="story-heading">{t(props.lang, 'storyHeading')}</h2>
        <ol class="story-steps">
          <For each={steps}>
            {(step, i) => (
              <li>
                <span class="story-number" aria-hidden="true">0{i() + 1}</span>
                <div>
                  <h3>{t(props.lang, step.title)}</h3>
                  <p>{t(props.lang, step.body)}</p>
                </div>
              </li>
            )}
          </For>
        </ol>
      </div>
    </section>
  );
}

export function Closing(props: { motion?: boolean; lang?: Lang }) {
  const lang = () => props.lang ?? 'en';
  return (
    <Band class="site-closing">
      <div lang={lang()}>
        <span class="site-label">{tr(lang(), 'Your next question', 'Câu hỏi tiếp theo của bạn')}</span>
        <h2>{tr(lang(), 'Start with what you need to know.', 'Bắt đầu từ điều bạn cần biết.')}</h2>
      </div>
      <div class="site-actions" lang={lang()}>
        <a class="primary" href="#/">
          {tr(lang(), 'Ask a question', 'Đặt câu hỏi')} <ArrowRight size={18} />
        </a>
        <a class="site-inline-link" href="#/contact">
          {tr(lang(), 'Discuss an institutional pilot', 'Trao đổi về chương trình thử nghiệm cho trường')} <ArrowRight size={17} />
        </a>
      </div>
    </Band>
  );
}

export function HomeSections(props: { motion: boolean; institution: string; lang: Lang } & Access) {
  const l = (en: string, vi: string) => tr(props.lang, en, vi);
  return (
    <div class="site-content" lang={props.lang}>
      <Steps lang={props.lang} />
      <Band class="site-collection-band">
        <div class="site-section-heading">
          <div>
            <span class="site-label">{l('The collection', 'Bộ sưu tập')}</span>
            <h2>{l('Less searching. More understanding.', 'Bớt tìm kiếm. Hiểu rõ hơn.')}</h2>
          </div>
          <p>
            {l(
              'Built for the documents university life runs on, from handbooks to the forms you need this week.',
              'Dành cho những tài liệu gắn với đời sống đại học, từ sổ tay đến biểu mẫu bạn cần trong tuần này.',
            )}
          </p>
        </div>
        <div class="site-collection-grid">
          <DocumentRows lang={props.lang} />
          <div class="site-collection-live">
            <span class="site-label">{l('In the library now', 'Đang có trong thư viện')}</span>
            <CollectionPreview institution={props.institution} />
            <a class="site-inline-link" href="#/sources">
              {l('Explore sources', 'Xem thư viện tài liệu')} <ArrowRight size={18} />
            </a>
          </div>
        </div>
      </Band>
      <Band class="site-audiences">
        <div>
          <span class="site-label">{l('For students', 'Dành cho sinh viên')}</span>
          <h2>{l('Your question. Your next step.', 'Câu hỏi của bạn. Bước tiếp theo của bạn.')}</h2>
          <p>
            {l(
              'Ask in English or Vietnamese, inspect the passage behind the answer and carry a clearer question to the right office.',
              'Hỏi bằng tiếng Anh hoặc tiếng Việt, xem đoạn văn làm căn cứ cho câu trả lời và mang một câu hỏi rõ hơn đến đúng phòng ban.',
            )}
          </p>
          <a class="site-inline-link" href="#/students">
            {l('Explore the student experience', 'Xem trải nghiệm của sinh viên')} <ArrowRight size={18} />
          </a>
        </div>
        <div>
          <span class="site-label">{l('For universities', 'Dành cho trường đại học')}</span>
          <h2>{l('Reconnect with your students.', 'Kết nối lại với sinh viên của bạn.')}</h2>
          <p>
            {l(
              'Give institutional knowledge a path from reviewed documents to the questions students are asking. Pages from the web stay labelled as web pages.',
              'Mở đường cho tri thức của trường đi từ tài liệu đã duyệt đến những câu hỏi sinh viên đang đặt ra. Trang lấy từ web luôn được ghi nhãn là trang web.',
            )}
          </p>
          <a class="site-inline-link" href="#/universities">
            {l('Explore the institutional pilot', 'Xem chương trình thử nghiệm cho trường')} <ArrowRight size={18} />
          </a>
        </div>
      </Band>
      <Band>
        <div class="site-section-heading">
          <div>
            <span class="site-label">{l('A considered collection', 'Một bộ sưu tập có chọn lọc')}</span>
            <h2>{l('Useful answers start before the question.', 'Câu trả lời hữu ích bắt đầu từ trước khi có câu hỏi.')}</h2>
          </div>
          <p>
            {l(
              'Source ownership and human review stay part of the process. Explore each stage.',
              'Việc xác định đơn vị quản lý nguồn và khâu xem xét của con người luôn nằm trong quy trình. Hãy xem từng bước.',
            )}
          </p>
        </div>
        <Workflow lang={props.lang} />
      </Band>
      <Band class="site-trust-band">
        <h2>{l('Know what an answer can tell you, and what it cannot.', 'Biết câu trả lời nói được gì, và không nói được gì.')}</h2>
        <div class="site-trust-rows">
          <div>
            <h3>{l('Trace a claim', 'Lần theo một nhận định')}</h3>
            <p>
              {l(
                'Open its source passage, document version and page or section locator.',
                'Mở đoạn nguồn, phiên bản tài liệu và vị trí trang hoặc mục của nhận định đó.',
              )}
            </p>
          </div>
          <div>
            <h3>{l('Keep the limits visible', 'Giữ cho giới hạn luôn rõ ràng')}</h3>
            <p>
              {l(
                'Missing or conflicting evidence needs a clear limitation. An unavailable service must not become a made-up answer.',
                'Khi căn cứ còn thiếu hoặc mâu thuẫn, giới hạn phải được nêu rõ. Dịch vụ tạm ngừng không được biến thành một câu trả lời bịa.',
              )}
            </p>
          </div>
          <div>
            <h3>{l('Stay within your access', 'Trong đúng phạm vi truy cập của bạn')}</h3>
            <p>
              {l(
                'Source visibility follows your institution and account. Feedback gives you a way to flag a questionable claim.',
                'Bạn xem được nguồn nào tùy theo trường và tài khoản của bạn. Tính năng phản hồi giúp bạn báo một nhận định đáng ngờ.',
              )}
            </p>
          </div>
        </div>
        <a class="site-inline-link" href="#/security">
          {l('Read about trust and security', 'Đọc về độ tin cậy và bảo mật')} <ArrowRight size={17} />
        </a>
      </Band>
      <Band class="site-pilot-band">
        <div>
          <span class="site-label">{l('Current pilot', 'Chương trình thử nghiệm hiện tại')}</span>
          <h2>{l('Small enough to learn. Careful enough to question.', 'Đủ nhỏ để học hỏi. Đủ thận trọng để tự chất vấn.')}</h2>
        </div>
        <div>
          <p>{t(props.lang, byRegistration(props, 'accessHomeInvite', 'accessHomeDomains'))}</p>
          <div class="site-actions">
            <a class="site-inline-link" href="#/pricing">
              {l('Pilot access & pricing', 'Tham gia thử nghiệm và chi phí')} <ArrowRight size={18} />
            </a>
            <a class="site-inline-link" href="#/contact">
              {l('Get in touch', 'Liên hệ')} <ArrowRight size={18} />
            </a>
          </div>
        </div>
      </Band>
      <Band class="site-faq-band">
        <div>
          <span class="site-label">{l('Before you ask', 'Trước khi hỏi')}</span>
          <h2>{l('A few useful answers.', 'Vài câu trả lời hữu ích.')}</h2>
          <a class="site-inline-link" href="#/help">
            {l('Visit Help', 'Đến trang Trợ giúp')} <ArrowRight size={17} />
          </a>
        </div>
        <FAQ compact lang={props.lang} access={props} />
      </Band>
      <Closing lang={props.lang} />
    </div>
  );
}
