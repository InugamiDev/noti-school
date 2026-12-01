import { createSignal, For, Show } from 'solid-js';
import {
  ArrowRight,
  BookOpen,
  FileText,
  Languages,
  Library,
  ListChecks,
} from 'lucide-solid';
import { Band } from './Band';
import ProductExample from './ProductExample';
import CollectionPreview from '../CollectionPreview';
import { Kinetic, Marquee, Story } from './Flash';
import { t, tx } from '../ui/i18n';
import type { Lang } from '../ui/format';
import { byRegistration, methodsLine, type Access } from './access';

type Question = { category: string; question: string; answer: string; href: string; action: string; lang?: Lang };

// Where answers come from is the promise the product makes about evidence; its copy is shared.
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

type Bilingual = { en: string; vi: string };
type HelpItem = { category: string; question: Bilingual; answer: Bilingual; href: string; action: Bilingual };
const help: readonly HelpItem[] = [
  {
    category: 'Answers',
    question: { en: 'Can I ask in Vietnamese?', vi: 'Tôi có thể hỏi bằng tiếng Việt không?' },
    answer: {
      en: 'Yes. Choose Tiếng Việt in the question composer, or English. You can switch for any question.',
      vi: 'Có. Chọn Tiếng Việt hoặc English trong ô đặt câu hỏi. Bạn có thể đổi ngôn ngữ cho từng câu hỏi.',
    },
    href: '#/',
    action: { en: 'Go to the question composer', vi: 'Đến ô đặt câu hỏi' },
  },
  {
    category: 'Sources',
    question: { en: 'Does noti.school have all HCMIU documents?', vi: 'noti.school có đủ mọi tài liệu của HCMIU không?' },
    answer: {
      en: 'Not yet. The collection grows as documents are reviewed and published. The source library shows every document available to your account, with its version.',
      vi: 'Chưa. Bộ tài liệu được bổ sung dần khi từng tài liệu được duyệt và công bố. Thư viện tài liệu hiển thị mọi tài liệu tài khoản của bạn được xem, kèm phiên bản.',
    },
    href: '#/sources',
    action: { en: 'Check source availability', vi: 'Xem các tài liệu hiện có' },
  },
  {
    category: 'Answers',
    question: { en: 'What if there is no supported answer?', vi: 'Nếu không có câu trả lời đủ căn cứ thì sao?' },
    answer: {
      en: 'noti.school tells you so instead of guessing. Try a more specific question, browse the source library, or ask the responsible university office.',
      vi: 'noti.school sẽ nói rõ điều đó thay vì đoán. Hãy thử hỏi cụ thể hơn, xem thư viện tài liệu hoặc hỏi phòng ban phụ trách của trường.',
    },
    href: '#/sources',
    action: { en: 'Look for a source', vi: 'Tìm tài liệu' },
  },
  {
    category: 'Sources',
    question: { en: 'Can I report an incorrect answer?', vi: 'Tôi có thể báo một câu trả lời sai không?' },
    answer: {
      en: 'Use the feedback action on an answer. Identify the claim and the relevant source passage. Avoid including student IDs, personal records or other sensitive information in a report.',
      vi: 'Dùng nút góp ý trên câu trả lời. Chỉ rõ nội dung sai và đoạn tài liệu liên quan. Đừng ghi mã số sinh viên, hồ sơ cá nhân hay thông tin nhạy cảm khác vào báo cáo.',
    },
    href: '#/history',
    action: { en: 'Find a previous answer', vi: 'Tìm một câu trả lời trước đây' },
  },
  {
    category: 'Pilot',
    question: { en: 'Is this an official university service?', vi: 'Đây có phải dịch vụ chính thức của trường không?' },
    answer: {
      en: 'No. noti.school is an independent service and is not affiliated with any university. For important decisions, confirm with the original document and the responsible office.',
      vi: 'Không. noti.school là dịch vụ độc lập, không trực thuộc trường đại học nào. Với các quyết định quan trọng, hãy đối chiếu với tài liệu gốc và phòng ban phụ trách.',
    },
    href: '#/about',
    action: { en: 'About the project', vi: 'Về dự án' },
  },
  {
    category: 'Accounts',
    question: { en: 'Why can’t I sign in or reset my password?', vi: 'Vì sao tôi không đăng nhập hoặc đặt lại mật khẩu được?' },
    answer: {
      en: 'The account page shows when sign-in or email is temporarily unavailable. Your question draft stays in this tab, so you can come back to it. Contact us if it keeps happening.',
      vi: 'Trang tài khoản sẽ báo khi đăng nhập hoặc email tạm thời không hoạt động. Bản nháp câu hỏi vẫn được giữ trong thẻ này để bạn quay lại. Nếu lỗi lặp lại, hãy liên hệ với chúng tôi.',
    },
    href: '#/contact',
    action: { en: 'Get access help', vi: 'Nhận hỗ trợ truy cập' },
  },
  {
    category: 'Answers',
    question: { en: 'Why did my answer stop or become unavailable?', vi: 'Vì sao câu trả lời bị dừng hoặc không khả dụng?' },
    answer: {
      en: 'A stopped request may still finish in the background. Ask the same question again and noti.school picks up the same request instead of starting over.',
      vi: 'Yêu cầu đã dừng vẫn có thể hoàn tất ở chế độ nền. Hãy hỏi lại đúng câu đó, noti.school sẽ tiếp tục yêu cầu cũ thay vì bắt đầu lại.',
    },
    href: '#/answer',
    action: { en: 'Return to the answer workspace', vi: 'Quay lại trang trả lời' },
  },
  {
    category: 'Sources',
    question: { en: 'Why can’t I open a source?', vi: 'Vì sao tôi không mở được một tài liệu?' },
    answer: {
      en: 'The document may be restricted to a different institution or account, or a version may no longer be current. Sign in with the right account and check the library. A citation does not grant access to a restricted document.',
      vi: 'Tài liệu có thể chỉ dành cho trường hoặc tài khoản khác, hoặc phiên bản đó không còn hiện hành. Hãy đăng nhập đúng tài khoản và kiểm tra thư viện. Một trích dẫn không mở quyền xem tài liệu bị giới hạn.',
    },
    href: '#/sources',
    action: { en: 'Open the source library', vi: 'Mở thư viện tài liệu' },
  },
  {
    category: 'Pilot',
    question: { en: 'Can my institution contribute documents?', vi: 'Trường của tôi có thể đóng góp tài liệu không?' },
    answer: {
      en: 'Start by discussing scope, ownership and who can approve updates. A proposed document is not shown as an approved source until it has been reviewed and published into the collection.',
      vi: 'Hãy bắt đầu bằng việc trao đổi phạm vi, quyền sở hữu và người được duyệt cập nhật. Tài liệu đề xuất chỉ được hiển thị là nguồn đã duyệt sau khi được xem xét và công bố vào bộ tài liệu.',
    },
    href: '#/universities',
    action: { en: 'Explore institutional participation', vi: 'Tìm hiểu cách trường tham gia' },
  },
];
const helpQuestion = (lang: Lang, item: HelpItem): Question => ({
  category: item.category,
  question: item.question[lang],
  answer: item.answer[lang],
  href: item.href,
  action: item.action[lang],
  lang,
});

