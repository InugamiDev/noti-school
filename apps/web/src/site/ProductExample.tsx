import { createSignal, For } from 'solid-js';
import { ArrowRight, FileCheck2 } from 'lucide-solid';
import type { Lang } from '../ui/format';

// intent: an inspectable example from a fictional university, shown as the product shows a real one:
// the answer with its numbered citation, beside the cited page with the passage marked. It makes no
// request and uses no institution data, and it is labelled as an example in both languages.
// status: done | confidence: high
type Example = { question: string; answer: string; title: string; locator: string; version: string; passage: string };
const examples: Record<Lang, readonly Example[]> = {
  en: [
    {
      question: 'How do I request an official transcript?',
      answer:
        'Request it from the Student Services portal under “Records”, then collect the stamped copy from the Registry desk.',
      title: 'Student Services Handbook',
      locator: 'Section 4.2 · Transcripts',
      version: '2026/27 edition',
      passage:
        'Official transcripts are requested through the Student Services portal under “Records”. Stamped copies are collected in person from the Registry desk.',
    },
    {
      question: 'Which course change form should I use?',
      answer: 'Use form CC-2. It replaced CC-1, which is kept in the archive for reference and is no longer accepted.',
      title: 'Academic Forms Index',
      locator: 'Page 3 · Course changes',
      version: 'Revised edition',
      passage:
        'Form CC-2 replaces CC-1 for all course changes. CC-1 remains in the archive for reference and is no longer accepted.',
    },
  ],
  vi: [
    {
      question: 'Làm thế nào để xin bảng điểm chính thức?',
      answer:
        'Gửi yêu cầu trên cổng Dịch vụ Sinh viên, mục “Hồ sơ”, rồi nhận bản có đóng dấu tại quầy Phòng Đào tạo.',
      title: 'Sổ tay Dịch vụ Sinh viên',
      locator: 'Mục 4.2 · Bảng điểm',
      version: 'Ấn bản 2026/27',
      passage:
        'Bảng điểm chính thức được yêu cầu qua cổng Dịch vụ Sinh viên, mục “Hồ sơ”. Bản có đóng dấu được nhận trực tiếp tại quầy Phòng Đào tạo.',
    },
    {
      question: 'Tôi nên dùng mẫu đơn đổi môn học nào?',
      answer: 'Hãy dùng mẫu CC-2. Mẫu này thay cho CC-1; mẫu CC-1 được lưu để tham khảo và không còn được chấp nhận.',
      title: 'Danh mục Biểu mẫu Học vụ',
      locator: 'Trang 3 · Đổi môn học',
      version: 'Ấn bản sửa đổi',
      passage:
        'Mẫu CC-2 thay cho CC-1 đối với mọi trường hợp đổi môn học. CC-1 được lưu để tham khảo và không còn được chấp nhận.',
    },
  ],
};
const copy = {
  en: {
    example: 'Example',
    school: 'Example University (fictional)',
    questions: 'Example questions',
    answerRegion: 'Example answer',
    sourceRegion: 'Example source',
    answer: 'Answer',
    stated: 'Stated in the document',
    view: 'View example source',
    passage: 'Cited passage',
    note: 'Illustration only. No real regulation is quoted.',
  },
  vi: {
    example: 'Ví dụ',
    school: 'Trường Đại học Ví dụ (hư cấu)',
    questions: 'Câu hỏi ví dụ',
    answerRegion: 'Câu trả lời ví dụ',
    sourceRegion: 'Nguồn ví dụ',
    answer: 'Trả lời',
    stated: 'Có nêu trong tài liệu',
    view: 'Xem nguồn ví dụ',
    passage: 'Đoạn được trích',
    note: 'Chỉ để minh họa. Không trích dẫn quy định có thật nào.',
  },
} as const;

export default function ProductExample(props: { lang?: Lang }) {
  const lang = () => props.lang ?? 'en';
  const text = () => copy[lang()];
  const [selected, setSelected] = createSignal(0);
  const example = () => examples[lang()][selected()]!;
  let source!: HTMLDivElement;
  let mark: HTMLQuoteElement | undefined;
  // The signature move in miniature: the citation takes you to the page and the passage settles.
  const open = () => {
    source.focus({ preventScroll: true });
    source.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    if (!mark) return;
    mark.classList.remove('settle');
    void mark.offsetWidth;
    mark.classList.add('settle');
  };
  return (
    <div class="site-example" data-testid="product-example" lang={lang()}>
      <div class="site-example-label">
        <span>{text().example}</span>
        <span>{text().school}</span>
      </div>
      <div class="site-example-questions" role="group" aria-label={text().questions}>
        <For each={examples[lang()]}>
          {(item, index) => (
            <button aria-pressed={selected() === index()} onClick={() => setSelected(index())}>
              {item.question}
            </button>
          )}
        </For>
      </div>
      <div class="site-evidence-grid">
        <section class="site-example-answer" aria-label={text().answerRegion} aria-live="polite">
          <div class="site-example-head">
            <span class="site-label">{text().answer}</span>
            <span class="evidence-tag">
              <FileCheck2 size={14} aria-hidden="true" /> {text().stated}
            </span>
          </div>
          <h3>{example().question}</h3>
          <p>{example().answer}</p>
          <button class="site-citation" aria-label={text().view} onClick={open}>
            <span class="cite-number" aria-hidden="true">1</span>
            <span class="site-citation-text">
              {example().title}
              <small>
                {example().version} · {example().locator}
              </small>
            </span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </section>
        <div
          ref={(node) => {
            source = node;
          }}
          tabIndex={-1}
          class="site-example-source"
          role="region"
          aria-label={text().sourceRegion}
        >
          <div class="page-head">
            <h3>{example().title}</h3>
            <span>{example().version}</span>
          </div>
          <p class="site-source-locator">{example().locator}</p>
          <div class="page-lines" aria-hidden="true">
            <i />
            <i style={{ width: '82%' }} />
          </div>
          <span class="sr-only">{text().passage}: </span>
          <div class="page-passage">
            <span class="cite-number" aria-hidden="true">1</span>
            <blockquote ref={mark}>{example().passage}</blockquote>
          </div>
          <div class="page-lines" aria-hidden="true">
            <i />
            <i style={{ width: '64%' }} />
          </div>
        </div>
      </div>
      <p class="site-fine site-example-note">{text().note}</p>
    </div>
  );
}

/** A still, compact copy of the first example: question, answer with its citation, and the cited
 *  passage under its locator. Decorative company for the sign-in form; nothing in it is focusable. */
export function ExampleCitation(props: { lang?: Lang }) {
  const lang = () => props.lang ?? 'en';
  const text = () => copy[lang()];
  const example = () => examples[lang()][0]!;
  return (
    <figure class="example-citation" lang={lang()}>
      <div class="site-example-label">
        <span>{text().example}</span>
        <span>{text().school}</span>
      </div>
      <div class="example-citation-body">
        <p class="example-citation-q">{example().question}</p>
        <p class="example-citation-a">
          {example().answer} <span class="cite-number" aria-hidden="true">1</span>
        </p>
        <blockquote>
          <span class="cite-number" aria-hidden="true">1</span>
          {example().passage}
        </blockquote>
        <figcaption>
          <span>{example().title}</span>
          <span class="locator">
            {example().version} · {example().locator}
          </span>
        </figcaption>
      </div>
      <p class="site-fine">{text().note}</p>
    </figure>
  );
}
