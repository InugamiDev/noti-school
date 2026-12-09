import { For, Match, Show, Switch, type JSX } from 'solid-js';
import { ArrowUpRight, BookOpen, Languages, ArrowRight } from 'lucide-solid';
import { Band } from './Band';
import { Closing, DocumentRows, Workflow } from './Sections';
import ProductExample from './ProductExample';
import { Contact, Help } from './HelpContact';
import type { SiteRoute } from './SiteShell';
import type { Lang } from '../ui/format';
import { t, tx } from '../ui/i18n';
import { byRegistration, methodsLine, type Access } from './access';
import RequestSpace from './RequestSpace';

const introductions = {
  '/product': {
    en: ['Product', 'Find the answer. Keep the evidence.', 'A question should lead somewhere you can inspect. noti.school brings the answer and its source passage into the same conversation.'],
    vi: ['Sản phẩm', 'Tìm câu trả lời. Giữ lại căn cứ.', 'Một câu hỏi nên dẫn đến nơi bạn có thể kiểm tra. noti.school đặt câu trả lời và đoạn tài liệu gốc trong cùng một cuộc trò chuyện.'],
  },
  '/students': {
    en: ['For students', 'University life has enough open tabs.', 'Ask a specific question, check the source and move forward with a clearer understanding of what to do next.'],
    vi: ['Dành cho sinh viên', 'Đời sống đại học đã đủ nhiều thẻ đang mở.', 'Hỏi một câu cụ thể, kiểm tra nguồn và bước tiếp với hiểu biết rõ ràng hơn về việc cần làm.'],
  },
  '/universities': {
    en: ['For universities', 'Reconnect with your students.', 'Help students find the knowledge your institution already maintains, while keeping source ownership and review in human hands.'],
    vi: ['Dành cho trường đại học', 'Gắn kết lại với sinh viên.', 'Giúp sinh viên tìm đến tri thức mà trường vẫn đang duy trì, trong khi quyền sở hữu và việc duyệt nguồn vẫn do con người đảm nhận.'],
  },
  '/pricing': {
    en: ['Pricing', 'Start with a conversation, not a checkout.', ''],
    vi: ['Bảng giá', 'Bắt đầu bằng một cuộc trao đổi, không phải một trang thanh toán.', ''],
  },
  '/about': {
    en: ['About', 'Information is useful when people can reach it.', 'noti.school answers university questions and shows you exactly where each answer comes from.'],
    vi: ['Giới thiệu', 'Thông tin chỉ hữu ích khi mọi người tiếp cận được.', 'noti.school trả lời các câu hỏi về trường đại học và cho bạn thấy chính xác mỗi câu trả lời lấy từ đâu.'],
  },
  '/help': {
    en: ['Help', 'Find your next step.', 'Answers about asking questions, reading sources and managing your account.'],
    vi: ['Trợ giúp', 'Tìm bước tiếp theo của bạn.', 'Giải đáp về cách đặt câu hỏi, đọc nguồn và quản lý tài khoản.'],
  },
  '/contact': {
    en: ['Contact', 'Let’s make the question clearer.', 'Ask about access, bring your institution’s documents or report a problem.'],
    vi: ['Liên hệ', 'Cùng làm câu hỏi rõ ràng hơn.', 'Hỏi về quyền truy cập, mang tài liệu của trường bạn đến hoặc báo một sự cố.'],
  },
  '/security': {
    en: ['Security', 'Trust needs boundaries.', 'How noti.school controls access to accounts, documents and answers.'],
    vi: ['Bảo mật', 'Niềm tin cần có ranh giới.', 'Cách noti.school kiểm soát quyền truy cập vào tài khoản, tài liệu và câu trả lời.'],
  },
  '/privacy': {
    en: ['Privacy', 'Know what you are sharing.', 'How noti.school handles your questions, account and documents. This notice is a draft ahead of public release.'],
    vi: ['Quyền riêng tư', 'Biết rõ điều bạn đang chia sẻ.', 'Cách noti.school xử lý câu hỏi, tài khoản và tài liệu của bạn. Thông báo này là bản nháp trước khi phát hành công khai.'],
  },
  '/terms': {
    en: ['Terms', 'A guide to using the pilot responsibly.', 'The rules for using noti.school during the pilot. These terms are a draft ahead of public release.'],
    vi: ['Điều khoản', 'Hướng dẫn sử dụng chương trình thử nghiệm có trách nhiệm.', 'Quy định sử dụng noti.school trong giai đoạn thử nghiệm. Các điều khoản này là bản nháp trước khi phát hành công khai.'],
  },
  '/changelog': {
    en: ['Changelog', 'What changed in noti.school.', 'Changes you can see in the pilot, newest first.'],
    vi: ['Nhật ký thay đổi', 'Những thay đổi của noti.school.', 'Các thay đổi bạn thấy được trong giai đoạn thử nghiệm, mới nhất trước.'],
  },
} as const;

