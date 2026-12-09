import { createSignal, For, Show } from 'solid-js';
import type { Lang } from '../ui/format';
import { tx } from '../ui/i18n';
import { ArrowRight, BookOpen, Check, ChevronRight, FileText } from 'lucide-solid';

const examples = {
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
      answer:
        'Use form CC-2. It replaced CC-1, which is kept in the archive for reference and is no longer accepted.',
      title: 'Academic Forms Index',
      locator: 'Page 3 · Course changes',
      version: 'Revised edition',
      passage:
        'Form CC-2 replaces CC-1 for all course changes. CC-1 remains in the archive for reference and is no longer accepted.',
    },
  ],
  vi: [
    {
      question: 'Làm sao để xin bảng điểm chính thức?',
      answer: 'Gửi yêu cầu trên cổng Dịch vụ Sinh viên, mục “Hồ sơ”, rồi nhận bản có đóng dấu tại quầy Phòng Đào tạo.',
      title: 'Sổ tay Dịch vụ Sinh viên',
      locator: 'Mục 4.2 · Bảng điểm',
      version: 'Ấn bản 2026/27',
      passage:
        'Bảng điểm chính thức được yêu cầu qua cổng Dịch vụ Sinh viên, mục “Hồ sơ”. Bản có đóng dấu được nhận trực tiếp tại quầy Phòng Đào tạo.',
    },
    {
      question: 'Tôi nên dùng mẫu đơn nào để đổi môn học?',
      answer: 'Dùng mẫu CC-2. Mẫu này thay cho CC-1; CC-1 chỉ còn lưu để tham khảo và không còn được chấp nhận.',
      title: 'Danh mục Biểu mẫu Học vụ',
      locator: 'Trang 3 · Đổi môn học',
      version: 'Ấn bản sửa đổi',
      passage:
        'Mẫu CC-2 thay thế CC-1 cho mọi trường hợp đổi môn học. CC-1 được lưu trữ để tham khảo và không còn được chấp nhận.',
    },
  ],
} as const;

// intent: an inspectable example of a fictional university; no live request or institution data.
export default function ProductExample(props: { lang: Lang }) {
  const x = (en: string, vi: string) => tx(props.lang, en, vi);
  const [selected, setSelected] = createSignal(0);
  const example = () => examples[props.lang][selected()]!;
  let source!: HTMLDivElement;
  return (
    <div class="site-example" data-testid="product-example" lang={props.lang}>
      <div class="site-example-label">
        <span>
          <BookOpen size={17} /> {x('Example', 'Ví dụ')}
        </span>
        <span>{x('Example University', 'Trường Đại học Mẫu')}</span>
      </div>
      <div class="site-example-questions" role="group" aria-label={x('Example questions', 'Câu hỏi ví dụ')}>
        <For each={examples[props.lang]}>
          {(item, index) => (
            <button
              aria-pressed={selected() === index()}
              onClick={() => setSelected(index())}
            >
              {item.question}
              <ArrowRight size={16} />
            </button>
          )}
        </For>
      </div>
      <div class="site-evidence-grid">
        <section class="site-example-answer" aria-label={x('Example answer', 'Câu trả lời ví dụ')} aria-live="polite">
          <span class="site-label">{x('Answer', 'Câu trả lời')}</span>
          <Show when={example()} keyed>
            {(item) => (
              <div class="site-fade">
                <h3>{item.question}</h3>
                <p>{item.answer}</p>
                <button
                  class="site-citation"
                  aria-label={x('View example source', 'Xem nguồn ví dụ')}
                  aria-controls="site-example-source"
                  onClick={() => {
                    queueMicrotask(() => {
                      source.focus({ preventScroll: true });
                      source.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                    });
                  }}
                >
                  <FileText size={17} />
                  <span>
                    {x('View example source', 'Xem nguồn ví dụ')}<small>{item.title}</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </Show>
        </section>
        <div
          ref={(node) => {
            source = node;
          }}
          tabIndex={-1}
          id="site-example-source"
          class="site-example-source"
          role="region"
          aria-label={x('Example source', 'Nguồn ví dụ')}
        >
          {/* intent: the passage is always visible beside the answer, so the example never shows an
              empty half; the citation button moves focus to it. status: done | confidence: high */}
          <Show when={example()} keyed>
            {(item) => (
            <div class="site-fade">
              <span class="site-label">
                <Check size={15} /> {x('Source passage', 'Đoạn tài liệu gốc')}
              </span>
              <h3>{item.title}</h3>
              <p class="site-source-locator">
                {item.version}
                <br />
                {item.locator}
              </p>
              <blockquote>{item.passage}</blockquote>
            </div>
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}