/** Help answers for a reader, with the evidence answer first after the language question. */
export const questions = (lang: Lang, access: Access): readonly Question[] => {
  const local = help.map((item) => helpQuestion(lang, item));
  return [local[0]!, evidenceQuestion(lang), ...local.slice(1, 3), joinQuestion(lang, access), ...local.slice(3)];
};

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

const stages = [
  {
    label: { en: 'Collect', vi: 'Thu thập' },
    title: { en: 'Start with documents you can stand behind.', vi: 'Bắt đầu từ những tài liệu bạn có thể bảo đảm.' },
    body: {
      en: 'Identify the handbooks, course information and procedures students actually ask about. Establish who owns each source before proposing an upload or official URL.',
      vi: 'Xác định các sổ tay, thông tin môn học và quy trình mà sinh viên thực sự hỏi. Làm rõ ai phụ trách từng nguồn trước khi đề xuất tải lên hoặc dùng đường dẫn chính thức.',
    },
    detail: { en: 'Source owner · document scope · original location', vi: 'Người phụ trách · phạm vi tài liệu · vị trí gốc' },
  },
  {
    label: { en: 'Review', vi: 'Xem xét' },
    title: { en: 'Read what the system will read.', vi: 'Đọc đúng những gì hệ thống sẽ đọc.' },
    body: {
      en: 'Check extracted passages, page boundaries and version information. Unreadable scans and incomplete material need attention before a source can support an answer.',
      vi: 'Kiểm tra các đoạn đã trích xuất, ranh giới trang và thông tin phiên bản. Bản quét không đọc được hoặc tài liệu chưa đầy đủ cần được xử lý trước khi dùng làm căn cứ trả lời.',
    },
    detail: { en: 'Readable text · version · effective dates', vi: 'Văn bản đọc được · phiên bản · ngày hiệu lực' },
  },
  {
    label: { en: 'Publish', vi: 'Công bố' },
    title: { en: 'Make an approved version available.', vi: 'Đưa phiên bản đã duyệt vào sử dụng.' },
    body: {
      en: 'An authorized administrator approves the source and checks indexing status. A submitted file alone is not a published source, and a new version should not quietly inherit trust.',
      vi: 'Quản trị viên có thẩm quyền duyệt nguồn và kiểm tra trạng thái lập chỉ mục. Một tệp vừa gửi chưa phải là nguồn đã công bố, và phiên bản mới không mặc nhiên được tin cậy như bản cũ.',
    },
    detail: { en: 'Approval · current version · indexing status', vi: 'Phê duyệt · phiên bản hiện hành · trạng thái lập chỉ mục' },
  },
  {
    label: { en: 'Improve', vi: 'Cải thiện' },
    title: { en: 'Use questions to find information gaps.', vi: 'Dùng câu hỏi để tìm chỗ còn thiếu thông tin.' },
    body: {
      en: 'Review reported answers, outdated sources and ingestion failures. Correct the source or its metadata, then review the update before making it available to students.',
      vi: 'Xem lại các câu trả lời bị báo lỗi, nguồn đã cũ và lỗi nhập tài liệu. Sửa nguồn hoặc thông tin mô tả, rồi duyệt bản cập nhật trước khi đưa đến sinh viên.',
    },
    detail: { en: 'Student feedback · source correction · renewed review', vi: 'Góp ý của sinh viên · sửa nguồn · duyệt lại' },
  },
] as const;

