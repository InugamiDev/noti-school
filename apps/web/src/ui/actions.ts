import { createSignal, onCleanup } from 'solid-js';
import { errorText } from '../api';

/** A management page's runner: one action at a time, with the outcome announced. */
export type Act = (work: () => Promise<unknown>, done?: string) => Promise<void>;

/** Shared by the collection console and the My space manager, so both report outcomes the same way. */
export function createActions(explain: (error: unknown) => string = errorText) {
  let disposed = false;
  let line: HTMLElement | undefined;
  onCleanup(() => { disposed = true; });
  const [busy, setBusy] = createSignal(false),
    [message, setMessage] = createSignal(''),
    // Whether the line on screen reports a failure; lets a page announce it as an alert.
    [failed, setFailed] = createSignal(false);
  const act: Act = async (work, done = 'Action accepted. Check the updated status below.') => {
    if (busy()) return;
    setBusy(true);
    setMessage('');
    setFailed(false);
    try {
      await work();
      if (!disposed) setMessage(done);
    } catch (e) {
      if (!disposed) { setMessage(explain(e)); setFailed(true); }
    } finally {
      if (!disposed) setBusy(false);
      // Re-rendered lists drop focus to the page; land it on the outcome instead. The outcome line sits
      // at the end of the page, so focus must not scroll there: the reader stays where they clicked and
      // the line is pinned to the bottom of the viewport by CSS (Danny, 16 Dec 2026).
      queueMicrotask(() => {
        if (!disposed && document.activeElement === document.body) line?.focus({ preventScroll: true });
      });
    }
  };
  return { busy, message, failed, act, line: (element: HTMLElement) => { line = element; } };
}