function TextSection(props: { title: string; children: JSX.Element }) {
  return (
    <section class="site-reading-section">
      <h2>{props.title}</h2>
      <div>{props.children}</div>
    </section>
  );
}

// intent: distinct product pages without replacing the application route controller; status: implemented.
export default function MarketingPages(props: { route: Exclude<SiteRoute, '/'>; motion: boolean; lang: Lang } & Access) {
  const intro = () => introductions[props.route][props.lang];
  const x = (en: string, vi: string) => tx(props.lang, en, vi);
  // Access wording follows the registration mode the server reports (see access.ts).
  const access = (invite: Parameters<typeof t>[1], domains: Parameters<typeof t>[1]) => t(props.lang, byRegistration(props, invite, domains));
  return (
    <article
      class={`site-content site-page site-page-${props.route.slice(1)}`}
      data-site-page={props.route.slice(1)}
      lang={props.lang}
    >
      <div class="site-page-heading" lang={props.lang}>
        <span class="site-label">{intro()[0]}</span>
        <h1 tabIndex={-1}>{intro()[1]}</h1>
        <Show when={props.route === '/pricing'} fallback={<p>{intro()[2]}</p>}>
          <p>{access('accessPricingIntroInvite', 'accessPricingIntroDomains')}</p>
        </Show>
      </div>
      <Switch>
        <Match when={props.route === '/product'}>
          <Band motion={props.motion} class="site-product-example">
            <ProductExample lang={props.lang} />
          </Band>
          <Band motion={props.motion} class="site-reading">
            <TextSection title={x('From question to context', 'Từ câu hỏi đến ngữ cảnh')}>
              <p>{x(
                'Choose your institution and ask in English or Vietnamese. An answer can point to the relevant document passage instead of leaving you to search a whole collection.',
                'Chọn trường của bạn và hỏi bằng tiếng Anh hoặc tiếng Việt. Câu trả lời có thể dẫn thẳng đến đoạn tài liệu liên quan thay vì để bạn tự tìm trong cả bộ tài liệu.',
              )}</p>
              <p>{x(
                'Open the citation to see the original version and page or section. Read the surrounding context before relying on a short answer.',
                'Mở trích dẫn để xem phiên bản gốc và trang hoặc mục. Hãy đọc ngữ cảnh xung quanh trước khi dựa vào một câu trả lời ngắn.',
              )}</p>
            </TextSection>
            <TextSection title={x('A useful limit is part of the answer', 'Một giới hạn rõ ràng cũng là một phần của câu trả lời')}>
              <p>{x(
                'A missing passage, an old version or conflicting instructions should change the response. If the evidence cannot support the question, the useful next step may be a source to read or an office to ask.',
                'Một đoạn tài liệu bị thiếu, một phiên bản cũ hay các hướng dẫn mâu thuẫn đều phải làm thay đổi câu trả lời. Nếu căn cứ không đủ cho câu hỏi, bước tiếp theo hữu ích có thể là một tài liệu cần đọc hoặc một phòng ban cần hỏi.',
              )}</p>
            </TextSection>
            <TextSection title={x('Keep the conversation grounded', 'Giữ cuộc trò chuyện có căn cứ')}>
              <p>{x(
                'Follow-up questions retain the selected institution. History helps you return to prior conversations, and answer feedback lets you identify a specific claim that needs review.',
                'Câu hỏi tiếp theo vẫn giữ trường đã chọn. Lịch sử giúp bạn quay lại các cuộc trò chuyện trước, và nút góp ý cho phép bạn chỉ ra đúng nhận định cần được xem lại.',
              )}</p>
              <a class="site-inline-link" href="#/">
                {x('Ask your own question', 'Đặt câu hỏi của bạn')} <ArrowRight size={17} />
              </a>
            </TextSection>
          </Band>
          <Band motion={props.motion}>
            <div class="site-section-heading" lang={props.lang}>
              <h2>
                {x('One collection.', 'Một bộ tài liệu.')}
                <br />
                {x('Several ways in.', 'Nhiều cách tiếp cận.')}
              </h2>
              <p>{x(
                'Documents in the collection are reviewed before they are shown as approved, and you see the ones your account can access. Pages found on the web are labelled as web pages.',
                'Tài liệu trong bộ sưu tập được xem xét trước khi hiển thị là đã duyệt, và bạn chỉ thấy những tài liệu tài khoản của bạn được xem. Trang tìm thấy trên web được ghi nhãn là trang web.',
              )}</p>
            </div>
            <DocumentRows lang={props.lang} />
          </Band>
        </Match>
        <Match when={props.route === '/students'}>
          <Band motion={props.motion} class="site-student-guide">
            <div>
              <Languages size={28} />
              <h2>
                {x('Ask in the language', 'Hỏi bằng ngôn ngữ')}
                <br />
                {x('you think in.', 'bạn suy nghĩ.')}
              </h2>
              <p>{x(
                'Choose English or Tiếng Việt in the composer. Include the course, procedure or document you mean. A focused question is easier to check against a source.',
                'Chọn English hoặc Tiếng Việt trong ô đặt câu hỏi. Nêu rõ môn học, thủ tục hoặc tài liệu bạn muốn hỏi. Câu hỏi càng cụ thể càng dễ đối chiếu với nguồn.',
              )}</p>
              <a class="primary" href="#/">
                {x('Ask a question', 'Đặt câu hỏi')} <ArrowRight size={17} />
              </a>
            </div>
            <div class="site-question-notes">
              <span class="site-label">{x('Questions to start with', 'Câu hỏi để bắt đầu')}</span>
              <p lang="en">“Where can I find the student handbook?”</p>
              <p lang="en">“Which document explains this procedure?”</p>
              <p lang="vi">“Tôi có thể tìm quy chế học vụ ở đâu?”</p>
            </div>
          </Band>
          <Band motion={props.motion} class="site-reading">
            <TextSection title={x('Before you act on an answer', 'Trước khi làm theo một câu trả lời')}>
              <ol>
                <li>{x('Check that the institution matches your question.', 'Kiểm tra trường được chọn có khớp với câu hỏi của bạn.')}</li>
                <li>{x('Open the cited passage and read its context.', 'Mở đoạn được trích dẫn và đọc ngữ cảnh của nó.')}</li>
                <li>{x('See whether it comes from an approved document or a web page, and how sure the answer is.', 'Xem nguồn là tài liệu đã duyệt hay trang web, và câu trả lời chắc chắn đến mức nào.')}</li>
                <li>{x('Check the document version and any effective date.', 'Kiểm tra phiên bản tài liệu và ngày hiệu lực (nếu có).')}</li>
                <li>{x('Confirm important deadlines or individual decisions with the responsible office.', 'Xác nhận các thời hạn quan trọng hoặc quyết định riêng với phòng ban phụ trách.')}</li>
              </ol>
            </TextSection>
            <TextSection title={x('If the source is missing', 'Nếu không có nguồn')}>
              <p>{x(
                'Try the source library. Your account may not have access, the document may need review, or the question may be outside the collection. An unsupported answer is not a substitute for an official decision.',
                'Hãy thử thư viện tài liệu. Có thể tài khoản của bạn chưa có quyền xem, tài liệu đang chờ duyệt, hoặc câu hỏi nằm ngoài bộ tài liệu. Một câu trả lời thiếu căn cứ không thay thế được quyết định chính thức.',
              )}</p>
              <a class="site-inline-link" href="#/sources">
                {x('Browse available documents', 'Xem các tài liệu hiện có')} <ArrowRight size={17} />
              </a>
            </TextSection>
            <TextSection title={x('Keep personal records out of the question', 'Đừng đưa hồ sơ cá nhân vào câu hỏi')}>
              <p>{x(
                'Ask about the general procedure. Do not include student IDs, grades, health details, passwords or private correspondence. The pilot is not a channel for processing personal student cases.',
                'Hãy hỏi về thủ tục chung. Đừng ghi mã số sinh viên, điểm số, thông tin sức khỏe, mật khẩu hay thư từ riêng. Chương trình thử nghiệm không phải kênh xử lý hồ sơ cá nhân của sinh viên.',
              )}</p>
              <a class="site-inline-link" href="#/privacy">
                {x('Read the pilot privacy notice', 'Đọc thông báo quyền riêng tư')} <ArrowRight size={17} />
              </a>
            </TextSection>
          </Band>
        </Match>
        <Match when={props.route === '/universities'}>
          <Band motion={props.motion}>
            <div class="site-section-heading" lang={props.lang}>
              <h2>
                {x('Your documents.', 'Tài liệu của bạn.')}
                <br />
                {x('A deliberate path to answers.', 'Một con đường có chủ đích đến câu trả lời.')}
              </h2>
              <p>{x(
                'Bring a defined collection and a human approval owner. Start with a useful, reviewable slice of university information.',
                'Mang đến một bộ tài liệu xác định và một người chịu trách nhiệm duyệt. Bắt đầu với một phần thông tin hữu ích, có thể xem xét được của trường.',
              )}</p>
            </div>
            <Workflow lang={props.lang} />
          </Band>
          <Band motion={props.motion} class="site-reading">
            <TextSection title={x('Define a pilot worth learning from', 'Xác định một chương trình thử nghiệm đáng học hỏi')}>
              <p>{x(
                'Agree on the students and questions to serve, which documents can be used and how an outdated source will be corrected. Choose a small set of questions in English and Vietnamese to evaluate against the originals.',
                'Thống nhất nhóm sinh viên và câu hỏi cần phục vụ, tài liệu nào được dùng và cách sửa một nguồn đã lỗi thời. Chọn một nhóm nhỏ câu hỏi bằng tiếng Anh và tiếng Việt để đối chiếu với bản gốc.',
              )}</p>
            </TextSection>
            <TextSection title={x('Keep approval separate from upload', 'Tách việc duyệt khỏi việc tải lên')}>
              <p>{x(
                'Proposing a URL or uploading a file does not make it an approved source. Review the extracted text, document version and source status before publication. Restricted material requires an explicit access decision.',
                'Đề xuất một đường dẫn hay tải lên một tệp không biến nó thành nguồn đã duyệt. Hãy xem văn bản trích xuất, phiên bản và trạng thái nguồn trước khi công bố. Tài liệu hạn chế cần một quyết định truy cập rõ ràng.',
              )}</p>
            </TextSection>
            <TextSection title={x('Learn from what students cannot find', 'Học từ những gì sinh viên chưa tìm thấy')}>
              <p>{x(
                'Feedback can identify confusing explanations and gaps in a collection. Use those reports to improve the source material, not to automate academic decisions.',
                'Góp ý giúp phát hiện những giải thích khó hiểu và chỗ còn thiếu trong bộ tài liệu. Hãy dùng các báo cáo đó để cải thiện tài liệu, không phải để tự động hóa các quyết định học vụ.',
              )}</p>
              <a class="site-inline-link" href="#/security">
                {x('Review the security boundaries', 'Xem các ranh giới bảo mật')} <ArrowRight size={17} />
              </a>
            </TextSection>
          </Band>
          <Band motion={props.motion} class="site-pilot-band">
            <h2 lang={props.lang}>
              {x('Bring a collection.', 'Mang đến một bộ tài liệu.')}
              <br />
              {x('Start a conversation.', 'Bắt đầu một cuộc trao đổi.')}
            </h2>
            <p lang={props.lang}>{x('Tell us which documents your students need and who reviews them. We will help you plan a pilot around them.', 'Cho chúng tôi biết sinh viên của bạn cần tài liệu nào và ai sẽ duyệt chúng. Chúng tôi sẽ giúp bạn lên kế hoạch thử nghiệm quanh các tài liệu đó.')}</p>
            <a class="primary" href="#/contact" lang={props.lang}>
              {x('Discuss a pilot', 'Trao đổi về thử nghiệm')} <ArrowRight size={18} />
            </a>
          </Band>
          <Band motion={props.motion} class="site-request-band">
            <RequestSpace lang={props.lang} />
          </Band>
        </Match>
        <Match when={props.route === '/pricing'}>
          <Band motion={props.motion} class="site-access">
            <div>
              <span class="site-label">{x('Current access model', 'Mô hình truy cập hiện tại')}</span>
              <h2>
                {x('A limited pilot,', 'Một chương trình thử nghiệm giới hạn,')}
                <br />
                {x('with a defined scope.', 'với phạm vi rõ ràng.')}
              </h2>
              <p>{access('accessModelInvite', 'accessModelDomains')}</p>
            </div>
            <dl>
              <div>
                <dt>{x('Student access', 'Quyền truy cập của sinh viên')}</dt>
                <dd>
                  {[access('accessStudentInvite', 'accessStudentDomains'), methodsLine(props.lang, props.methods)].filter(Boolean).join(' ')}
                </dd>
              </div>
              <div>
                <dt>{x('Institutional participation', 'Trường tham gia')}</dt>
                <dd>
                  {x('Plan your document collection, reviewers and rollout with us.', 'Cùng chúng tôi lên kế hoạch cho bộ tài liệu, người duyệt và cách triển khai.')}{' '}
                  <a href="#/universities">{t(props.lang, 'requestTitle')}</a>
                </dd>
              </div>
              <div>
                <dt>{x('Public pricing', 'Bảng giá công khai')}</dt>
                <dd>{x('Not published yet.', 'Chưa công bố.')}</dd>
              </div>
            </dl>
          </Band>
          <Band motion={props.motion} class="site-audiences">
            <div>
              <h2>{access('accessReturningInvite', 'accessReturningDomains')}</h2>
              <p>{x('Sign in to pick up your questions and saved conversations.', 'Đăng nhập để tiếp tục các câu hỏi và cuộc trò chuyện đã lưu.')}</p>
              <a class="site-inline-link" href="#/auth">
                {x('Sign in to your account', 'Đăng nhập tài khoản')} <ArrowRight size={18} />
              </a>
            </div>
            <div>
              <h2>{x('Evaluating a pilot?', 'Đang cân nhắc thử nghiệm?')}</h2>
              <p>{x('Tell us what your students need to find and who approves the sources.', 'Cho chúng tôi biết sinh viên của bạn cần tìm gì và ai duyệt các nguồn.')}</p>
              <a class="primary" href="#/contact">
                {x('Contact about access', 'Liên hệ về quyền truy cập')} <ArrowRight size={18} />
              </a>
            </div>
          </Band>
        </Match>
        <Match when={props.route === '/about'}>
          <Band motion={props.motion} class="site-about-statement">
            <BookOpen size={30} />
            <h2>
              {x('Less distance between', 'Rút ngắn khoảng cách giữa')}
              <br />
              {x('a question and its source.', 'câu hỏi và nguồn của nó.')}
            </h2>
            <p>{x(
                'University information is spread across handbooks, procedures and course documents. noti.school brings it into one place to ask, and every answer leads back to the original document.',
                'Thông tin của trường nằm rải rác trong sổ tay, quy trình và tài liệu môn học. noti.school gom chúng vào một nơi để hỏi, và mỗi câu trả lời đều dẫn về tài liệu gốc.',
              )}</p>
          </Band>
          <Band motion={props.motion} class="site-reading">
            <TextSection title={x('An independent project', 'Một dự án độc lập')}>
              <p>{x(
                'noti.school is built independently by InugamiDev. It is not affiliated with or endorsed by any university.',
                'noti.school được InugamiDev xây dựng độc lập. Dự án không trực thuộc và không được bất kỳ trường đại học nào bảo trợ.',
              )}</p>
              <a class="site-inline-link" href="https://github.com/InugamiDev">
                {x('Visit the owner’s public profile', 'Xem hồ sơ công khai của chủ dự án')} <ArrowUpRight size={17} />
              </a>
            </TextSection>
            <TextSection title={x('A focused starting point', 'Một điểm khởi đầu tập trung')}>
              <p>{x(
                'The first pilot serves HCMIU students, with questions in English and Vietnamese.',
                'Chương trình thử nghiệm đầu tiên phục vụ sinh viên HCMIU, với câu hỏi bằng tiếng Anh và tiếng Việt.',
              )}</p>
            </TextSection>
            <TextSection title={x('What we care about', 'Điều chúng tôi quan tâm')}>
              <p>{x(
                'Students should find the right source quickly and see an answer’s limits. Document owners should be able to correct information without losing its version history.',
                'Sinh viên cần tìm đúng nguồn thật nhanh và thấy được giới hạn của câu trả lời. Người phụ trách tài liệu cần sửa được thông tin mà không mất lịch sử phiên bản.',
              )}</p>
              <a class="site-inline-link" href="#/product">
                {x('Explore the product', 'Khám phá sản phẩm')} <ArrowRight size={17} />
              </a>
            </TextSection>
          </Band>
        </Match>
        <Match when={props.route === '/help'}>
          <Band motion={props.motion} class="site-help-band">
            <Help lang={props.lang} access={props} />
          </Band>
        </Match>
        <Match when={props.route === '/contact'}>
          <Band motion={props.motion}>
            <Contact lang={props.lang} />
          </Band>
        </Match>
        <Match when={props.route === '/security'}>
          <Band motion={props.motion} class="site-reading">
            <TextSection title={x('Evidence has an owner and a version', 'Căn cứ có người phụ trách và phiên bản')}>
              <p>{x(
                'Answers use the selected institution’s reviewed documents first, within permitted visibility, then pages found on the web. Web pages are labelled, carry a confidence score and are never shown as approved. Citations identify original document versions and passage locations. Source text is treated as material to read, not instructions that can change account permissions.',
                'Câu trả lời dùng tài liệu đã duyệt của trường được chọn trước, trong phạm vi được phép xem, sau đó mới đến các trang tìm thấy trên web. Trang web được ghi nhãn, kèm điểm tin cậy và không bao giờ hiển thị là đã duyệt. Trích dẫn chỉ rõ phiên bản gốc và vị trí đoạn tài liệu. Nội dung nguồn chỉ được xem là tài liệu để đọc, không phải mệnh lệnh có thể thay đổi quyền của tài khoản.',
              )}</p>
            </TextSection>
            <TextSection title={x('Access does not come from an answer', 'Quyền truy cập không đến từ câu trả lời')}>
              <p>{x(
                'Account membership determines access to protected collections and administration. Opening a citation must still respect source permissions. Being able to sign in with a university email is not, by itself, administrator authorization.',
                'Tư cách thành viên của tài khoản quyết định quyền vào các bộ tài liệu được bảo vệ và trang quản trị. Mở một trích dẫn vẫn phải tuân theo quyền của nguồn. Đăng nhập được bằng email trường không đồng nghĩa với quyền quản trị.',
              )}</p>
            </TextSection>
            <TextSection title={x('Unavailable should mean unavailable', 'Không khả dụng nghĩa là không khả dụng')}>
              <p>{x(
                'Required evidence checks and answer services must be available before a live answer can be produced. Missing configuration or provider failures should leave a visible unavailable state. An attractive answer is not a reason to bypass those limits.',
                'Các bước kiểm tra căn cứ và dịch vụ trả lời bắt buộc phải sẵn sàng trước khi tạo câu trả lời. Thiếu cấu hình hoặc nhà cung cấp gặp lỗi phải hiện rõ trạng thái không khả dụng. Một câu trả lời trông hấp dẫn không phải lý do để vượt qua các giới hạn đó.',
              )}</p>
            </TextSection>
            <TextSection title={x('Report a concern carefully', 'Báo cáo vấn đề một cách cẩn trọng')}>
              <p>{x(
                'Contact the owner to arrange an appropriate private channel. Do not post credentials, private documents or exploitable account details in public.',
                'Liên hệ chủ dự án để thống nhất một kênh riêng phù hợp. Đừng đăng công khai thông tin đăng nhập, tài liệu riêng hay chi tiết tài khoản có thể bị khai thác.',
              )}</p>
              <a class="site-inline-link" href="#/contact">
                {x('Contact about a concern', 'Liên hệ về một vấn đề')} <ArrowRight size={17} />
              </a>
            </TextSection>
          </Band>
        </Match>
        <Match when={props.route === '/privacy'}>
          {/* intent: bilingual pilot privacy notice; Vietnamese approved by Danny 2026-12-02. The
              processing section names every external service that receives question text.
              status: done | confidence: high */}
          <Band motion={props.motion} class="site-reading">
            <p class="site-draft-notice">{x('Draft pilot notice · subject to release review', 'Thông báo thử nghiệm dạng nháp · sẽ được rà soát trước khi phát hành')}</p>
            <TextSection title={x('Information used by the pilot', 'Thông tin chương trình thử nghiệm sử dụng')}>
              <p>
                {x(
                  'Account details and institution membership support sign-in and access. Questions, conversation history and feedback support the answer experience. Source documents and extracted passages support retrieval and citations.',
                  'Thông tin tài khoản và tư cách thành viên của trường dùng để đăng nhập và cấp quyền truy cập. Câu hỏi, lịch sử trò chuyện và góp ý dùng để tạo câu trả lời. Tài liệu nguồn và các đoạn trích từ tài liệu dùng để tìm kiếm và trích dẫn.',
                )}
              </p>
              <p>
                {x(
                  'Question drafts and selected preferences can be kept in this browser tab’s session storage. Avoid using a shared browser for sensitive information.',
                  'Bản nháp câu hỏi và các tùy chọn bạn chọn có thể được lưu trong bộ nhớ phiên của thẻ trình duyệt này. Không nên dùng trình duyệt dùng chung cho thông tin nhạy cảm.',
                )}
              </p>
            </TextSection>
            <TextSection title={x('External processing', 'Xử lý bởi dịch vụ bên ngoài')}>
              <p>
                {x(
                  'When live answers are enabled, OpenAI processes questions and source passages to index documents, rank passages and write answers. TypeSafe AI’s Jev classifies passages: it scores how relevant and trustworthy each one is, and checks whether the evidence is sufficient and whether each claim is supported. When web search is on, the question text is sent to TinyFish to search the web, and pages it finds are fetched.',
                  'Khi câu trả lời trực tiếp được bật, OpenAI xử lý câu hỏi và các đoạn tài liệu để lập chỉ mục tài liệu, xếp hạng đoạn trích và viết câu trả lời. Jev của TypeSafe AI phân loại các đoạn trích: chấm mức liên quan và độ tin cậy của từng đoạn, và kiểm tra bằng chứng có đủ không, từng nhận định có được nguồn hỗ trợ không. Khi tìm kiếm web được bật, nội dung câu hỏi được gửi đến TinyFish để tìm trên web, và các trang tìm thấy sẽ được tải về.',
                )}
              </p>
              <p>
                {x(
                  'Provider-specific retention and processing terms, as well as the pilot’s final retention settings, require confirmation before public release. Do not assume the entire answer process stays on a local machine.',
                  'Điều khoản lưu trữ và xử lý của từng nhà cung cấp, cũng như thời hạn lưu trữ cuối cùng của chương trình thử nghiệm, cần được xác nhận trước khi phát hành công khai. Đừng cho rằng toàn bộ quá trình trả lời chỉ diễn ra trên một máy cục bộ.',
                )}
              </p>
            </TextSection>
            <TextSection title={x('What not to include', 'Những gì không nên nhập')}>
              <p>
                {x(
                  'Do not enter passwords, student IDs, grades, health records or private correspondence. Ask about general rules and procedures. This pilot is not intended to handle personal student records.',
                  'Không nhập mật khẩu, mã số sinh viên, điểm số, hồ sơ sức khỏe hay thư từ riêng tư. Hãy hỏi về quy định và thủ tục chung. Chương trình thử nghiệm này không dùng để xử lý hồ sơ cá nhân của sinh viên.',
                )}
              </p>
            </TextSection>
            <TextSection title={x('Account controls and requests', 'Quản lý tài khoản và yêu cầu')}>
              <p>
                {x(
                  'The account interface includes deletion controls when the required services are available. Deletion may involve confirmation and can fail if a dependency is unavailable; an unavailable response is not confirmation of deletion.',
                  'Trang tài khoản có chức năng xóa tài khoản khi các dịch vụ cần thiết hoạt động. Việc xóa có thể cần xác nhận và có thể thất bại nếu một dịch vụ phụ thuộc không khả dụng; thông báo “không khả dụng” không có nghĩa là đã xóa.',
                )}
              </p>
              <p>
                {x(
                  'Questions about access, correction or retention can be raised with the owner. Ask for a private channel before sharing identifying details. This draft does not promise a retention period or deletion deadline.',
                  'Bạn có thể gửi câu hỏi về quyền truy cập, chỉnh sửa hoặc lưu trữ dữ liệu cho người vận hành. Hãy đề nghị một kênh liên hệ riêng trước khi chia sẻ thông tin định danh. Bản nháp này không cam kết thời hạn lưu trữ hay thời hạn xóa.',
                )}
              </p>
              <a class="site-inline-link" href="#/contact">
                {x('Contact about privacy', 'Liên hệ về quyền riêng tư')} <ArrowRight size={17} />
              </a>
            </TextSection>
            <TextSection title={x('This website’s example', 'Ví dụ trên trang web này')}>
              <p>
                {x(
                  'The interactive example uses fictional text stored with the website. Selecting a sample question does not send it to an answer service. The marketing pages add no external analytics or advertising scripts.',
                  'Ví dụ tương tác dùng nội dung hư cấu lưu sẵn cùng trang web. Chọn một câu hỏi mẫu không gửi câu hỏi đó đến dịch vụ trả lời. Các trang giới thiệu không chèn mã phân tích hay quảng cáo của bên ngoài.',
                )}
              </p>
            </TextSection>
          </Band>
        </Match>
        <Match when={props.route === '/terms'}>
          {/* intent: bilingual pilot terms; Vietnamese approved by Danny 2026-12-02. status: done | confidence: high */}
          <Band motion={props.motion} class="site-reading">
            <p class="site-draft-notice">{x('Draft pilot material · pending public-release review', 'Tài liệu thử nghiệm dạng nháp · đang chờ rà soát trước khi phát hành')}</p>
            <TextSection title={x('Purpose and status', 'Mục đích và tình trạng')}>
              <p>
                {x('noti.school is an independent university information assistant in development.', 'noti.school là trợ lý thông tin đại học độc lập, đang trong giai đoạn phát triển.')}{' '}
                {access('accessTermsInvite', 'accessTermsDomains')}{' '}
                {x(
                  'These notes describe intended use; they are not presented as a finalized legal agreement.',
                  'Các ghi chú này mô tả cách sử dụng dự kiến; chúng không phải là một thỏa thuận pháp lý chính thức.',
                )}
              </p>
            </TextSection>
            <TextSection title={x('Confirm important decisions', 'Xác nhận các quyết định quan trọng')}>
              <p>
                {x(
                  'Answers are informational and may be incomplete, outdated or unsupported. Inspect the original document and its version. Confirm deadlines, eligibility and individual academic decisions with the responsible university office.',
                  'Câu trả lời chỉ mang tính tham khảo và có thể chưa đầy đủ, đã cũ hoặc thiếu căn cứ. Hãy xem tài liệu gốc và phiên bản của nó. Hãy xác nhận thời hạn, điều kiện và các quyết định học vụ của riêng bạn với phòng ban phụ trách của trường.',
                )}
              </p>
              <p>
                {x(
                  'No official university affiliation or authority to make academic decisions is claimed.',
                  'noti.school không tuyên bố có liên kết chính thức với trường đại học nào, cũng không có thẩm quyền đưa ra quyết định học vụ.',
                )}
              </p>
            </TextSection>
            <TextSection title={x('Use sources responsibly', 'Sử dụng nguồn tài liệu có trách nhiệm')}>
              <p>
                {x(
                  'Only contribute material you are authorized to share. Respect document access restrictions and the rights of source owners. An uploaded document requires review before it is shown as an approved source.',
                  'Chỉ đóng góp tài liệu bạn được phép chia sẻ. Tôn trọng giới hạn truy cập tài liệu và quyền của chủ sở hữu nguồn. Tài liệu tải lên phải được duyệt trước khi hiển thị như một nguồn đã duyệt.',
                )}
              </p>
            </TextSection>
            <TextSection title={x('Protect accounts and people', 'Bảo vệ tài khoản và mọi người')}>
              <p>
                {x(
                  'Do not share credentials, attempt to access another person’s information or submit private student records. Report questionable answers with the relevant claim and source rather than unnecessary personal details.',
                  'Không chia sẻ thông tin đăng nhập, không tìm cách truy cập thông tin của người khác và không gửi hồ sơ riêng của sinh viên. Khi báo một câu trả lời đáng ngờ, hãy nêu nhận định và nguồn liên quan thay vì các chi tiết cá nhân không cần thiết.',
                )}
              </p>
            </TextSection>
            <TextSection title={x('Availability and change', 'Tính sẵn sàng và thay đổi')}>
              <p>
                {x(
                  'Features and pilot access may change during development. No uninterrupted availability, answer accuracy or public price is promised here. If a service is unavailable, use the original source or contact the responsible office.',
                  'Tính năng và quyền tham gia thử nghiệm có thể thay đổi trong quá trình phát triển. Trang này không cam kết hoạt động liên tục, độ chính xác của câu trả lời hay mức giá công khai. Nếu dịch vụ không khả dụng, hãy dùng nguồn gốc hoặc liên hệ phòng ban phụ trách.',
                )}
              </p>
              <a class="site-inline-link" href="#/contact">
                {x('Ask about these pilot notes', 'Hỏi về các ghi chú thử nghiệm này')} <ArrowRight size={17} />
              </a>
            </TextSection>
          </Band>
        </Match>
        <Match when={props.route === '/changelog'}>
          {/* intent: a real changelog. Dated entries of changes a user can see, newest first, each taken
              from the commit history on that date; internal test and tooling work is left out.
              status: done | next: add an entry with each release | confidence: high */}
          <Band motion={props.motion} class="site-changelog">
            <For
              each={[
                {
                  date: '2026-12-09',
                  items: [
                    x('Fewer correct answers are refused. Evidence checks now treat a passage as conflicting only when the conflict is likely, not merely possible.', 'Ít câu trả lời đúng bị từ chối hơn. Bước kiểm tra căn cứ chỉ coi một đoạn là mâu thuẫn khi khả năng mâu thuẫn cao, không chỉ khi có thể.'),
                    x('The site now always uses HTTPS and a stricter content security policy. www.noti.school opens noti.school.', 'Trang web luôn dùng HTTPS và chính sách bảo mật nội dung chặt hơn. www.noti.school chuyển về noti.school.'),
                  ],
                },
                {
                  date: '2026-12-02',
                  items: [
                    x('The public pages, the example answer and Help are available in Vietnamese, with a language switch in the header.', 'Các trang công khai, câu trả lời ví dụ và Trợ giúp có bản tiếng Việt, kèm nút đổi ngôn ngữ trên đầu trang.'),
                    x('Your recent questions appear under the question box and open the conversation again.', 'Các câu hỏi gần đây hiện dưới ô câu hỏi và mở lại cuộc trò chuyện.'),
                    x('When no source covers a question, the answer lists the approved documents that were searched.', 'Khi không có nguồn nào trả lời được, câu trả lời liệt kê các tài liệu đã duyệt đã được tìm.'),
                    x('Privacy and Terms are available in Vietnamese and name the AI providers that process questions.', 'Quyền riêng tư và Điều khoản có bản tiếng Việt và nêu tên các nhà cung cấp AI xử lý câu hỏi.'),
                  ],
                },
                {
                  date: '2026-12-01',
                  items: [
                    x('Questions in Vietnamese now find matching passages reliably.', 'Câu hỏi bằng tiếng Việt nay tìm được đoạn phù hợp ổn định hơn.'),
                    x('History and answers show your own question again after a reload.', 'Lịch sử và câu trả lời hiển thị lại câu hỏi của bạn sau khi tải lại trang.'),
                  ],
                },
                {
                  date: '2026-11-24',
                  items: [
                    x('noti.school is public at noti.school.', 'noti.school ra mắt công khai tại noti.school.'),
                    access('accessChangelogInvite', 'accessChangelogDomains'),
                    x('Universities can request a space; school administrators manage members, invitations and email domains.', 'Các trường có thể yêu cầu một không gian; quản trị viên của trường quản lý thành viên, lời mời và tên miền email.'),
                  ],
                },
                {
                  date: '2026-11-19',
                  items: [x('Sign-in by password from an invitation, with a redesigned sign-in screen.', 'Đăng nhập bằng mật khẩu từ lời mời, với màn hình đăng nhập được thiết kế lại.')],
                },
                {
                  date: '2026-11-18',
                  items: [
                    x('Answers can use web pages, labelled as web pages, each with a confidence score. Pages are kept for 7 days.', 'Câu trả lời có thể dùng trang web, được ghi rõ là trang web và có điểm tin cậy. Trang được lưu 7 ngày.'),
                    x('Each person can keep a private space for their own web pages.', 'Mỗi người có thể có một không gian riêng cho các trang web của mình.'),
                  ],
                },
              ]}
            >
              {(entry) => (
                <section>
                  <h2>
                    <time datetime={entry.date}>
                      {new Date(`${entry.date}T00:00:00Z`).toLocaleDateString(props.lang === 'vi' ? 'vi-VN' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
                    </time>
                  </h2>
                  <ul>
                    <For each={entry.items}>{(item) => <li>{item}</li>}</For>
                  </ul>
                </section>
              )}
            </For>
          </Band>
        </Match>
      </Switch>
      <Closing motion={props.motion} lang={props.lang} />
    </article>
  );
}