export function Workflow(props: { lang: Lang }) {
  const [stage, setStage] = createSignal(0);
  return (
    <div class="site-workflow" lang={props.lang}>
      <div class="site-process-controls" role="group" aria-label={tx(props.lang, 'Document approval stages', 'Các bước duyệt tài liệu')}>
        <For each={stages}>
          {(item, index) => (
            <button
              aria-pressed={stage() === index()}
              aria-controls="workflow-preview"
              onClick={() => setStage(index())}
            >
              <span aria-hidden="true">0{index() + 1}</span>
              {item.label[props.lang]}
              <ArrowRight size={18} />
            </button>
          )}
        </For>
      </div>
      <div id="workflow-preview" class="site-process-preview" aria-live="polite">
        <Show when={stages[stage()]} keyed>
          {(item) => (
            <div class="site-fade">
              <span class="site-label">{item.label[props.lang]}</span>
              <h3>{item.title[props.lang]}</h3>
              <p>{item.body[props.lang]}</p>
              <p class="site-process-detail">{item.detail[props.lang]}</p>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}

export function DocumentRows(props: { lang: Lang }) {
  const rows = [
    {
      icon: BookOpen,
      title: { en: 'Handbooks & regulations', vi: 'Sổ tay & quy chế' },
      detail: { en: 'Find a rule in context, with its section and version.', vi: 'Tìm một quy định trong ngữ cảnh, kèm mục và phiên bản.' },
    },
    {
      icon: Library,
      title: { en: 'Course information', vi: 'Thông tin môn học' },
      detail: { en: 'Connect a course question to the document that describes it.', vi: 'Nối câu hỏi về môn học với tài liệu mô tả môn học đó.' },
    },
    {
      icon: FileText,
      title: { en: 'Forms & procedures', vi: 'Biểu mẫu & quy trình' },
      detail: { en: 'Locate the relevant form and read the steps around it.', vi: 'Tìm đúng biểu mẫu và đọc các bước liên quan.' },
    },
    {
      icon: ListChecks,
      title: { en: 'FAQs & guidance', vi: 'Hỏi đáp & hướng dẫn' },
      detail: { en: 'Return to the original explanation when an answer needs context.', vi: 'Quay về lời giải thích gốc khi câu trả lời cần thêm ngữ cảnh.' },
    },
  ];
  return (
    <div class="site-document-rows" lang={props.lang}>
      <For each={rows}>
        {(item) => (
          <div class="fx-card">
            <item.icon size={23} />
            <h3>{item.title[props.lang]}</h3>
            <p>{item.detail[props.lang]}</p>
          </div>
        )}
      </For>
    </div>
  );
}

export function Closing(props: { motion: boolean; lang: Lang }) {
  return (
    <Band motion={props.motion} class="site-closing">
      <div lang={props.lang}>
        <span class="site-label">{tx(props.lang, 'Your next question', 'Câu hỏi tiếp theo của bạn')}</span>
        <h2>{tx(props.lang, 'Start with what you need to know.', 'Bắt đầu từ điều bạn cần biết.')}</h2>
      </div>
      <div class="site-actions" lang={props.lang}>
        <a class="primary fx-magnet" href="#/">
          {tx(props.lang, 'Ask a question', 'Đặt câu hỏi')} <ArrowRight size={18} />
        </a>
        <a href="#/contact">
          {tx(props.lang, 'Discuss an institutional pilot', 'Trao đổi về chương trình thử nghiệm cho trường')} <ArrowRight size={17} />
        </a>
      </div>
    </Band>
  );
}

export function HomeSections(props: { motion: boolean; institution: string; lang: Lang } & Access) {
  const x = (en: string, vi: string) => tx(props.lang, en, vi);
  return (
    <div class="site-content" lang={props.lang}>
      <Band motion={props.motion} class="site-example-band">
        <div class="site-section-heading">
          <div>
            <span class="section-number">{x('Answer & evidence', 'Câu trả lời & căn cứ')}</span>
            <h2>
              {x('An answer is a beginning.', 'Câu trả lời là điểm khởi đầu.')}
              <br />
              {x('The source takes you further.', 'Nguồn tài liệu đưa bạn đi xa hơn.')}
            </h2>
          </div>
          <p>{x('Read the passage, check the version and decide what the evidence actually supports.', 'Đọc đoạn trích, kiểm tra phiên bản và tự đánh giá căn cứ thực sự nói gì.')}</p>
        </div>
        <ProductExample lang={props.lang} />
      </Band>
      <Story motion={props.motion} lang={props.lang} />
      <Marquee />
      <Band motion={props.motion}>
        <div class="site-section-heading">
          <div>
            <span class="site-label">{x('The collection', 'Bộ tài liệu')}</span>
            <h2>
              {x('Less searching.', 'Bớt tìm kiếm.')}
              <br />
              {x('More understanding.', 'Hiểu rõ hơn.')}
            </h2>
          </div>
          <p>
            {x(
              'Built for the documents university life runs on, from handbooks to the forms you need this week.',
              'Dành cho những tài liệu mà đời sống đại học dựa vào, từ sổ tay đến biểu mẫu bạn cần trong tuần này.',
            )}
          </p>
        </div>
        <DocumentRows lang={props.lang} />
        <div class="site-collection-note">
          <a class="site-inline-link" href="#/sources">
            {x('Explore sources', 'Khám phá tài liệu')} <ArrowRight size={18} />
          </a>
        </div>
        <CollectionPreview institution={props.institution} lang={props.lang} />
      </Band>
      <Band motion={props.motion} class="site-audiences">
        <div>
          <Languages size={25} />
          <span class="site-label">{x('For students', 'Dành cho sinh viên')}</span>
          <h2>
            {x('Your question.', 'Câu hỏi của bạn.')}
            <br />
            {x('Your next step.', 'Bước tiếp theo của bạn.')}
          </h2>
          <p>
            {x(
              'Ask in English or Vietnamese, inspect the passage behind the answer and carry a clearer question to the right office.',
              'Hỏi bằng tiếng Anh hoặc tiếng Việt, xem đoạn tài liệu đằng sau câu trả lời và mang câu hỏi rõ ràng hơn đến đúng phòng ban.',
            )}
          </p>
          <a class="site-inline-link" href="#/students">
            {x('Explore the student experience', 'Xem trải nghiệm của sinh viên')} <ArrowRight size={18} />
          </a>
        </div>
        <div>
          <Library size={25} />
          <span class="site-label">{x('For universities', 'Dành cho trường đại học')}</span>
          <h2>
            {x('Reconnect with', 'Gắn kết lại')}
            <br />
            {x('your students.', 'với sinh viên.')}
          </h2>
          <p>
            {x(
              'Give institutional knowledge a path from reviewed documents to the questions students are asking. Pages from the web stay labelled as web pages.',
              'Đưa tri thức của trường từ các tài liệu đã duyệt đến đúng những câu hỏi sinh viên đang đặt ra. Trang lấy từ web luôn được ghi nhãn là trang web.',
            )}
          </p>
          <a class="site-inline-link" href="#/universities">
            {x('Explore the institutional pilot', 'Tìm hiểu chương trình thử nghiệm cho trường')} <ArrowRight size={18} />
          </a>
        </div>
      </Band>
      <Band motion={props.motion}>
        <div class="site-section-heading">
          <div>
            <span class="site-label">{x('A considered collection', 'Bộ tài liệu được chọn lọc')}</span>
            <h2>
              {x('Useful answers start', 'Câu trả lời hữu ích bắt đầu')}
              <br />
              {x('before the question.', 'từ trước khi có câu hỏi.')}
            </h2>
          </div>
          <p>{x('Source ownership and human review stay part of the process. Explore each stage.', 'Quyền sở hữu nguồn và việc con người xem xét luôn là một phần của quy trình. Xem từng bước.')}</p>
        </div>
        <Workflow lang={props.lang} />
      </Band>
      <Kinetic motion={props.motion} lang={props.lang} />
      <Band motion={props.motion} class="site-trust-band">
        <h2>
          {x('Know what an answer can tell you,', 'Biết câu trả lời cho bạn biết điều gì,')}
          <br />
          {x('and what it cannot.', 'và điều gì nó không thể.')}
        </h2>
        <div class="site-trust-rows">
          <div class="fx-card">
            <h3>{x('Trace a claim', 'Lần theo một nhận định')}</h3>
            <p>{x('Open its source passage, document version and page or section locator.', 'Mở đoạn tài liệu gốc, phiên bản tài liệu và vị trí trang hoặc mục.')}</p>
          </div>
          <div class="fx-card">
            <h3>{x('Keep the limits visible', 'Nói rõ giới hạn')}</h3>
            <p>
              {x(
                'Missing or conflicting evidence needs a clear limitation. An unavailable service must not become a made-up answer.',
                'Khi căn cứ thiếu hoặc mâu thuẫn, giới hạn phải được nói rõ. Dịch vụ gián đoạn không được biến thành một câu trả lời bịa đặt.',
              )}
            </p>
          </div>
          <div class="fx-card">
            <h3>{x('Stay within your access', 'Đúng phạm vi quyền truy cập')}</h3>
            <p>
              {x(
                'Source visibility follows your institution and account. Feedback gives you a way to flag a questionable claim.',
                'Tài liệu bạn thấy tùy thuộc vào trường và tài khoản của bạn. Nút góp ý giúp bạn báo một nhận định đáng ngờ.',
              )}
            </p>
          </div>
          <a class="site-inline-link" href="#/security">
            {x('Read about trust and security', 'Đọc về độ tin cậy và bảo mật')} <ArrowRight size={17} />
          </a>
        </div>
      </Band>
      <Band motion={props.motion} class="site-pilot-band">
        <span class="site-label">{x('Current pilot', 'Chương trình thử nghiệm hiện tại')}</span>
        <h2>
          {x('Small enough to learn.', 'Đủ nhỏ để học hỏi.')}
          <br />
          {x('Careful enough to question.', 'Đủ cẩn trọng để đặt câu hỏi.')}
        </h2>
        <p>{t(props.lang, byRegistration(props, 'accessHomeInvite', 'accessHomeDomains'))}</p>
        <div class="site-actions">
          <a class="site-inline-link" href="#/pricing">
            {x('Pilot access & pricing', 'Quyền tham gia & bảng giá')} <ArrowRight size={18} />
          </a>
          <a class="site-inline-link" href="#/contact">
            {x('Get in touch', 'Liên hệ')} <ArrowRight size={18} />
          </a>
        </div>
      </Band>
      <Band motion={props.motion} class="site-faq-band">
        <div>
          <span class="site-label">{x('Before you ask', 'Trước khi bạn hỏi')}</span>
          <h2>{x('A few useful answers.', 'Một vài câu trả lời hữu ích.')}</h2>
          <a class="site-inline-link" href="#/help">
            {x('Visit Help', 'Xem trợ giúp')} <ArrowRight size={17} />
          </a>
        </div>
        <FAQ compact lang={props.lang} access={props} />
      </Band>
      <Closing motion={props.motion} lang={props.lang} />
    </div>
  );
}
