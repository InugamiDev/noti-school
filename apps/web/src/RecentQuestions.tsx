// intent: a signed-in student's home keeps the Clay hero and adds a way back into recent work:
//         up to three latest conversations, titled by the question asked, under the suggestions.
// status: done | confidence: high
import { For, Show } from 'solid-js';
import { ArrowRight } from 'lucide-solid';
import { get } from './api';
import { createRemoteResource } from './resource';
import { scoped } from './App';
import { conversationTitle } from './questions';
import { t, tx } from './ui/i18n';
import { relativeDate, type Lang } from './ui/format';

const RECENT = 3;
// Read a few more than shown so a question asked twice still leaves three distinct entries.
const SCAN = 8;

type Recent = { id: string; question: string; created: string };

export default function RecentQuestions(props: { institution: string; member: boolean; lang: Lang; hidden: boolean }) {
  const [recent] = createRemoteResource(
    () => (props.member && props.institution ? props.institution : false),
    async (institution): Promise<Recent[]> => {
      const page = await get(scoped(institution, '/conversations') + `?limit=${SCAN}`, 'ConversationPage');
      const rows = await Promise.all(
        page.items.map(async (row) => {
          const known = conversationTitle(row.id);
          const question =
            known ??
            (await get(scoped(institution, '/conversations/{conversation_id}/answers', { conversation_id: row.id }) + '?limit=1', 'AnswerPage')
              .then((answers) => answers.items[0]?.question)
              .catch(() => undefined));
          return question ? { id: row.id, question, created: row.created_at } : undefined;
        }),
      );
      const seen = new Set<string>();
      return rows
        .filter((row): row is Recent => !!row && !seen.has(row.question.trim().toLocaleLowerCase()) && !!seen.add(row.question.trim().toLocaleLowerCase()))
        .slice(0, RECENT);
    },
  );
  return (
    <Show when={recent()?.length}>
      <div class="suggestions recent-questions" hidden={props.hidden} lang={props.lang}>
        <span>{tx(props.lang, 'Pick up where you left off', 'Tiếp tục từ chỗ bạn dừng')}</span>
        <For each={recent()}>
          {(row) => (
            <a class="recent-row" href={`#/answer/${row.id}`}>
              <span class="recent-text">{row.question}</span>
              <small>{relativeDate(row.created, props.lang)}</small>
            </a>
          )}
        </For>
        <a class="recent-all" href="#/history">
          {t(props.lang, 'navHistory')} <ArrowRight size={14} />
        </a>
      </div>
    </Show>
  );
}
